import { query } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { isDoubleAmericano } from "./lib/doubleAmericano";
import { loadScoredMatches } from "./lib/scoredMatches";
import { computeSeriesStats, type SeriesTournament } from "./lib/seriesStats";
import { getTournamentStandings, hasRatingAwards } from "./lib/tournamentStandings";

// Season review for a series: historical stats over its completed
// tournaments, for one calendar year (UTC, by startsAt) or all time.
// Public like ratings.getRankings; returns names and numbers only.

const rankedRow = { name: v.string(), rank: v.number() };
const statsValidator = v.object({
  summary: v.object({ events: v.number(), players: v.number(), matches: v.number() }),
  hallOfFame: v.array(v.object({ ...rankedRow, titles: v.number(), podiums: v.number() })),
  mostAttended: v.array(v.object({ ...rankedRow, events: v.number() })),
  mostWins: v.array(v.object({ ...rankedRow, wins: v.number(), matches: v.number() })),
  winRate: v.array(
    v.object({ ...rankedRow, winRate: v.number(), wins: v.number(), matches: v.number() }),
  ),
  records: v.array(
    v.object({
      id: v.union(
        v.literal("biggestWin"),
        v.literal("highestScore"),
        v.literal("highestGroupScore"),
        v.literal("mostWinsInEvent"),
        v.literal("longestStreak"),
      ),
      title: v.string(),
      value: v.number(),
      holders: v.array(v.object({ names: v.array(v.string()), detail: v.string() })),
    }),
  ),
});

const utcYear = (ms: number) => new Date(ms).getUTCFullYear();

export const get = query({
  args: {
    seriesId: v.id("series"),
    year: v.optional(v.union(v.number(), v.literal("all"))),
  },
  returns: v.union(
    v.null(),
    v.object({
      seriesName: v.string(),
      years: v.array(v.number()),
      year: v.union(v.number(), v.literal("all")),
      stats: statsValidator,
    }),
  ),
  handler: async (ctx, args) => {
    const series = await ctx.db.get(args.seriesId);
    if (!series) return null;

    // Completed tournaments, plus archived ones that were played to the end
    // (ratings awarded) — archiving only hides a finished event. Every
    // tournament in the series is scanned: a cap here would silently drop
    // later events, so an oversized series fails on Convex's read limit
    // instead of publishing partial totals.
    const tournaments: Doc<"tournaments">[] = [];
    for await (const t of ctx.db
      .query("tournaments")
      .withIndex("by_organization_and_seriesId", (q) =>
        q.eq("organizationId", series.organizationId).eq("seriesId", series._id),
      ))
      if (t.state === "completed" || (t.state === "archived" && (await hasRatingAwards(ctx, t))))
        tournaments.push(t);

    const years = [...new Set(tournaments.map((t) => utcYear(t.startsAt)))].sort((a, b) => b - a);
    const currentYear = new Date().getUTCFullYear();
    const year =
      args.year ?? (years.length === 0 || years.includes(currentYear) ? currentYear : years[0]);
    const inScope = tournaments.filter((t) => year === "all" || utcYear(t.startsAt) === year);

    const identity = await playerIdentity(ctx, series.organizationId);
    const normalised: SeriesTournament[] = [];
    for (const tournament of inScope) normalised.push(await normalise(ctx, tournament, identity));

    return {
      seriesName: series.name,
      years,
      year,
      stats: computeSeriesStats(identity.names, normalised),
    };
  },
});

// Maps participants to a key that is stable across weeks: the roster member
// (as its currently linked user, if any), else the participant's account,
// else the walk-in name trimmed and lower-cased. A walk-in whose name matches exactly
// one roster member (trimmed, case ignored) counts as that member, which
// covers weeks played before they were added to the roster.
async function playerIdentity(ctx: QueryCtx, organizationId: Id<"organizations">) {
  const memberByName = new Map<string, Doc<"members"> | null>();
  for await (const m of ctx.db
    .query("members")
    .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))) {
    const name = m.name.trim().toLowerCase();
    memberByName.set(name, memberByName.has(name) ? null : m);
  }

  const names = new Map<string, string>();
  const users = new Map<Id<"users">, Doc<"users"> | null>();
  const members = new Map<Id<"members">, Doc<"members"> | null>();
  const getUser = async (id: Id<"users">) => {
    if (!users.has(id)) users.set(id, await ctx.db.get(id));
    return users.get(id) ?? null;
  };
  const getMember = async (id: Id<"members">) => {
    if (!members.has(id)) members.set(id, await ctx.db.get(id));
    return members.get(id) ?? null;
  };

  async function keyOf(p: Doc<"participants">): Promise<string | null> {
    const walkInMember = p.walkInName
      ? memberByName.get(p.walkInName.trim().toLowerCase())
      : undefined;
    const member = p.memberId ? await getMember(p.memberId) : (walkInMember ?? null);
    // The roster member is the source of truth: members.link/unlink only
    // change the member row, so a participant's stored userId can be stale.
    const userId = member ? member.userId : p.userId;
    let key: string;
    let name: string | undefined;
    if (userId) {
      key = `u:${userId}`;
      name = (await getUser(userId))?.name ?? member?.name;
    } else if (member) {
      key = `m:${member._id}`;
      name = member.name;
    } else {
      const walkIn = p.walkInName?.trim();
      if (!walkIn) return null;
      key = `w:${walkIn.toLowerCase()}`;
      name = walkIn;
    }
    if (!names.has(key) || names.get(key) === "Unknown") names.set(key, name ?? "Unknown");
    return key;
  }

  return { names, keyOf };
}

async function normalise(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  identity: Awaited<ReturnType<typeof playerIdentity>>,
): Promise<SeriesTournament> {
  const participants = await ctx.db
    .query("participants")
    .withIndex("by_tournament", (q) => q.eq("tournamentId", tournament._id))
    .take(200);
  const keys = new Map<string, string>();
  for (const p of participants) {
    const key = await identity.keyOf(p);
    if (key) keys.set(p._id, key);
  }
  const toKeys = (ids: readonly string[]) =>
    ids.map((id) => keys.get(id)).filter((k): k is string => k !== undefined);

  const matches = (await loadScoredMatches(ctx, tournament)).map((m) => ({
    roundNumber: m.roundNumber,
    court: m.court,
    stage: m.stage,
    teamA: toKeys(m.pairA),
    teamB: toKeys(m.pairB),
    scoreA: m.scoreA,
    scoreB: m.scoreB,
  }));

  const standings = await getTournamentStandings(ctx, tournament);
  const finalsDecided = standings.some((row) => "finalPlacement" in row);
  const placements =
    isDoubleAmericano(tournament) && !finalsDecided
      ? null
      : standings.map((row) => ({ playerKeys: toKeys(row.participantIds), rank: row.rank }));

  return {
    name: tournament.name,
    startsAt: tournament.startsAt,
    // Attended = played at least one scored match (registered no-shows don't count).
    attendees: [...new Set(matches.flatMap((m) => [...m.teamA, ...m.teamB]))],
    matches,
    placements,
    // A side can score at most pointsToWin per match under first-to and
    // shared-total scoring; time-based matches have no fixed cap.
    ...(tournament.pointsToWin && tournament.scoringMode !== "time_based"
      ? { maxPointsPerMatch: tournament.pointsToWin }
      : {}),
  };
}
