import { createFileRoute, Link, useNavigate, useParams } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "#/../convex/_generated/api";
import type { Id } from "#/../convex/_generated/dataModel";
import { Avatar } from "#/components/ui/avatar";
import { PageSkeleton, RankBadge, Stat } from "#/features/rankings/parts";

type Year = number | "all";
type Stats = NonNullable<FunctionReturnType<typeof api.seriesStats.get>>["stats"];

export const Route = createFileRoute("/$slug/series/$seriesId")({
  // ?year=2026 or ?year=all; absent = the server's default (current year).
  validateSearch: (search: Record<string, unknown>): { year?: Year } => {
    const raw = search.year;
    if (raw === "all") return { year: "all" };
    const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
    return { year: Number.isInteger(n) && n >= 1000 && n <= 9999 ? n : undefined };
  },
  component: SeasonReviewPage,
});

function SeasonReviewPage() {
  const { slug, seriesId } = useParams({ from: "/$slug/series/$seriesId" });
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/$slug/series/$seriesId" });
  const org = useQuery(api.organizations.getBySlug, { slug });
  const data = useQuery(api.seriesStats.get, {
    seriesId: seriesId as Id<"series">,
    year: search.year,
  });

  if (org === undefined || data === undefined) return <PageSkeleton />;
  if (org === null || data === null)
    return (
      <div className="flex items-center justify-center h-full">
        <p className="text-ink-mute">Series not found.</p>
      </div>
    );

  const { stats, years, year } = data;
  const yearLabel = year === "all" ? "All time" : String(year);

  return (
    <div className="w-full px-10 py-8">
      <div className="flex items-end justify-between gap-4 mb-7">
        <div>
          <div className="text-ink-mute text-[13px] font-semibold mb-2 capitalize">{org.name}</div>
          <h1 className="font-display text-[34px] font-bold leading-tight tracking-tight">
            {data.seriesName} <span className="text-ink-mute font-semibold">· Season review</span>
          </h1>
        </div>
        <div className="flex items-center gap-2">
          {years.length > 0 && (
            <select
              value={String(year)}
              onChange={(e) =>
                navigate({
                  search: { year: e.target.value === "all" ? "all" : Number(e.target.value) },
                  replace: true,
                })
              }
              aria-label="Season"
              className="h-9 px-3 rounded-xl text-sm font-semibold bg-white ring-1 ring-zinc-200 focus:outline-none focus:ring-2 focus:ring-accent-dark/40"
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
              <option value="all">All time</option>
            </select>
          )}
          <Link
            to="/$slug/rankings"
            params={{ slug }}
            search={{ series: seriesId }}
            className="h-9 px-4 inline-flex items-center rounded-xl text-sm font-semibold bg-white ring-1 ring-zinc-200 hover:bg-zinc-50 transition-colors"
          >
            Rankings
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-4 mb-7">
        <Stat label="Events" value={stats.summary.events} icon="cal" />
        <Stat label="Players" value={stats.summary.players} icon="users" />
        <Stat label="Matches" value={stats.summary.matches} icon="court" />
      </div>

      {stats.summary.events === 0 ? (
        <Card title="Nothing yet">
          <div className="px-5 py-12 text-center text-ink-mute text-sm">
            No completed tournaments in {year === "all" ? "this series" : yearLabel} yet.
          </div>
        </Card>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <Card title="🏆 Hall of Fame">
              <Board
                rows={stats.hallOfFame}
                empty="No podium finishes recorded."
                value={(r) => (
                  <>
                    <Big>{r.titles}</Big> {r.titles === 1 ? "title" : "titles"}
                    <Small> · {r.podiums} podiums</Small>
                  </>
                )}
              />
            </Card>
            <Card title="📖 Record Book">
              <Records records={stats.records} />
            </Card>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Card title="🗓️ Most Attended">
              <Board
                rows={stats.mostAttended}
                empty="No attendance yet."
                value={(r) => (
                  <>
                    <Big>{r.events}</Big> events
                  </>
                )}
              />
            </Card>
            <Card title="💪 Most Wins">
              <Board
                rows={stats.mostWins}
                empty="No wins yet."
                value={(r) => (
                  <>
                    <Big>{r.wins}</Big>
                    <Small> / {r.matches}</Small>
                  </>
                )}
              />
            </Card>
            <Card title="🎯 Win Rate" subtitle="min 10 matches">
              <Board
                rows={stats.winRate}
                empty="Nobody has played 10 matches yet."
                value={(r) => (
                  <>
                    <Big>{Math.round(r.winRate * 100)}%</Big>
                    <Small>
                      {" "}
                      {r.wins} / {r.matches}
                    </Small>
                  </>
                )}
              />
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}

function Card({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-white rounded-2xl ring-1 ring-zinc-200/80 shadow-card overflow-hidden">
      <div className="px-5 py-3.5 border-b border-zinc-100 font-semibold text-[17px]">
        {title}
        {subtitle && <span className="text-ink-mute font-normal text-sm"> · {subtitle}</span>}
      </div>
      {children}
    </div>
  );
}

const Big = ({ children }: { children: React.ReactNode }) => (
  <span className="tnum text-lg font-bold text-ink">{children}</span>
);
const Small = ({ children }: { children: React.ReactNode }) => (
  <span className="tnum text-[12px] text-ink-mute">{children}</span>
);

function Board<T extends { name: string; rank: number }>({
  rows,
  value,
  empty,
}: {
  rows: T[];
  value: (row: T) => React.ReactNode;
  empty: string;
}) {
  if (rows.length === 0)
    return <div className="px-5 py-10 text-center text-ink-mute text-sm">{empty}</div>;
  return (
    <div>
      {rows.map((row, i) => (
        <div
          key={`${row.rank}-${row.name}-${i}`}
          className="grid grid-cols-[44px_auto_1fr_auto] gap-3 px-5 py-2.5 items-center border-b border-zinc-100 last:border-0"
        >
          <div className="text-center">
            <RankBadge rank={row.rank} />
          </div>
          <Avatar name={row.name} size={32} />
          <div className="font-semibold text-[15px] truncate">{row.name}</div>
          <div className="text-right text-sm text-ink-mute whitespace-nowrap">{value(row)}</div>
        </div>
      ))}
    </div>
  );
}

const RECORD_UNITS: Record<Stats["records"][number]["id"], string> = {
  biggestWin: "pt margin",
  highestScore: "pts",
  mostWinsInEvent: "wins",
  longestStreak: "wins in a row",
};

function Records({ records }: { records: Stats["records"] }) {
  if (records.length === 0)
    return <div className="px-5 py-10 text-center text-ink-mute text-sm">No records yet.</div>;
  return (
    <div>
      {records.map((record) => (
        <div
          key={record.id}
          className="px-5 py-3.5 border-b border-zinc-100 last:border-0 flex items-start gap-4"
        >
          <div className="w-24 shrink-0">
            <div className="font-display font-bold text-[30px] leading-none tnum">
              {record.value}
            </div>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-mute mt-1">
              {RECORD_UNITS[record.id]}
            </div>
          </div>
          <div className="min-w-0">
            <div className="text-[12px] font-bold uppercase tracking-wider text-zinc-400 mb-1">
              {record.title}
            </div>
            {record.holders.map((holder, i) => (
              <div key={i} className="text-[15px]">
                <span className="font-semibold">{holder.names.join(" & ")}</span>
                <span className="text-ink-mute text-sm"> · {holder.detail}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
