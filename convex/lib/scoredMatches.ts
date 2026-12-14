import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { EngineMatch } from "./awards/types";
import { getRecordedScore } from "./recordedScore";

// Every completed match of a tournament that has a recorded score, with its
// pairs resolved to participant ids. Shared by kiosk awards and series stats.
export async function loadScoredMatches(
  ctx: Pick<QueryCtx, "db">,
  tournament: Doc<"tournaments">,
): Promise<EngineMatch[]> {
  const rounds = await ctx.db
    .query("rounds")
    .withIndex("by_tournament", (q) => q.eq("tournamentId", tournament._id))
    .take(1000);
  const matches: EngineMatch[] = [];
  for (const round of rounds) {
    const roundMatches = await ctx.db
      .query("matches")
      .withIndex("by_round", (q) => q.eq("roundId", round._id))
      .take(50);
    for (const match of roundMatches) {
      if (match.state !== "completed") continue;
      const score = getRecordedScore(match);
      if (!score) continue;
      const [pairA, pairB] = await Promise.all([
        ctx.db.get(match.pairAId),
        ctx.db.get(match.pairBId),
      ]);
      if (!pairA || !pairB) continue;
      matches.push({
        roundNumber: round.roundNumber,
        stage: round.stage ?? "group",
        ...(match.finalMatchIndex !== undefined ? { finalIndex: match.finalMatchIndex } : {}),
        court: match.courtNumber,
        pairA: [pairA.participantAId, pairA.participantBId],
        pairB: [pairB.participantAId, pairB.participantBId],
        ...score,
      });
    }
  }
  return matches;
}
