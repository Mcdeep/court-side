import { query } from "./_generated/server";
import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { computeAwards, type EngineInput } from "./lib/awards";
import { loadScoredMatches } from "./lib/scoredMatches";
import { getRankingOrder } from "./lib/tiebreaks";
import { getTournamentStandings, usesLegacyStandings } from "./lib/tournamentStandings";
import { isDoubleAmericano } from "./lib/doubleAmericano";

const awardValidator = v.object({
  id: v.string(),
  title: v.string(),
  emoji: v.string(),
  winners: v.array(v.string()),
  detail: v.string(),
  short: v.string(),
});

// End-of-tournament awards for the kiosk finished screen. Public like
// leaderboard.get, which the kiosk already reads without auth.
export const forTournament = query({
  args: { tournamentId: v.id("tournaments") },
  returns: v.array(awardValidator),
  handler: async (ctx, args) => {
    const tournament = await ctx.db.get(args.tournamentId);
    if (!tournament || tournament.state !== "completed") return [];

    const participants = await ctx.db
      .query("participants")
      .withIndex("by_tournament", (q) => q.eq("tournamentId", tournament._id))
      .take(200);
    const players = await Promise.all(
      participants.map(async (p) => {
        const user = p.userId ? await ctx.db.get(p.userId) : null;
        return {
          id: p._id as string,
          name: user?.name ?? p.walkInName ?? "Unknown",
          ...(p.group !== undefined ? { group: p.group } : {}),
          ...(p.teamId ? { teamId: p.teamId as string } : {}),
        };
      }),
    );

    const matches = await loadScoredMatches(ctx, tournament);

    const standings = await getTournamentStandings(ctx, tournament);
    const input: EngineInput = {
      format: tournament.format,
      double: isDoubleAmericano(tournament),
      scoringMode: tournament.scoringMode,
      pointsToWin: tournament.pointsToWin,
      leaderboardScoringMode: tournament.leaderboardScoringMode,
      rankingOrder: await rankingOrder(ctx, tournament),
      players,
      matches,
      finalStandings: standings.map((row) => ({
        participantIds: row.participantIds.map(String),
        rank: row.rank,
        ...(row.groupRank !== undefined ? { groupRank: row.groupRank } : {}),
      })),
    };
    return computeAwards(input);
  },
});

// Mirrors getTournamentStandings: tiebreak-ranked only for non-legacy Americano.
async function rankingOrder(ctx: Parameters<typeof usesLegacyStandings>[0], t: Doc<"tournaments">) {
  if (t.format === "americano" && !(await usesLegacyStandings(ctx, t)))
    return getRankingOrder(t.tiebreakOrder);
  return ["points"] as const;
}
