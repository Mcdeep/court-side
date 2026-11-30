import { internalMutation, query } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { getTournamentStandings } from "./lib/tournamentStandings";
import { getRecordedScore } from "./lib/recordedScore";

export const get = query({
  args: { tournamentId: v.id("tournaments") },
  returns: v.array(
    v.object({
      _id: v.id("participants"),
      participantId: v.id("participants"),
      participantIds: v.array(v.id("participants")),
      points: v.number(),
      wins: v.number(),
      losses: v.number(),
      played: v.number(),
      pointDiff: v.union(v.number(), v.null()),
      rank: v.number(),
      tied: v.boolean(),
      tiebreaksUnavailable: v.boolean(),
      group: v.optional(v.union(v.literal(1), v.literal(2))),
      groupRank: v.optional(v.number()),
      groupTied: v.optional(v.boolean()),
      finalPlacement: v.optional(v.number()),
      players: v.array(v.object({ displayName: v.string() })),
    }),
  ),
  handler: async (ctx, args) => {
    const tournament = await ctx.db.get(args.tournamentId);
    return tournament ? getTournamentStandings(ctx, tournament) : [];
  },
});

type Contribution = { points: number; wins: number; losses: number; draws: number };

// Whether a match feeds the stored leaderboard at all.
function countsTowardLeaderboard(
  tournament: Doc<"tournaments"> | null,
  round: Doc<"rounds">,
  match: Doc<"matches">,
) {
  if (tournament?.americanoVariant === "double" && round.stage === "final") return false;
  if (tournament?.format === "snakes_and_ladders" && match.courtNumber !== 1) return false;
  return true;
}

// What one side of a match adds to each of its players' rows.
// "accumulate": each player's own score counts, win, lose or draw.
// "differential": the winning margin counts, positive for the winners
// and negative for the losers (e.g. 6-3 -> +3 / -3). A draw adds 0.
// A draw counts as neither a win nor a loss.
function contribution(
  tournament: Doc<"tournaments"> | null,
  scoreFor: number,
  against: number,
): Contribution {
  const differential = tournament?.leaderboardScoringMode === "differential";
  return {
    points: differential ? scoreFor - against : scoreFor,
    wins: Number(scoreFor > against),
    losses: Number(scoreFor < against),
    draws: Number(scoreFor === against),
  };
}

export const recalculate = internalMutation({
  args: {
    matchId: v.id("matches"),
    scoreA: v.number(),
    scoreB: v.number(),
    // Set when re-scoring an already-completed match, so the prior
    // contribution can be reversed instead of double-counted.
    prevScoreA: v.optional(v.number()),
    prevScoreB: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const match = await ctx.db.get(args.matchId);
    if (!match) return;

    const round = await ctx.db.get(match.roundId);
    if (!round) return;

    const tournament = await ctx.db.get(round.tournamentId);
    if (!countsTowardLeaderboard(tournament, round, match)) return;

    const pairA = await ctx.db.get(match.pairAId);
    const pairB = await ctx.db.get(match.pairBId);
    if (!pairA || !pairB) return;

    const hadPrev = args.prevScoreA !== undefined && args.prevScoreB !== undefined;
    const sides = [
      {
        pair: pairA,
        now: contribution(tournament, args.scoreA, args.scoreB),
        before: hadPrev ? contribution(tournament, args.prevScoreA!, args.prevScoreB!) : null,
      },
      {
        pair: pairB,
        now: contribution(tournament, args.scoreB, args.scoreA),
        before: hadPrev ? contribution(tournament, args.prevScoreB!, args.prevScoreA!) : null,
      },
    ];

    for (const { pair, now, before } of sides) {
      for (const participantId of [pair.participantAId, pair.participantBId]) {
        const existing = await ctx.db
          .query("leaderboard")
          .withIndex("by_tournament_and_participant", (q) =>
            q.eq("tournamentId", round.tournamentId).eq("participantId", participantId),
          )
          .unique();

        if (existing) {
          await ctx.db.patch(existing._id, {
            points: existing.points + now.points - (before?.points ?? 0),
            wins: existing.wins + now.wins - (before?.wins ?? 0),
            losses: existing.losses + now.losses - (before?.losses ?? 0),
            draws: (existing.draws ?? 0) + now.draws - (before?.draws ?? 0),
          });
        } else {
          await ctx.db.insert("leaderboard", {
            tournamentId: round.tournamentId,
            participantId,
            ...now,
          });
        }
      }
    }
  },
});

const rebuildStatus = v.union(
  v.literal("rebuilt"),
  v.literal("no_draws"),
  v.literal("missing_scores"),
);

// Recomputes a tournament's stored leaderboard rows from its match scores.
// Rows written before draws were tracked counted a draw as a loss for pair A
// and a win for pair B; this replaces them with the current rules. Only
// tournaments with a drawn match are touched. A tournament is skipped when
// any completed match lacks a recorded score, because its rows are then the
// only record of that result.
async function rebuildTournamentLeaderboard(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
): Promise<"rebuilt" | "no_draws" | "missing_scores"> {
  const rounds = await ctx.db
    .query("rounds")
    .withIndex("by_tournament", (q) => q.eq("tournamentId", tournament._id))
    .take(1001);
  if (rounds.length > 1000) throw new Error("Too many rounds to rebuild the leaderboard");

  const totals = new Map<Id<"participants">, Contribution>();
  let hasDraw = false;
  for (const round of rounds) {
    const matches = await ctx.db
      .query("matches")
      .withIndex("by_round", (q) => q.eq("roundId", round._id))
      .take(50);
    for (const match of matches) {
      if (match.state !== "completed" || !countsTowardLeaderboard(tournament, round, match))
        continue;
      const score = getRecordedScore(match);
      if (!score) return "missing_scores";
      const [pairA, pairB] = await Promise.all([
        ctx.db.get(match.pairAId),
        ctx.db.get(match.pairBId),
      ]);
      if (!pairA || !pairB) continue;
      if (score.scoreA === score.scoreB) hasDraw = true;
      for (const [pair, scoreFor, against] of [
        [pairA, score.scoreA, score.scoreB],
        [pairB, score.scoreB, score.scoreA],
      ] as const) {
        const add = contribution(tournament, scoreFor, against);
        for (const id of [pair.participantAId, pair.participantBId]) {
          const row = totals.get(id) ?? { points: 0, wins: 0, losses: 0, draws: 0 };
          row.points += add.points;
          row.wins += add.wins;
          row.losses += add.losses;
          row.draws += add.draws;
          totals.set(id, row);
        }
      }
    }
  }
  if (!hasDraw) return "no_draws";

  const existing = await ctx.db
    .query("leaderboard")
    .withIndex("by_tournament", (q) => q.eq("tournamentId", tournament._id))
    .take(200);
  for (const entry of existing) {
    const row = totals.get(entry.participantId);
    if (row) {
      await ctx.db.patch(entry._id, row);
      totals.delete(entry.participantId);
    } else {
      await ctx.db.delete(entry._id);
    }
  }
  for (const [participantId, row] of totals)
    await ctx.db.insert("leaderboard", { tournamentId: tournament._id, participantId, ...row });
  return "rebuilt";
}

export const rebuildForTournament = internalMutation({
  args: { tournamentId: v.id("tournaments") },
  returns: rebuildStatus,
  handler: async (ctx, args) => {
    const tournament = await ctx.db.get(args.tournamentId);
    if (!tournament) throw new Error("Tournament not found");
    return rebuildTournamentLeaderboard(ctx, tournament);
  },
});

// One-off backfill for #37. Safe to re-run: a rebuild from match scores gives
// the same rows every time. Run with:
//   npx convex run leaderboard:backfillDraws
export const backfillDraws = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("tournaments")
      .paginate({ numItems: 10, cursor: args.cursor ?? null });
    for (const tournament of page.page) {
      const status = await rebuildTournamentLeaderboard(ctx, tournament);
      if (status !== "no_draws") console.log(`${tournament._id} (${tournament.name}): ${status}`);
    }
    if (!page.isDone)
      await ctx.scheduler.runAfter(0, internal.leaderboard.backfillDraws, {
        cursor: page.continueCursor,
      });
    return null;
  },
});
