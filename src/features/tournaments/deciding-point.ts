export type Side = "A" | "B";

// A tied shared-total final is settled by one extra point (10–10 becomes
// 11–10). The score editor keeps the tie and its winner separate, so these
// convert between that and the saved score.

export function splitDecidingPoint(
  scoreA: number,
  scoreB: number,
  pointsToWin: number,
): { scoreA: number; scoreB: number; winner?: Side } {
  if (scoreA + scoreB !== pointsToWin + 1 || Math.abs(scoreA - scoreB) !== 1) {
    return { scoreA, scoreB };
  }
  const tiedScore = Math.min(scoreA, scoreB);
  return { scoreA: tiedScore, scoreB: tiedScore, winner: scoreA > scoreB ? "A" : "B" };
}

export function addDecidingPoint(scoreA: number, scoreB: number, winner?: Side) {
  return {
    scoreA: winner === "A" ? scoreA + 1 : scoreA,
    scoreB: winner === "B" ? scoreB + 1 : scoreB,
  };
}
