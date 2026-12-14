import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { isOrgMember, publicUser, requireOrgAdmin, requireUser } from "./lib/auth";
import { splitDoubleAmericanoGroups } from "./formats/double_americano";
import {
  groupSplitModeValidator,
  isDoubleAmericano,
  participantSkillRating,
} from "./lib/doubleAmericano";
import type { MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";

const MIN_SKILL_RATING = 1;
const MAX_SKILL_RATING = 7;

function assertValidSkillRating(skillRating: number | undefined) {
  if (skillRating === undefined) return;
  if (skillRating < MIN_SKILL_RATING || skillRating > MAX_SKILL_RATING) {
    throw new Error(`Rating must be between ${MIN_SKILL_RATING} and ${MAX_SKILL_RATING}`);
  }
}

// Every admin-added participant comes from the org's member roster — see
// convex/members.ts. There is no separate "raw walk-in" path any more: a
// name with no account is just an unlinked roster member, so it gets the
// same persistence (participation history, accumulating points, and the
// option to link an account later) a linked member already has.
export const add = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    memberId: v.id("members"),
    entryType: v.union(v.literal("solo"), v.literal("pair"), v.literal("team")),
  },
  handler: async (ctx, args) => {
    const tournament = await ctx.db.get(args.tournamentId);
    if (!tournament) throw new Error("Tournament not found");
    await requireOrgAdmin(ctx, tournament.organizationId);
    if (tournament.state !== "draft" && tournament.state !== "registration_open") {
      throw new Error("Tournament is not accepting participants");
    }

    const member = await ctx.db.get(args.memberId);
    if (!member) throw new Error("Member not found");
    if (member.organizationId !== tournament.organizationId) {
      throw new Error("Member does not belong to this organisation");
    }

    const isWalkIn = !member.userId;
    return ctx.db.insert("participants", {
      tournamentId: args.tournamentId,
      userId: member.userId,
      memberId: args.memberId,
      entryType: args.entryType,
      isWalkIn,
      walkInName: isWalkIn ? member.name : undefined,
      skillRating: isWalkIn ? member.skillRating : undefined,
    });
  },
});

// Legacy-only: for participants added before the member roster existed
// (no memberId). Anyone added since should have their rating set via
// members.setSkillRating instead, so it's reusable across tournaments.
export const setSkillRating = mutation({
  args: {
    participantId: v.id("participants"),
    skillRating: v.number(),
  },
  handler: async (ctx, args) => {
    const participant = await ctx.db.get(args.participantId);
    if (!participant) throw new Error("Participant not found");
    const tournament = await ctx.db.get(participant.tournamentId);
    if (!tournament) throw new Error("Tournament not found");
    await requireOrgAdmin(ctx, tournament.organizationId);
    if (!participant.isWalkIn) {
      throw new Error("Set ratings for members from the Players page");
    }
    if (participant.memberId) {
      throw new Error("Set this player's rating from the Players page instead");
    }
    assertValidSkillRating(args.skillRating);
    await ctx.db.patch(args.participantId, { skillRating: args.skillRating });
  },
});

export const setCheckedIn = mutation({
  args: {
    participantId: v.id("participants"),
    checkedIn: v.boolean(),
  },
  handler: async (ctx, args) => {
    const participant = await ctx.db.get(args.participantId);
    if (!participant) throw new Error("Participant not found");
    const tournament = await ctx.db.get(participant.tournamentId);
    if (!tournament) throw new Error("Tournament not found");
    await requireOrgAdmin(ctx, tournament.organizationId);
    await ctx.db.patch(args.participantId, { checkedIn: args.checkedIn });
  },
});

export const checkInAll = mutation({
  args: { tournamentId: v.id("tournaments") },
  handler: async (ctx, args) => {
    const tournament = await ctx.db.get(args.tournamentId);
    if (!tournament) throw new Error("Tournament not found");
    await requireOrgAdmin(ctx, tournament.organizationId);
    const participants = await ctx.db
      .query("participants")
      .withIndex("by_tournament", (q) => q.eq("tournamentId", args.tournamentId))
      .take(200);
    for (const p of participants) {
      if (!p.checkedIn) await ctx.db.patch(p._id, { checkedIn: true });
    }
  },
});

export const list = query({
  args: { tournamentId: v.id("tournaments") },
  handler: async (ctx, args) => {
    const tournament = await ctx.db.get(args.tournamentId);
    const participants = await ctx.db
      .query("participants")
      .withIndex("by_tournament", (q) => q.eq("tournamentId", args.tournamentId))
      .take(200);

    return Promise.all(
      participants.map(async (p) => {
        const member = p.memberId ? await ctx.db.get(p.memberId) : null;
        const resolvedUserId = member?.userId ?? p.userId;
        const user = resolvedUserId ? await ctx.db.get(resolvedUserId) : null;
        const rating = tournament
          ? await participantSkillRating(ctx, p, tournament.organizationId)
          : p.skillRating;
        return {
          ...p,
          user: publicUser(user),
          rating,
          ...(resolvedUserId ? { resolvedUserId } : {}),
        };
      }),
    );
  },
});

export const listByOrg = query({
  args: { organizationId: v.id("organizations") },
  handler: async (ctx, args) => {
    const tournaments = await ctx.db
      .query("tournaments")
      .withIndex("by_organization", (q) => q.eq("organizationId", args.organizationId))
      .take(50);

    const viewerIsMember = await isOrgMember(ctx, args.organizationId);
    const memberMap = new Map<string, { userId: Id<"users">; count: number }>();
    const walkInMap = new Map<string, { key: string; name: string; count: number }>();
    const rosterMembers = new Map<string, Doc<"members"> | null>();
    const getRosterMember = async (memberId: Id<"members">) => {
      if (!rosterMembers.has(memberId)) rosterMembers.set(memberId, await ctx.db.get(memberId));
      return rosterMembers.get(memberId) ?? null;
    };

    for (const t of tournaments) {
      const participants = await ctx.db
        .query("participants")
        .withIndex("by_tournament", (q) => q.eq("tournamentId", t._id))
        .take(200);

      for (const p of participants) {
        // Roster-backed entries group by their member (current name, or
        // their account once linked), so merged duplicates show as one
        // player. Older free-text walk-ins still group by the typed name.
        // The member's current link wins over the userId stored on the
        // entry, which goes stale after an unlink (same as `list`).
        const rosterMember = p.memberId ? await getRosterMember(p.memberId) : null;
        const userId = rosterMember?.userId ?? p.userId;
        if (userId) {
          const key = userId as string;
          const entry = memberMap.get(key) ?? { userId, count: 0 };
          entry.count++;
          memberMap.set(key, entry);
        } else if (rosterMember || (p.isWalkIn && p.walkInName)) {
          const key = rosterMember ? `member:${rosterMember._id}` : `name:${p.walkInName}`;
          const name = rosterMember?.name ?? p.walkInName ?? "";
          const entry = walkInMap.get(key) ?? { key, name, count: 0 };
          entry.count++;
          walkInMap.set(key, entry);
        }
      }
    }

    const members = await Promise.all(
      [...memberMap.values()].map(async ({ userId, count }) => {
        const user = await ctx.db.get(userId);
        if (!user) return null;
        const playerRating = await ctx.db
          .query("playerRatings")
          .withIndex("by_organization_and_user", (q) =>
            q.eq("organizationId", args.organizationId).eq("userId", userId),
          )
          .unique();
        return {
          _id: user._id,
          name: user.name,
          email: viewerIsMember ? user.email : "",
          tournamentCount: count,
          skillRating: playerRating?.skillRating,
        };
      }),
    );

    return {
      members: members
        .filter((m): m is NonNullable<typeof m> => m !== null)
        .sort((a, b) => b.tournamentCount - a.tournamentCount),
      walkIns: [...walkInMap.values()].sort((a, b) => b.count - a.count),
    };
  },
});

export const selfJoin = mutation({
  args: { tournamentId: v.id("tournaments") },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const tournament = await ctx.db.get(args.tournamentId);
    if (!tournament) throw new Error("Tournament not found");
    if (tournament.state !== "draft" && tournament.state !== "registration_open") {
      throw new Error("Tournament is not accepting participants");
    }
    const existing = await ctx.db
      .query("participants")
      .withIndex("by_tournament", (q) => q.eq("tournamentId", args.tournamentId))
      .take(200);
    if (existing.some((p) => p.userId === user._id)) {
      throw new Error("Already joined");
    }
    return ctx.db.insert("participants", {
      tournamentId: args.tournamentId,
      userId: user._id,
      entryType: "solo",
      isWalkIn: false,
    });
  },
});

export const remove = mutation({
  args: { participantId: v.id("participants") },
  handler: async (ctx, args) => {
    const participant = await ctx.db.get(args.participantId);
    if (!participant) throw new Error("Participant not found");
    const tournament = await ctx.db.get(participant.tournamentId);
    if (!tournament) throw new Error("Tournament not found");
    await requireOrgAdmin(ctx, tournament.organizationId);
    if (tournament.state === "in_progress" || tournament.state === "completed") {
      throw new Error("Cannot remove participant from active tournament");
    }
    await ctx.db.delete(args.participantId);
  },
});

async function editableGroups(ctx: MutationCtx, tournamentId: Id<"tournaments">) {
  const tournament = await ctx.db.get(tournamentId);
  if (!tournament) throw new Error("Tournament not found");
  await requireOrgAdmin(ctx, tournament.organizationId);
  if (!isDoubleAmericano(tournament))
    throw new Error("Groups are only available for Double Americano");
  const round = await ctx.db
    .query("rounds")
    .withIndex("by_tournament", (q) => q.eq("tournamentId", tournamentId))
    .first();
  if (round) throw new Error("Cannot change groups after rounds are generated");
  if (!["draft", "registration_open", "published"].includes(tournament.state))
    throw new Error("Tournament is not accepting group changes");
  const participants = await ctx.db
    .query("participants")
    .withIndex("by_tournament", (q) => q.eq("tournamentId", tournamentId))
    .take(200);
  if (participants.length !== 16) throw new Error("Double Americano requires exactly 16 players");
  return { tournament, participants };
}

export const assignGroups = mutation({
  args: { tournamentId: v.id("tournaments"), mode: groupSplitModeValidator },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { tournament, participants } = await editableGroups(ctx, args.tournamentId);
    const players = await Promise.all(
      participants.map(async (p) => ({
        id: p._id,
        rating: await participantSkillRating(ctx, p, tournament.organizationId),
      })),
    );
    const [first] = splitDoubleAmericanoGroups(players, args.mode);
    const group1 = new Set(first);
    for (const participant of participants)
      await ctx.db.patch(participant._id, { group: group1.has(participant._id) ? 1 : 2 });
    await ctx.db.patch(tournament._id, { groupSplitMode: args.mode });
    return null;
  },
});

export const swapGroups = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    participantAId: v.id("participants"),
    participantBId: v.id("participants"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { participants } = await editableGroups(ctx, args.tournamentId);
    const a = participants.find((p) => p._id === args.participantAId);
    const b = participants.find((p) => p._id === args.participantBId);
    if (!a?.group || !b?.group || a.group === b.group)
      throw new Error("Select one player from each group");
    await ctx.db.patch(a._id, { group: b.group });
    await ctx.db.patch(b._id, { group: a.group });
    return null;
  },
});
