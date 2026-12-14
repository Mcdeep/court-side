/// <reference types="vite/client" />
import { describe, expect, test } from "vitest";
import { convexTest } from "convex-test";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob(["./**/*.ts", "./_generated/*.js", "!./**/*.test.ts"]);

async function setup() {
  const t = convexTest(schema, modules);
  const data = await t.run(async (ctx) => {
    const organizationId = await ctx.db.insert("organizations", {
      clerkOrgId: "club",
      name: "Club",
      slug: "club",
      status: "active",
    });
    const otherOrgId = await ctx.db.insert("organizations", {
      clerkOrgId: "other",
      name: "Other",
      slug: "other",
      status: "active",
    });
    const venueId = await ctx.db.insert("venues", { organizationId, name: "V", courtCount: 2 });
    await ctx.db.insert("users", {
      clerkUserId: "organizer",
      name: "Organizer",
      email: "organizer@example.test",
    });
    const playerUserId = await ctx.db.insert("users", {
      clerkUserId: "player",
      name: "Player Account",
      email: "player@example.test",
    });
    const otherUserId = await ctx.db.insert("users", {
      clerkUserId: "player2",
      name: "Other Account",
      email: "player2@example.test",
    });
    return { organizationId, otherOrgId, venueId, playerUserId, otherUserId };
  });
  const organizer = t.withIdentity({
    tokenIdentifier: "organizer",
    org_id: "club",
    org_role: "org:admin",
  });
  const outsider = t.withIdentity({
    tokenIdentifier: "player",
    org_id: "other",
    org_role: "org:admin",
  });

  const addMember = (fields: {
    name: string;
    userId?: Id<"users">;
    startingPoints?: number;
    tournamentsPlayed?: number;
    skillRating?: number;
    organizationId?: Id<"organizations">;
  }) =>
    t.run((ctx) =>
      ctx.db.insert("members", { organizationId: data.organizationId, ...fields }),
    );

  const addTournament = () =>
    t.run((ctx) =>
      ctx.db.insert("tournaments", {
        organizationId: data.organizationId,
        venueId: data.venueId,
        name: "T",
        format: "americano",
        state: "completed",
        startsAt: 0,
        endsAt: 1,
      }),
    );

  // A finished tournament entry for a member, with its rating award.
  const addEntry = (memberId: Id<"members">, tournamentId: Id<"tournaments">, points: number) =>
    t.run(async (ctx) => {
      const participantId = await ctx.db.insert("participants", {
        tournamentId,
        entryType: "solo",
        isWalkIn: true,
        walkInName: "x",
        memberId,
      });
      const awardId = await ctx.db.insert("ratingHistory", {
        organizationId: data.organizationId,
        memberId,
        participantId,
        tournamentId,
        placement: 1,
        pointsEarned: points,
      });
      return { participantId, awardId };
    });

  return { t, ...data, organizer, outsider, addMember, addTournament, addEntry };
}

describe("members.merge", () => {
  test("moves entries and awards, adds totals, deletes the duplicate", async () => {
    const { t, organizer, addMember, addTournament, addEntry } = await setup();
    const keep = await addMember({ name: "Rene Smith", startingPoints: 29.5, tournamentsPlayed: 3 });
    const drop = await addMember({ name: "René Smith", tournamentsPlayed: 1, skillRating: 4 });
    await addEntry(keep, await addTournament(), 10);
    const moved = await addEntry(drop, await addTournament(), 5);

    await organizer.mutation(api.members.merge, {
      keepMemberId: keep,
      dropMemberId: drop,
      name: "  René Smith ",
    });

    await t.run(async (ctx) => {
      const kept = await ctx.db.get(keep);
      expect(kept).toMatchObject({
        name: "René Smith",
        startingPoints: 29.5,
        tournamentsPlayed: 4,
        skillRating: 4,
      });
      expect(await ctx.db.get(drop)).toBeNull();
      expect((await ctx.db.get(moved.participantId))?.memberId).toBe(keep);
      expect((await ctx.db.get(moved.awardId))?.memberId).toBe(keep);

      const log = await ctx.db.query("memberMerges").take(10);
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({
        keptMemberId: keep,
        droppedMemberId: drop,
        dropped: { name: "René Smith", tournamentsPlayed: 1, skillRating: 4 },
        keptBefore: { name: "Rene Smith", startingPoints: 29.5 },
        movedParticipantIds: [moved.participantId],
        movedRatingHistoryIds: [moved.awardId],
      });
    });
  });

  test("keeps the current name when none is given", async () => {
    const { t, organizer, addMember } = await setup();
    const keep = await addMember({ name: "Sam Jones" });
    const drop = await addMember({ name: "Sam" });
    await organizer.mutation(api.members.merge, { keepMemberId: keep, dropMemberId: drop });
    expect((await t.run((ctx) => ctx.db.get(keep)))?.name).toBe("Sam Jones");
  });

  test("takes over the dropped row's account link and adds points to its rating", async () => {
    const { t, organizer, addMember, playerUserId, organizationId } = await setup();
    await t.run((ctx) =>
      ctx.db.insert("playerRatings", {
        organizationId,
        userId: playerUserId,
        totalPoints: 20,
        tournamentsPlayed: 2,
      }),
    );
    const keep = await addMember({ name: "Sam Jones", startingPoints: 7, tournamentsPlayed: 1 });
    const drop = await addMember({ name: "Sam", userId: playerUserId, startingPoints: 20 });

    await organizer.mutation(api.members.merge, { keepMemberId: keep, dropMemberId: drop });

    await t.run(async (ctx) => {
      expect((await ctx.db.get(keep))?.userId).toBe(playerUserId);
      const rating = await ctx.db
        .query("playerRatings")
        .withIndex("by_organization_and_user", (q) =>
          q.eq("organizationId", organizationId).eq("userId", playerUserId),
        )
        .unique();
      expect(rating).toMatchObject({ totalPoints: 27, tournamentsPlayed: 3 });
      const [log] = await ctx.db.query("memberMerges").take(1);
      expect(log.playerRatingsDelta).toEqual({ points: 7, tournaments: 1, created: false });
    });
  });

  test("creates the rating from both rows when the linked account has none", async () => {
    const { t, organizer, addMember, playerUserId, organizationId } = await setup();
    const keep = await addMember({ name: "Sam Jones", userId: playerUserId, startingPoints: 10 });
    const drop = await addMember({ name: "Sam", startingPoints: 4, tournamentsPlayed: 2 });

    await organizer.mutation(api.members.merge, { keepMemberId: keep, dropMemberId: drop });

    const rating = await t.run((ctx) =>
      ctx.db
        .query("playerRatings")
        .withIndex("by_organization_and_user", (q) =>
          q.eq("organizationId", organizationId).eq("userId", playerUserId),
        )
        .unique(),
    );
    expect(rating).toMatchObject({ totalPoints: 14, tournamentsPlayed: 2 });
  });

  test("refuses when both rows are linked to accounts", async () => {
    const { organizer, addMember, playerUserId, otherUserId } = await setup();
    const keep = await addMember({ name: "A", userId: playerUserId });
    const drop = await addMember({ name: "B", userId: otherUserId });
    await expect(
      organizer.mutation(api.members.merge, { keepMemberId: keep, dropMemberId: drop }),
    ).rejects.toThrow(/linked to different accounts/);
  });

  test("refuses when both rows played in the same tournament", async () => {
    const { t, organizer, addMember, addTournament, addEntry } = await setup();
    const keep = await addMember({ name: "Sam" });
    const drop = await addMember({ name: "Sam" });
    const tournamentId = await addTournament();
    await addEntry(keep, tournamentId, 1);
    await addEntry(drop, tournamentId, 1);
    await expect(
      organizer.mutation(api.members.merge, { keepMemberId: keep, dropMemberId: drop }),
    ).rejects.toThrow(/same tournament/);
    expect(await t.run((ctx) => ctx.db.get(drop))).not.toBeNull();
  });

  test("refuses merging a member into itself or across organisations", async () => {
    const { organizer, addMember, otherOrgId } = await setup();
    const keep = await addMember({ name: "Sam" });
    const foreign = await addMember({ name: "Sam", organizationId: otherOrgId });
    await expect(
      organizer.mutation(api.members.merge, { keepMemberId: keep, dropMemberId: keep }),
    ).rejects.toThrow(/two different members/);
    await expect(
      organizer.mutation(api.members.merge, { keepMemberId: keep, dropMemberId: foreign }),
    ).rejects.toThrow(/different organisations/);
  });

  test("rejects callers outside the organisation", async () => {
    const { outsider, addMember } = await setup();
    const keep = await addMember({ name: "Sam" });
    const drop = await addMember({ name: "Sam J" });
    await expect(
      outsider.mutation(api.members.merge, { keepMemberId: keep, dropMemberId: drop }),
    ).rejects.toThrow(/Not a member/);
  });

  test("refuses, without writing, when a member has more than 500 entries", async () => {
    const { t, organizer, addMember, addTournament } = await setup();
    const keep = await addMember({ name: "Sam Jones" });
    const drop = await addMember({ name: "Sam" });
    const tournamentId = await addTournament();
    await t.run(async (ctx) => {
      for (let i = 0; i < 501; i++)
        await ctx.db.insert("participants", {
          tournamentId,
          entryType: "solo",
          isWalkIn: true,
          walkInName: "Sam",
          memberId: drop,
        });
    });
    await expect(
      organizer.mutation(api.members.merge, { keepMemberId: keep, dropMemberId: drop }),
    ).rejects.toThrow(/more than 500/);
    await t.run(async (ctx) => {
      expect(await ctx.db.get(drop)).not.toBeNull();
      const moved = await ctx.db
        .query("participants")
        .withIndex("by_member", (q) => q.eq("memberId", keep))
        .take(1);
      expect(moved).toHaveLength(0);
    });
  });
});

describe("members.mergePreview", () => {
  test("uses the linked account's totals and matches what merge produces", async () => {
    const { t, organizer, addMember, playerUserId, organizationId } = await setup();
    await t.run((ctx) =>
      ctx.db.insert("playerRatings", {
        organizationId,
        userId: playerUserId,
        totalPoints: 100,
        tournamentsPlayed: 8,
        skillRating: 3.5,
      }),
    );
    const keep = await addMember({ name: "Sam Jones", userId: playerUserId });
    const drop = await addMember({ name: "Sam", startingPoints: 10, tournamentsPlayed: 2 });

    const preview = await organizer.query(api.members.mergePreview, {
      keepMemberId: keep,
      dropMemberId: drop,
    });
    expect(preview).toMatchObject({
      error: null,
      keep: { points: 100, tournaments: 8, skillRating: 3.5 },
      drop: { points: 10, tournaments: 2 },
      result: { points: 110, tournaments: 10, skillRating: 3.5 },
    });

    await organizer.mutation(api.members.merge, { keepMemberId: keep, dropMemberId: drop });
    const rating = await t.run((ctx) =>
      ctx.db
        .query("playerRatings")
        .withIndex("by_organization_and_user", (q) =>
          q.eq("organizationId", organizationId).eq("userId", playerUserId),
        )
        .unique(),
    );
    expect(rating).toMatchObject({ totalPoints: 110, tournamentsPlayed: 10 });
  });

  test("reports refusals and returns null once a member is gone", async () => {
    const { t, organizer, addMember, addTournament, addEntry } = await setup();
    const keep = await addMember({ name: "Sam" });
    const drop = await addMember({ name: "Sam" });
    const tournamentId = await addTournament();
    await addEntry(keep, tournamentId, 1);
    await addEntry(drop, tournamentId, 1);
    const preview = await organizer.query(api.members.mergePreview, {
      keepMemberId: keep,
      dropMemberId: drop,
    });
    expect(preview?.error).toMatch(/same tournament/);

    await t.run((ctx) => ctx.db.delete(drop));
    expect(
      await organizer.query(api.members.mergePreview, { keepMemberId: keep, dropMemberId: drop }),
    ).toBeNull();
  });
});

describe("Players history after a merge", () => {
  test("shows merged duplicates as one player under the kept name", async () => {
    const { t, organizer, addMember, addTournament, organizationId } = await setup();
    const keep = await addMember({ name: "Sam Jones" });
    const drop = await addMember({ name: "Sam" });
    const addRosterEntry = async (memberId: Id<"members">, walkInName: string) => {
      const tournamentId = await addTournament();
      await t.run((ctx) =>
        ctx.db.insert("participants", {
          tournamentId,
          entryType: "solo",
          isWalkIn: true,
          walkInName,
          memberId,
        }),
      );
    };
    await addRosterEntry(keep, "Sam Jones");
    await addRosterEntry(drop, "Sam");
    // A legacy free-text walk-in with no roster row still groups by name.
    const legacyTournament = await addTournament();
    await t.run((ctx) =>
      ctx.db.insert("participants", {
        tournamentId: legacyTournament,
        entryType: "solo",
        isWalkIn: true,
        walkInName: "Old Timer",
      }),
    );

    await organizer.mutation(api.members.merge, { keepMemberId: keep, dropMemberId: drop });

    const history = await organizer.query(api.participants.listByOrg, { organizationId });
    expect(history.walkIns.map(({ name, count }) => ({ name, count }))).toEqual(
      expect.arrayContaining([
        { name: "Sam Jones", count: 2 },
        { name: "Old Timer", count: 1 },
      ]),
    );
    expect(history.walkIns).toHaveLength(2);
  });

  test("unlink then merge shows linked duplicates under the surviving account", async () => {
    const { t, organizer, addMember, addTournament, organizationId, playerUserId, otherUserId } =
      await setup();
    const keep = await addMember({ name: "Sam Jones", userId: playerUserId });
    const drop = await addMember({ name: "Sam", userId: otherUserId });
    // Entries for linked members store the account's userId too (see participants.add).
    for (const [memberId, userId] of [
      [keep, playerUserId],
      [drop, otherUserId],
    ] as const) {
      const tournamentId = await addTournament();
      await t.run((ctx) =>
        ctx.db.insert("participants", {
          tournamentId,
          userId,
          entryType: "solo",
          isWalkIn: false,
          memberId,
        }),
      );
    }

    await organizer.mutation(api.members.unlink, { memberId: drop });
    await organizer.mutation(api.members.merge, { keepMemberId: keep, dropMemberId: drop });

    const history = await organizer.query(api.participants.listByOrg, { organizationId });
    expect(history.members).toHaveLength(1);
    expect(history.members[0]).toMatchObject({ _id: playerUserId, tournamentCount: 2 });
    expect(history.walkIns).toHaveLength(0);
  });
});
