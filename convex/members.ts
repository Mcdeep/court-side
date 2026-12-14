import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { isOrgMember, requireOrgAdmin } from "./lib/auth";
import type { Doc } from "./_generated/dataModel";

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

// Folds a duplicate roster row (dropMemberId) into the one being kept:
// its tournament entries and rating awards move over, its points and
// tournament count are added on, and it is deleted. A memberMerges row
// records everything needed to undo it by hand.
export const merge = mutation({
  args: {
    keepMemberId: v.id("members"),
    dropMemberId: v.id("members"),
    name: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (args.keepMemberId === args.dropMemberId) {
      throw new Error("Pick two different members to merge");
    }
    const keep = await ctx.db.get(args.keepMemberId);
    const drop = await ctx.db.get(args.dropMemberId);
    if (!keep || !drop) throw new Error("Member not found");
    if (keep.organizationId !== drop.organizationId) {
      throw new Error("Members belong to different organisations");
    }
    const { user } = await requireOrgAdmin(ctx, keep.organizationId);

    if (keep.userId && drop.userId) {
      throw new Error("Both members are linked to different accounts — unlink one first");
    }

    const name = args.name?.trim() || keep.name;

    const keepEntries = await ctx.db
      .query("participants")
      .withIndex("by_member", (q) => q.eq("memberId", keep._id))
      .take(500);
    const dropEntries = await ctx.db
      .query("participants")
      .withIndex("by_member", (q) => q.eq("memberId", drop._id))
      .take(500);
    const keepTournaments = new Set(keepEntries.map((p) => p.tournamentId));
    if (dropEntries.some((p) => keepTournaments.has(p.tournamentId))) {
      throw new Error(
        "These members played in the same tournament, so they look like different people",
      );
    }

    const dropAwards = await ctx.db
      .query("ratingHistory")
      .withIndex("by_member", (q) => q.eq("memberId", drop._id))
      .take(500);

    for (const p of dropEntries) await ctx.db.patch(p._id, { memberId: keep._id });
    for (const a of dropAwards) await ctx.db.patch(a._id, { memberId: keep._id });

    // A linked member's running total lives on playerRatings, so the
    // unlinked row's points have to be added there to count in rankings.
    const userId = keep.userId ?? drop.userId;
    let playerRatingsDelta: { points: number; tournaments: number } | undefined;
    if (userId) {
      const linked = keep.userId ? keep : drop;
      const unlinked = keep.userId ? drop : keep;
      const points = unlinked.startingPoints ?? 0;
      const tournaments = unlinked.tournamentsPlayed ?? 0;
      const rating = await ctx.db
        .query("playerRatings")
        .withIndex("by_organization_and_user", (q) =>
          q.eq("organizationId", keep.organizationId).eq("userId", userId),
        )
        .unique();
      if (rating) {
        if (points !== 0 || tournaments !== 0) {
          await ctx.db.patch(rating._id, {
            totalPoints: rating.totalPoints + points,
            tournamentsPlayed: rating.tournamentsPlayed + tournaments,
          });
          playerRatingsDelta = { points, tournaments };
        }
      } else if (unlinked.startingPoints !== undefined || tournaments !== 0) {
        // No rating yet: the linked row's own startingPoints is what
        // rankings show today, so seed from both rows.
        await ctx.db.insert("playerRatings", {
          organizationId: keep.organizationId,
          userId,
          totalPoints: (linked.startingPoints ?? 0) + points,
          tournamentsPlayed: (linked.tournamentsPlayed ?? 0) + tournaments,
        });
        playerRatingsDelta = { points, tournaments };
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
      name,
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
