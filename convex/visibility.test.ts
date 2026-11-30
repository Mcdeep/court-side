/// <reference types="vite/client" />
import { describe, expect, test } from "vitest";
import { convexTest } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob(["./**/*.ts", "./_generated/*.js", "!./**/*.test.ts"]);

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const organizationId = await ctx.db.insert("organizations", {
      clerkOrgId: "club",
      name: "Club",
      slug: "club",
      status: "active",
    });
    const venueId = await ctx.db.insert("venues", { organizationId, name: "V", courtCount: 2 });
    const addUser = (id: string, isSuperAdmin?: boolean) =>
      ctx.db.insert("users", {
        clerkUserId: id,
        name: id,
        email: `${id}@example.test`,
        isSuperAdmin,
      });
    const userId = await addUser("member");
    await addUser("outsider");
    await addUser("super", true);
    await ctx.db.insert("members", { organizationId, name: "Roster", userId });
    await ctx.db.insert("playerRatings", {
      organizationId,
      userId,
      totalPoints: 5,
      tournamentsPlayed: 1,
    });
    const seriesId = await ctx.db.insert("series", { organizationId, name: "Weekly" });
    const tournamentId = await ctx.db.insert("tournaments", {
      organizationId,
      venueId,
      seriesId,
      name: "T",
      format: "americano",
      state: "in_progress",
      startsAt: 0,
      endsAt: 1,
      managePin: "1234",
    });
    const players = [];
    for (let i = 0; i < 5; i++)
      players.push(
        await ctx.db.insert("participants", {
          tournamentId,
          userId: i === 0 ? userId : undefined,
          entryType: "solo",
          isWalkIn: i !== 0,
          walkInName: i === 0 ? undefined : `W${i}`,
        }),
      );
    await ctx.db.insert("ratingHistory", {
      organizationId,
      userId,
      tournamentId,
      placement: 1,
      pointsEarned: 5,
    });
    const [pairAId, pairBId] = [
      await ctx.db.insert("pairs", {
        tournamentId,
        participantAId: players[0],
        participantBId: players[1],
      }),
      await ctx.db.insert("pairs", {
        tournamentId,
        participantAId: players[2],
        participantBId: players[3],
      }),
    ];
    const roundId = await ctx.db.insert("rounds", {
      tournamentId,
      roundNumber: 1,
      state: "in_progress",
    });
    const matchId = await ctx.db.insert("matches", {
      roundId,
      courtNumber: 1,
      pairAId,
      pairBId,
      state: "in_progress",
    });
    return { organizationId, userId, seriesId, tournamentId, players, roundId, matchId };
  });
  const as = (id: string, org: string) => t.withIdentity({ tokenIdentifier: id, org_id: org });
  const viewers = {
    anonymous: t,
    outsider: as("outsider", "other"),
    member: as("member", "club"),
    super: as("super", "none"),
  };
  return { t, ...ids, viewers };
}

const CASES = [
  ["anonymous", false],
  ["outsider", false],
  ["member", true],
  ["super", true],
] as const;

describe.each(CASES)("%s", (name, allowed) => {
  test("manage PIN", async () => {
    const { organizationId, tournamentId, viewers } = await setup();
    const viewer = viewers[name];
    const found = await Promise.all([
      viewer.query(api.tournaments.get, { tournamentId }),
      viewer.query(api.tournaments.list, { organizationId }).then((rows) => rows[0]),
      viewer.query(api.tournaments.listWithDetails, { organizationId }).then((rows) => rows[0]),
      viewer
        .query(api.tournaments.listByOrgIds, { organizationIds: [organizationId] })
        .then((rows) => rows[0]),
    ]);
    for (const tournament of found) {
      expect(tournament?.name).toBe("T");
      expect(tournament?.managePin).toBe(allowed ? "1234" : undefined);
    }
  });

  test("emails", async () => {
    const { organizationId, seriesId, viewers } = await setup();
    const viewer = viewers[name];
    const email = allowed ? "member@example.test" : "";
    const [rankings, series, roster, history] = await Promise.all([
      viewer.query(api.ratings.getRankings, { organizationId }),
      viewer.query(api.ratings.getRankings, { organizationId, seriesId }),
      viewer.query(api.members.listByOrg, { organizationId }),
      viewer.query(api.participants.listByOrg, { organizationId }),
    ]);
    expect(rankings[0].email).toBe(email);
    expect(series[0].email).toBe(email);
    expect(roster[0].email ?? "").toBe(email);
    expect(history.members[0].email).toBe(email);
    expect(history.members[0]).not.toHaveProperty("clerkUserId");
  });

  test("account list", async () => {
    const { organizationId, viewers } = await setup();
    const inOrg = await viewers[name].query(api.users.list, { organizationId });
    const platform = await viewers[name].query(api.users.list, {});
    expect(inOrg).toHaveLength(allowed ? 3 : 0);
    expect(platform).toHaveLength(name === "super" ? 3 : 0);
    for (const user of [...inOrg, ...platform]) expect(user).not.toHaveProperty("clerkUserId");
  });
});

test("an identity without a profile gets no account list", async () => {
  const { organizationId, t } = await setup();
  const stranger = t.withIdentity({ tokenIdentifier: "unregistered", org_id: "club" });
  expect(await stranger.query(api.users.list, { organizationId })).toEqual([]);
});

test("a player who is not an organiser cannot read the PIN of an event they joined", async () => {
  const { t, viewers } = await setup();
  const player = t.withIdentity({ tokenIdentifier: "member" });
  const [mine] = await player.query(api.tournaments.listMyTournaments, {});
  expect(mine).toMatchObject({ name: "T", clubName: "Club" });
  expect(mine.managePin).toBeUndefined();
  const [asMember] = await viewers.member.query(api.tournaments.listMyTournaments, {});
  expect(asMember.managePin).toBe("1234");
});

test("the compact Clerk org claim also identifies a member", async () => {
  const { t, tournamentId } = await setup();
  const member = t.withIdentity({ tokenIdentifier: "member", o: { id: "club", rol: "member" } });
  expect(await member.query(api.tournaments.get, { tournamentId })).toHaveProperty(
    "managePin",
    "1234",
  );
});

test("the PIN still opens the manage page without a login", async () => {
  const { t, tournamentId } = await setup();
  expect(await t.query(api.tournaments.getForManage, { tournamentId, pin: "1234" })).not.toBeNull();
  expect(await t.query(api.tournaments.getForManage, { tournamentId, pin: "0000" })).toBeNull();
});

test("public match and participant queries return only the name of a user", async () => {
  const { t, tournamentId, roundId, userId } = await setup();
  const [player] = await t.query(api.participants.list, { tournamentId });
  const [match] = await t.query(api.matches.listByRound, { roundId });
  expect(player.user).toEqual({ _id: userId, name: "member" });
  expect(match.pairA.participantA?.user).toEqual({ _id: userId, name: "member" });
});

test("only a player in the match can be the submitter of a score", async () => {
  const { viewers, matchId, players } = await setup();
  const score = { matchId, scoreA: 6, scoreB: 3 };
  await expect(
    viewers.member.mutation(api.scores.submit, { ...score, submittedBy: players[4] }),
  ).rejects.toThrow("Player is not in this match");
  expect(
    await viewers.member.mutation(api.scores.submit, { ...score, submittedBy: players[0] }),
  ).toEqual({ status: "pending" });
});

test("a new venue needs a name and a court", async () => {
  const { viewers, organizationId } = await setup();
  const create = (name: string, courtCount: number) =>
    viewers.member.mutation(api.venues.create, { organizationId, name, courtCount });
  await expect(create(" ", 1)).rejects.toThrow("Name required");
  await expect(create("Hall", 0)).rejects.toThrow("at least 1 court");
  await expect(create(" Hall ", 1)).resolves.toBeDefined();
});
