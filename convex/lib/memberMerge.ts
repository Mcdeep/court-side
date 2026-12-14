import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";

// Merging a duplicate roster member into the one being kept. The public
// functions live in convex/members.ts (merge, mergePreview); they check
// access, then call planMerge and applyMerge.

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

export type Totals = { points: number | undefined; tournaments: number; skillRating: number | undefined };

// Everything a merge would read and produce, shared by mergePreview (so
// the confirmation shows exactly what will happen) and merge. `error` is
// set when the merge must be refused.
export async function planMerge(ctx: QueryCtx, keep: Doc<"members">, drop: Doc<"members">) {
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

export type MergePlan = Awaited<ReturnType<typeof planMerge>>;

// Moves the duplicate's entries and awards to `keep`, carries its points
// over (onto playerRatings if the merged member is linked), logs the merge
// in memberMerges, then deletes the duplicate. The plan must have no error.
export async function applyMerge(
  ctx: MutationCtx,
  keep: Doc<"members">,
  drop: Doc<"members">,
  plan: MergePlan,
  options: { name?: string; mergedBy: Id<"users"> },
) {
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
      mergedBy: options.mergedBy,
      keptBefore: memberSnapshot(keep),
      dropped: memberSnapshot(drop),
      movedParticipantIds: dropEntries.map((p) => p._id),
      movedRatingHistoryIds: dropAwards.map((a) => a._id),
      playerRatingsDelta,
    });

    await ctx.db.delete(drop._id);
    await ctx.db.patch(keep._id, {
      name: options.name?.trim() || keep.name,
      userId,
      startingPoints: addOptional(keep.startingPoints, drop.startingPoints),
      tournamentsPlayed: addOptional(keep.tournamentsPlayed, drop.tournamentsPlayed),
      skillRating: keep.skillRating ?? drop.skillRating,
    });
}
