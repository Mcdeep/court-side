import { createFileRoute, Link, useNavigate, useParams } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { api } from "#/../convex/_generated/api";
import type { Id } from "#/../convex/_generated/dataModel";
import { PageSkeleton } from "#/features/rankings/parts";
import { SeasonReview, type SeasonYear } from "#/features/series/season-review";

export const Route = createFileRoute("/$slug/series/$seriesId")({
  // ?year=2026 or ?year=all; absent = the server's default (current year).
  validateSearch: (search: Record<string, unknown>): { year?: SeasonYear } => {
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

  return (
    <SeasonReview
      orgName={org.name}
      data={data}
      onYearChange={(year) => navigate({ search: { year }, replace: true })}
      actions={
        <Link
          to="/$slug/rankings"
          params={{ slug }}
          search={{ series: seriesId }}
          className="h-9 px-4 inline-flex items-center rounded-xl text-sm font-semibold bg-white ring-1 ring-zinc-200 hover:bg-zinc-50 transition-colors"
        >
          Rankings
        </Link>
      }
    />
  );
}
