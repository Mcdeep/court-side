import { useId, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "#/../convex/_generated/api";
import { AppDialog } from "#/components/app-dialog";
import { Button } from "#/components/ui/button";
import { Icon } from "#/components/ui/icon";
import { pairNames } from "#/lib/names";
import { POINTS_TO_WIN, TIME_BASED_MAX_SCORE } from "#/lib/constants";
import type { Match, PreviousScore } from "./types";
import { PreviousScoreForm } from "./previous-score-form";
import { useAsyncAction } from "#/hooks/use-async-action";
import { finalPlacementLabel } from "./final-label";
import { addDecidingPoint, splitDecidingPoint, type Side } from "./deciding-point";

export function MatchCell({
  match,
  pointsToWin = POINTS_TO_WIN,
  scoringMode = "first_to",
  pin,
}: {
  match: Match;
  pointsToWin?: number;
  scoringMode?: "first_to" | "shared_total" | "time_based";
  pin?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [a, setA] = useState(match.scoreA ?? 0);
  const [b, setB] = useState(match.scoreB ?? 0);
  const [decidingWinner, setDecidingWinner] = useState<Side>();
  const [previousScore, setPreviousScore] = useState<PreviousScore>();
  const deciderLabelId = useId();
  const { working, error, setError, run } = useAsyncAction();
  const saveResult = useMutation(api.scores.saveResult);
  const shared = scoringMode === "shared_total";
  const timeBased = scoringMode === "time_based";
  const entryMax = timeBased ? TIME_BASED_MAX_SCORE : pointsToWin;
  const placementLabel = finalPlacementLabel(match.finalMatchIndex);

  const sharedFinal = shared && match.finalMatchIndex !== undefined;
  const tiedScore = pointsToWin / 2;
  const needsDecider = sharedFinal && a === tiedScore && b === tiedScore;
  const result = addDecidingPoint(a, b, decidingWinner);

  function handleChangeA(n: number) {
    setA(n);
    if (shared) setB(pointsToWin - n);
    if (n !== tiedScore) setDecidingWinner(undefined);
  }

  function handleChangeB(n: number) {
    setB(n);
    if (shared) setA(pointsToWin - n);
    if (n !== tiedScore) setDecidingWinner(undefined);
  }

  function loadScores(scoreA: number, scoreB: number) {
    const loaded: ReturnType<typeof splitDecidingPoint> = sharedFinal
      ? splitDecidingPoint(scoreA, scoreB, pointsToWin)
      : { scoreA, scoreB };
    setA(loaded.scoreA);
    setB(loaded.scoreB);
    setDecidingWinner(loaded.winner);
  }

  const [nameA1, nameA2] = pairNames(match.pairA);
  const [nameB1, nameB2] = pairNames(match.pairB);

  const live = match.state === "in_progress";
  const final = match.state === "completed";
  const needsPreviousScore = final && (match.scoreA === undefined || match.scoreB === undefined);

  function startEditing() {
    setPreviousScore(undefined);
    setError("");
    loadScores(match.scoreA ?? 0, match.scoreB ?? 0);
    setEditing(true);
  }

  async function handleSave() {
    await run(async () => {
      await saveResult({ matchId: match._id, ...result, pin, previousScore });
      setEditing(false);
    });
  }

  return (
    <>
      {editing && (
        <AppDialog
          open
          onOpenChange={(o) => !o && setEditing(false)}
          maxWidth="sm:max-w-md"
          title={
            <div className="flex items-center gap-2.5">
              <span className="w-9 h-9 rounded-xl bg-accent text-ink flex items-center justify-center">
                <Icon name="court" className="w-5 h-5" />
              </span>
              <div>
                <div className="font-display font-bold text-[16px] leading-tight">
                  {placementLabel
                    ? `${placementLabel} · Court ${match.courtNumber}`
                    : `Court ${match.courtNumber}`}{" "}
                  · Score
                </div>
                <div className="text-[12px] text-ink-mute font-normal">
                  {shared
                    ? `Tap one side — the other fills to ${pointsToWin}`
                    : timeBased
                      ? "Time's up — enter each side's points, most wins"
                      : "Tap each side's score"}
                </div>
              </div>
            </div>
          }
        >
          {needsPreviousScore && !previousScore ? (
            <PreviousScoreForm
              match={match}
              onConfirm={(score) => {
                setPreviousScore(score);
                loadScores(score.scoreA, score.scoreB);
              }}
            />
          ) : (
            <>
              {previousScore && (
                <p className="text-sm text-ink-mute">
                  The previous result is filled in below. Save it unchanged to restore it, or select
                  the corrected scores.
                </p>
              )}
              {match.finalMatchIndex !== undefined && (
                <p className="text-sm text-ink-mute">
                  {sharedFinal && Number.isInteger(tiedScore)
                    ? `Finals require a winner. For a final that ended ${tiedScore + 1}–${tiedScore}, tap ${tiedScore}, then choose who won the deciding point.`
                    : "Finals require a winner, so tied scores are not accepted."}{" "}
                  Final points do not change group standings.
                </p>
              )}
              {error && (
                <p role="alert" className="text-sm text-red-500">
                  {error}
                </p>
              )}
              <NumberGrid
                label={`${nameA1} / ${nameA2}`}
                value={a}
                onChange={handleChangeA}
                max={entryMax}
                highlight={a > b}
              />
              <NumberGrid
                label={`${nameB1} / ${nameB2}`}
                value={b}
                onChange={handleChangeB}
                max={entryMax}
                highlight={b > a}
              />
              {needsDecider && (
                <div role="group" aria-labelledby={deciderLabelId} className="min-w-0 space-y-2">
                  <p id={deciderLabelId} className="text-sm font-semibold">
                    {`${a}–${b}: who won the deciding point?`}
                  </p>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant={decidingWinner === "A" ? "primary" : "outline"}
                      className="flex-1 min-w-0"
                      aria-pressed={decidingWinner === "A"}
                      onClick={() => setDecidingWinner("A")}
                    >
                      <span className="truncate">{`${nameA1} / ${nameA2}`}</span>
                    </Button>
                    <Button
                      type="button"
                      variant={decidingWinner === "B" ? "primary" : "outline"}
                      className="flex-1 min-w-0"
                      aria-pressed={decidingWinner === "B"}
                      onClick={() => setDecidingWinner("B")}
                    >
                      <span className="truncate">{`${nameB1} / ${nameB2}`}</span>
                    </Button>
                  </div>
                  {decidingWinner && (
                    <p className="text-sm text-ink-mute">
                      {`Final score: ${result.scoreA}–${result.scoreB}`}
                    </p>
                  )}
                </div>
              )}
              <div className="flex gap-2">
                <Button
                  variant="ghost"
                  size="lg"
                  className="flex-1"
                  onClick={() => setEditing(false)}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="lg"
                  className="flex-[1.4]"
                  icon="check"
                  onClick={handleSave}
                  disabled={working || (needsDecider && !decidingWinner)}
                >
                  Save
                </Button>
              </div>
            </>
          )}
        </AppDialog>
      )}
      <button
        onClick={startEditing}
        className={`text-left w-full rounded-xl p-3 ring-1 transition-all hover:shadow-card hover:-translate-y-px
          ${
            live
              ? "bg-accent-soft ring-accent-dark/30"
              : final
                ? "bg-white ring-zinc-200"
                : "bg-zinc-50 ring-zinc-200"
          }`}
      >
        <div className="flex items-center justify-between mb-2">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-400">
            {placementLabel
              ? `${placementLabel} · Court ${match.courtNumber}`
              : `Court ${match.courtNumber}`}
          </span>
          {live && (
            <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-ink">
              <span
                className="relative inline-block w-1.5 h-1.5 rounded-full bg-ink live-ping"
                style={{ color: "oklch(0.19 0.012 264)" }}
              />
              Live
            </span>
          )}
          {final && (
            <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
              <Icon name="check" className="w-3 h-3" stroke={3} />
              Final
            </span>
          )}
          {!live && !final && (
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-300">
              Scheduled
            </span>
          )}
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-ink">
            <span className="text-[13.5px] truncate font-semibold min-w-0 flex-1">
              {nameA1} <span className="text-zinc-300 font-normal">/</span> {nameA2}
            </span>
            <span
              className={`font-mono tnum text-[15px] shrink-0 font-bold
              ${
                match.scoreA === undefined
                  ? "text-zinc-300 font-normal"
                  : match.scoreA > (match.scoreB ?? 0)
                    ? ""
                    : "text-ink-mute"
              }`}
            >
              {match.scoreA ?? "–"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-ink">
            <span className="text-[13.5px] truncate font-semibold min-w-0 flex-1">
              {nameB1} <span className="text-zinc-300 font-normal">/</span> {nameB2}
            </span>
            <span
              className={`font-mono tnum text-[15px] shrink-0 font-bold
              ${
                match.scoreB === undefined
                  ? "text-zinc-300 font-normal"
                  : match.scoreB > (match.scoreA ?? 0)
                    ? ""
                    : "text-ink-mute"
              }`}
            >
              {match.scoreB ?? "–"}
            </span>
          </div>
        </div>
      </button>
    </>
  );
}

function NumberGrid({
  label,
  value,
  onChange,
  max,
  highlight,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  max: number;
  highlight: boolean;
}) {
  return (
    <div
      className={`rounded-2xl p-3 ring-1 min-w-0 ${highlight ? "bg-accent-soft ring-accent-dark/30" : "bg-zinc-50 ring-zinc-200"}`}
    >
      <div className="text-[13px] font-bold text-ink-mute mb-2 truncate">{label}</div>
      <div className="flex flex-wrap gap-1.5 max-[450px]:grid max-[450px]:grid-rows-2 max-[450px]:grid-flow-col max-[450px]:auto-cols-[36px] max-[450px]:overflow-x-auto max-[450px]:scrollbar-none max-[450px]:w-full max-[450px]:min-w-0 max-[450px]:-mx-3 max-[450px]:px-3 max-[450px]:pb-0.5">
        {Array.from({ length: max + 1 }, (_, n) => (
          <button
            key={n}
            onClick={() => onChange(n)}
            className={`w-9 h-9 rounded-lg text-[14px] font-bold tnum flex items-center justify-center transition-all active:scale-95 shrink-0
              ${value === n ? "bg-accent text-ink" : "bg-white text-ink-mute ring-1 ring-zinc-200 hover:bg-zinc-100"}`}
          >
            {n}
          </button>
        ))}
      </div>
    </div>
  );
}
