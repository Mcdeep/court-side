import { createFileRoute, Link, useNavigate, useParams } from "@tanstack/react-router";
import { useQuery, useMutation } from "convex/react";
import { api } from "#/../convex/_generated/api";
import { useState } from "react";
import { Avatar } from "#/components/ui/avatar";
import { PageSkeleton, RankBadge, Stat } from "#/features/rankings/parts";
import { errorMessage } from "#/lib/utils";
import type { Id } from "#/../convex/_generated/dataModel";

export const Route = createFileRoute("/$slug/rankings")({
  // ?series=<id> keeps the chosen series in the URL so a series ranking
  // link can be shared.
  validateSearch: (search: Record<string, unknown>): { series?: string } => ({
    series: typeof search.series === "string" ? search.series : undefined,
  }),
  component: RankingsPage,
});

function RankingsPage() {
  const { slug } = useParams({ from: "/$slug/rankings" });
  const [editingTiers, setEditingTiers] = useState(false);
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/$slug/rankings" });

  const org = useQuery(api.organizations.getBySlug, { slug });
  const seriesList = useQuery(api.series.list, org ? { organizationId: org._id } : "skip");
  // An unknown or deleted series id in the URL falls back to All.
  const series = seriesList?.find((s) => s._id === search.series);
  const rankings = useQuery(
    api.ratings.getRankings,
    // Wait for the series list when the URL names one, so All doesn't flash first.
    org && !(search.series && seriesList === undefined)
      ? { organizationId: org._id, seriesId: series?._id }
      : "skip",
  );
  const tiers = useQuery(api.ratings.getTiers, org ? { organizationId: org._id } : "skip");

  if (org === undefined || rankings === undefined || tiers === undefined) return <PageSkeleton />;
  if (org === null)
    return (
      <div className="flex items-center justify-center h-full">
        <p className="text-ink-mute">Organisation not found.</p>
      </div>
    );

  return (
    <div className="w-full px-10 py-8">
      {/* Header */}
      <div className="flex items-end justify-between gap-4 mb-7">
        <div>
          <div className="text-ink-mute text-[13px] font-semibold mb-2 capitalize">{org.name}</div>
          <h1 className="font-display text-[34px] font-bold leading-tight tracking-tight">
            Rankings
          </h1>
        </div>
        <div className="flex items-center gap-2">
          {seriesList && seriesList.length > 0 && (
            <select
              value={series?._id ?? ""}
              onChange={(e) =>
                navigate({ search: { series: e.target.value || undefined }, replace: true })
              }
              aria-label="Series"
              className="h-9 px-3 rounded-xl text-sm font-semibold bg-white ring-1 ring-zinc-200 focus:outline-none focus:ring-2 focus:ring-accent-dark/40"
            >
              <option value="">All tournaments</option>
              {seriesList.map((s) => (
                <option key={s._id} value={s._id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
          {series && (
            <Link
              to="/$slug/series/$seriesId"
              params={{ slug, seriesId: series._id }}
              className="h-9 px-4 inline-flex items-center rounded-xl text-sm font-semibold bg-white ring-1 ring-zinc-200 hover:bg-zinc-50 transition-colors"
            >
              Season review
            </Link>
          )}
          <button
            onClick={() => setEditingTiers(!editingTiers)}
            className="h-9 px-4 rounded-xl text-sm font-semibold bg-white ring-1 ring-zinc-200 hover:bg-zinc-50 transition-colors"
          >
            {editingTiers ? "Close" : "Point Tiers"}
          </button>
        </div>
      </div>

      {/* Stat strip */}
      <div className="grid grid-cols-3 gap-4 mb-7">
        <Stat label="Ranked Players" value={rankings.length} icon="users" />
        <Stat label="1st Place Pts" value={tiers[0] ?? 0} icon="trophy" />
        <Stat label="Tiers" value={tiers.length} icon="medal" />
      </div>

      {/* Tier editor */}
      {editingTiers && (
        <TierEditor
          organizationId={org._id}
          currentTiers={tiers}
          onClose={() => setEditingTiers(false)}
        />
      )}

      {/* Rankings table */}
      <div className="bg-white rounded-2xl ring-1 ring-zinc-200/80 shadow-card overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-100">
          <div className="font-semibold text-[15px]">
            {series ? `${series.name} Rankings` : "All-time Rankings"}{" "}
            <span className="text-ink-mute font-normal">· {rankings.length}</span>
          </div>
        </div>

        {rankings.length === 0 ? (
          <div className="px-5 py-12 text-center text-ink-mute text-sm">
            {series
              ? "No completed tournaments in this series yet."
              : "No rankings yet. Complete a tournament to see player ratings."}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-[60px_auto_1fr_100px_100px] gap-4 px-5 py-2.5 text-[11px] font-bold uppercase tracking-wider text-zinc-400 border-b border-zinc-100">
              <div className="text-center">Rank</div>
              <div className="w-8" />
              <div>Player</div>
              <div className="text-right">Points</div>
              <div className="text-right">Played</div>
            </div>
            {rankings.map((r, i) => (
              <div
                key={r._id}
                className="grid grid-cols-[60px_auto_1fr_100px_100px] gap-4 px-5 py-3 items-center border-b border-zinc-100 last:border-0 hover:bg-zinc-50/60 transition-colors"
              >
                <div className="text-center">
                  <RankBadge rank={i + 1} />
                </div>
                <Avatar name={r.name} size={32} />
                <div className="min-w-0">
                  <div className="font-semibold text-sm truncate">{r.name}</div>
                  <div className="text-[12px] text-ink-mute truncate">{r.email}</div>
                </div>
                <div className="text-right">
                  <span className="tnum text-sm font-bold">{r.totalPoints}</span>
                </div>
                <div className="text-right">
                  <span className="tnum text-sm text-ink-mute">{r.tournamentsPlayed}</span>
                </div>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

function TierEditor({
  organizationId,
  currentTiers,
  onClose,
}: {
  organizationId: Id<"organizations">;
  currentTiers: number[];
  onClose: () => void;
}) {
  const [tiers, setTiers] = useState(currentTiers.join(", "));
  const [error, setError] = useState("");
  const setTiersMut = useMutation(api.ratings.setTiers);

  const handleSave = async () => {
    const parsed = tiers
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => !isNaN(n));
    if (parsed.length === 0) {
      setError("Enter at least one number");
      return;
    }
    if (parsed.some((n) => n < 0)) {
      setError("Values must be non-negative");
      return;
    }
    try {
      await setTiersMut({ organizationId, tiers: parsed });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="bg-white rounded-2xl ring-1 ring-zinc-200/80 shadow-card p-5 mb-7">
      <div className="font-semibold text-[15px] mb-3">Point Tiers</div>
      <p className="text-sm text-ink-mute mb-3">
        Comma-separated points by placement. 1st place first, then 2nd, etc.
      </p>
      <div className="flex gap-3 items-start">
        <input
          value={tiers}
          onChange={(e) => {
            setTiers(e.target.value);
            setError("");
          }}
          placeholder="10, 8, 6, 4, 3, 2"
          className="flex-1 h-9 px-3 rounded-xl bg-white ring-1 ring-zinc-200 text-sm placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-accent-dark/40"
        />
        <button
          onClick={handleSave}
          className="h-9 px-4 rounded-xl text-sm font-semibold bg-ink text-paper hover:bg-ink/90 transition-colors"
        >
          Save
        </button>
      </div>
      {error && <p className="text-red-500 text-sm mt-2">{error}</p>}
      <div className="mt-3 flex gap-2 flex-wrap">
        {currentTiers.map((t, i) => (
          <span key={i} className="px-2.5 py-1 rounded-lg bg-zinc-100 text-xs font-semibold tnum">
            {ordinal(i + 1)}: {t}pts
          </span>
        ))}
      </div>
    </div>
  );
}

function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
