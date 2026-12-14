import { mutation, query, type QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import { isOrgMember, requireOrgAdmin } from "./lib/auth";
import type { Doc, Id } from "./_generated/dataModel";

const MIN_SKILL_RATING = 1;
const MAX_SKILL_RATING = 7;

function assertValidSkillRating(skillRating: number | undefined) {
  if (skillRating === undefined) return;
  if (skillRating < MIN_SKILL_RATING || skillRating > MAX_SKILL_RATING) {
    throw new Error(`Rating must be between ${MIN_SKILL_RATING} and ${MAX_SKILL_RATING}`);
  }
}

export const add = mutation({
  args: {
    organizationId: v.id("organizations"),
    name: v.string(),
    skillRating: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireOrgAdmin(ctx, args.organizationId);
    const name = args.name.trim();
    if (!name) throw new Error("Name is required");
    assertValidSkillRating(args.skillRating);
    return ctx.db.insert("members", {
      organizationId: args.organizationId,
      name,
      skillRating: args.skillRating,
    });
  },
});

export const bulkImport = mutation({
  args: {
    organizationId: v.id("organizations"),
    rows: v.array(
      v.object({
        name: v.string(),
        startingPoints: v.optional(v.number()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    await requireOrgAdmin(ctx, args.organizationId);
    const ids = [];
    for (const row of args.rows) {
      const name = row.name.trim();
      if (!name) continue;
      ids.push(
        await ctx.db.insert("members", {
          organizationId: args.organizationId,
          name,
          startingPoints: row.startingPoints,
        }),
      );
    }
    return { imported: ids.length };
  },
});

export const link = mutation({
  args: {
    memberId: v.id("members"),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const member = await ctx.db.get(args.memberId);
    if (!member) throw new Error("Member not found");
    await requireOrgAdmin(ctx, member.organizationId);
    if (member.userId) throw new Error("Member is already linked");

    const existingLink = await ctx.db
      .query("members")
      .withIndex("by_organization_and_user", (q) =>
        q.eq("organizationId", member.organizationId).eq("userId", args.userId),
      )
      .unique();
    if (existingLink) throw new Error("This account is already linked to another roster member");

    await ctx.db.patch(args.memberId, { userId: args.userId });

    if (member.startingPoints !== undefined) {
      const existingRating = await ctx.db
        .query("playerRatings")
        .withIndex("by_organization_and_user", (q) =>
          q.eq("organizationId", member.organizationId).eq("userId", args.userId),
        )
        .unique();
      if (!existingRating) {
        await ctx.db.insert("playerRatings", {
          organizationId: member.organizationId,
          userId: args.userId,
          totalPoints: member.startingPoints,
          tournamentsPlayed: member.tournamentsPlayed ?? 0,
        });
      }
    }
  },
});

export const unlink = mutation({
  args: { memberId: v.id("members") },
  handler: async (ctx, args) => {
    const member = await ctx.db.get(args.memberId);
    if (!member) throw new Error("Member not found");
    await requireOrgAdmin(ctx, member.organizationId);
    await ctx.db.patch(args.memberId, { userId: undefined });
  },
});

export const remove = mutation({
  args: { memberId: v.id("members") },
  handler: async (ctx, args) => {
    const member = await ctx.db.get(args.memberId);
    if (!member) throw new Error("Member not found");
    await requireOrgAdmin(ctx, member.organizationId);
    const referenced = await ctx.db
      .query("participants")
      .withIndex("by_member", (q) => q.eq("memberId", args.memberId))
      .take(1);
    if (referenced.length > 0) {
      throw new Error("Cannot remove a member who has already played in a tournament");
    }
    await ctx.db.delete(args.memberId);
  },
});

export const setSkillRating = mutation({
  args: {
    memberId: v.id("members"),
    skillRating: v.number(),
  },
  handler: async (ctx, args) => {
    const member = await ctx.db.get(args.memberId);
    if (!member) throw new Error("Member not found");
    await requireOrgAdmin(ctx, member.organizationId);
    if (member.userId) {
      throw new Error("Set ratings for linked members from their account rating instead");
    }
    assertValidSkillRating(args.skillRating);
    await ctx.db.patch(args.memberId, { skillRating: args.skillRating });
  },
});

// At most this many tournament entries / rating awards per member can be
// moved in one merge transaction. Anything bigger is refused up front
// rather than half-merged.
const MERGE_LIMIT = 500;

function addOptional(a: number | undefined, b: number | undefined) {
  return a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0);
}

function memberSnapshot(m: Doc<"members">) {
  return {
    name: m.name,
    userId: m.userId,
    startingPoints: m.startingPoints,
    tournamentsPlayed: m.tournamentsPlayed,
    skillRating: m.skillRating,
  };
}

type Totals = { points: number | undefined; tournaments: number; skillRating: number | undefined };

// Everything a merge would read and produce, shared by mergePreview (so
// the confirmation shows exactly what will happen) and merge. `error` is
// set when the merge must be refused.
async function planMerge(ctx: QueryCtx, keep: Doc<"members">, drop: Doc<"members">) {
  let error: string | null = null;
  if (keep._id === drop._id) error = "Pick two different members to merge";
  else if (keep.organizationId !== drop.organizationId) {
    error = "Members belong to different organisations";
  } else if (keep.userId && drop.userId) {
    error = "Both members are linked to different accounts — unlink one first";
  }

  const [keepEntries, dropEntries, dropAwards] = await Promise.all([
    ctx.db
      .query("participants")
      .withIndex("by_member", (q) => q.eq("memberId", keep._id))
      .take(MERGE_LIMIT + 1),
    ctx.db
      .query("participants")
      .withIndex("by_member", (q) => q.eq("memberId", drop._id))
      .take(MERGE_LIMIT + 1),
    ctx.db
      .query("ratingHistory")
      .withIndex("by_member", (q) => q.eq("memberId", drop._id))
      .take(MERGE_LIMIT + 1),
  ]);
  if (
    !error &&
    [keepEntries, dropEntries, dropAwards].some((rows) => rows.length > MERGE_LIMIT)
  ) {
    error = `One of these members has more than ${MERGE_LIMIT} tournament entries, too many to merge here`;
  }
  const keepTournaments = new Set(keepEntries.map((p) => p.tournamentId));
  if (!error && dropEntries.some((p) => keepTournaments.has(p.tournamentId))) {
    error = "These members played in the same tournament, so they look like different people";
  }

  // A linked member's running total lives on playerRatings, not on the
  // member row (see ratings.awardRatings).
  const userId = keep.userId ?? drop.userId;
  const rating = userId
    ? await ctx.db
        .query("playerRatings")
        .withIndex("by_organization_and_user", (q) =>
          q.eq("organizationId", keep.organizationId).eq("userId", userId),
        )
        .unique()
    : null;

  const current = (m: Doc<"members">): Totals =>
    m.userId && rating
      ? {
          points: rating.totalPoints,
          tournaments: rating.tournamentsPlayed,
          skillRating: rating.skillRating,
        }
      : {
          points: m.startingPoints,
          tournaments: m.tournamentsPlayed ?? 0,
          skillRating: m.skillRating,
        };
  const keepTotals = current(keep);
  const dropTotals = current(drop);
  const result: Totals = {
    points: addOptional(keepTotals.points, dropTotals.points),
    tournaments: keepTotals.tournaments + dropTotals.tournaments,
    skillRating: userId
      ? (current(keep.userId ? keep : drop).skillRating ??
        (keep.userId ? drop : keep).skillRating)
      : (keep.skillRating ?? drop.skillRating),
  };

  return {
    error,
    userId,
    rating,
    keepEntries,
    dropEntries,
    dropAwards,
    keepTotals,
    dropTotals,
    result,
  };
}

async function loadPair(
  ctx: QueryCtx,
  args: { keepMemberId: Id<"members">; dropMemberId: Id<"members"> },
) {
  const keep = await ctx.db.get(args.keepMemberId);
  const drop = await ctx.db.get(args.dropMemberId);
  if (!keep || !drop) throw new Error("Member not found");
  const { user } = await requireOrgAdmin(ctx, keep.organizationId);
  return { keep, drop, user };
}

const mergeArgs = {
  keepMemberId: v.id("members"),
  dropMemberId: v.id("members"),
};

// What the merge confirmation dialog shows: each side's current totals
// (account totals for a linked member) and the merged result.
export const mergePreview = query({
  args: mergeArgs,
  handler: async (ctx, args) => {
    // null once a merge has deleted one of them, so the open dialog
    // doesn't error while it closes.
    const keep = await ctx.db.get(args.keepMemberId);
    const drop = await ctx.db.get(args.dropMemberId);
    if (!keep || !drop) return null;
    await requireOrgAdmin(ctx, keep.organizationId);
    const plan = await planMerge(ctx, keep, drop);
    return {
      error: plan.error,
      keep: plan.keepTotals,
      drop: plan.dropTotals,
      result: plan.result,
      movedEntries: plan.dropEntries.length,
    };
  },
});

// Folds a duplicate roster row (dropMemberId) into the one being kept:
// its tournament entries and rating awards move over, its points and
// tournament count are added on, and it is deleted. A memberMerges row
// records everything needed to undo it by hand.
export const merge = mutation({
  args: { ...mergeArgs, name: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { keep, drop, user } = await loadPair(ctx, args);
    const plan = await planMerge(ctx, keep, drop);
    if (plan.error) throw new Error(plan.error);
    const { userId, rating, dropEntries, dropAwards } = plan;

    for (const p of dropEntries) await ctx.db.patch(p._id, { memberId: keep._id });
    for (const a of dropAwards) await ctx.db.patch(a._id, { memberId: keep._id });

    // The unlinked row's points aren't in playerRatings yet, so add them
    // there for the merged member to rank correctly.
    let playerRatingsDelta;
    if (userId) {
      const linked = keep.userId ? keep : drop;
      const unlinked = keep.userId ? drop : keep;
      const points = unlinked.startingPoints ?? 0;
      const tournaments = unlinked.tournamentsPlayed ?? 0;
      const skillRating =
        rating?.skillRating === undefined ? unlinked.skillRating : undefined;
      if (rating) {
        if (points !== 0 || tournaments !== 0 || skillRating !== undefined) {
          await ctx.db.patch(rating._id, {
            totalPoints: rating.totalPoints + points,
            tournamentsPlayed: rating.tournamentsPlayed + tournaments,
            ...(skillRating !== undefined && { skillRating }),
          });
          playerRatingsDelta = { points, tournaments, skillRating, created: false };
        }
      } else if (
        unlinked.startingPoints !== undefined ||
        tournaments !== 0 ||
        skillRating !== undefined
      ) {
        // No rating yet: rankings currently show the linked row's own
        // startingPoints, so seed from both rows.
        await ctx.db.insert("playerRatings", {
          organizationId: keep.organizationId,
          userId,
          totalPoints: (linked.startingPoints ?? 0) + points,
          tournamentsPlayed: (linked.tournamentsPlayed ?? 0) + tournaments,
          skillRating: linked.skillRating ?? skillRating,
        });
        playerRatingsDelta = { points, tournaments, skillRating, created: true };
      }
    }

    await ctx.db.insert("memberMerges", {
      organizationId: keep.organizationId,
      keptMemberId: keep._id,
      droppedMemberId: drop._id,
      mergedBy: user._id,
      keptBefore: memberSnapshot(keep),
      dropped: memberSnapshot(drop),
      movedParticipantIds: dropEntries.map((p) => p._id),
      movedRatingHistoryIds: dropAwards.map((a) => a._id),
      playerRatingsDelta,
    });

    await ctx.db.delete(drop._id);
    await ctx.db.patch(keep._id, {
      name: args.name?.trim() || keep.name,
      userId,
      startingPoints: addOptional(keep.startingPoints, drop.startingPoints),
      tournamentsPlayed: addOptional(keep.tournamentsPlayed, drop.tournamentsPlayed),
      skillRating: keep.skillRating ?? drop.skillRating,
    });
    return null;
  },
});

export const listByOrg = query({
  args: { organizationId: v.id("organizations") },
  handler: async (ctx, args) => {
    const members = await ctx.db
      .query("members")
      .withIndex("by_organization", (q) => q.eq("organizationId", args.organizationId))
      .take(500);

    const viewerIsMember = await isOrgMember(ctx, args.organizationId);
    const resolved = await Promise.all(
      members.map(async (m) => {
        const user = m.userId ? await ctx.db.get(m.userId) : null;
        return {
          ...m,
          email: viewerIsMember ? user?.email : undefined,
        };
      }),
    );
    return resolved.sort((a, b) => a.name.localeCompare(b.name));
  },
});
