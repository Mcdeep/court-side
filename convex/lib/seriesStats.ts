// Pure historical stats for a series: everything is derived from normalised
// per-tournament input keyed by a cross-week player key (see
// convex/seriesStats.ts for how keys are built). No database access here.

export type SeriesMatch = {
  roundNumber: number;
  court: number;
  // Double Americano finals are "final"; everything else is "group".
  stage: "group" | "final";
  // Player keys on each side.
  teamA: string[];
  teamB: string[];
  scoreA: number;
  scoreB: number;
};

export type SeriesTournament = {
  name: string;
  startsAt: number;
  // Player keys of everyone entered.
  attendees: string[];
  // Scored matches only.
  matches: SeriesMatch[];
  // Overall finishing positions; null when there is no reliable overall
  // result (e.g. Double Americano finals incomplete).
  placements: { playerKeys: string[]; rank: number }[] | null;
  // Most points one side can score in a match (the shared pool or first-to
  // target); unset when there is no fixed maximum (time-based scoring).
  maxPointsPerMatch?: number;
};

// Competition ranking: tied rows share a rank (1, 2, 2, 4).
export type PlayerRow = { name: string; rank: number };

export type RecordId =
  | "biggestWin"
  | "highestScore"
  | "highestGroupScore"
  | "mostWinsInEvent"
  | "longestStreak";

export type SeriesRecord = {
  id: RecordId;
  title: string;
  value: number;
  holders: { names: string[]; detail: string }[];
};

export type SeriesStats = {
  summary: { events: number; players: number; matches: number };
  hallOfFame: (PlayerRow & { titles: number; podiums: number })[];
  mostAttended: (PlayerRow & { events: number })[];
  mostWins: (PlayerRow & { wins: number; matches: number })[];
  // winRate is 0..1.
  winRate: (PlayerRow & { winRate: number; wins: number; matches: number })[];
  records: SeriesRecord[];
};

export const LEADERBOARD_SIZE = 10;
export const MIN_WIN_RATE_MATCHES = 10;

type Career = {
  key: string;
  events: number;
  titles: number;
  podiums: number;
  wins: number;
  matches: number;
};

export function computeSeriesStats(
  names: Map<string, string>,
  tournaments: SeriesTournament[],
): SeriesStats {
  const nameOf = (key: string) => names.get(key) ?? "Unknown";
  const ordered = [...tournaments].sort((a, b) => a.startsAt - b.startsAt);

  const careers = new Map<string, Career>();
  const career = (key: string) => {
    let entry = careers.get(key);
    if (!entry) {
      entry = { key, events: 0, titles: 0, podiums: 0, wins: 0, matches: 0 };
      careers.set(key, entry);
    }
    return entry;
  };

  let matchCount = 0;
  for (const tournament of ordered) {
    for (const key of new Set(tournament.attendees)) career(key).events++;
    for (const placement of tournament.placements ?? []) {
      for (const key of placement.playerKeys) {
        if (placement.rank === 1) career(key).titles++;
        if (placement.rank <= 3) career(key).podiums++;
      }
    }
    for (const match of tournament.matches) {
      matchCount++;
      for (const [side, mine, theirs] of sides(match)) {
        for (const key of side) {
          const entry = career(key);
          entry.matches++;
          if (mine > theirs) entry.wins++;
        }
      }
    }
  }

  const all = [...careers.values()];
  const row = (c: Career, rank: number) => ({ name: nameOf(c.key), rank });

  return {
    summary: {
      events: ordered.length,
      players: new Set(ordered.flatMap((x) => x.attendees)).size,
      matches: matchCount,
    },
    hallOfFame: leaderboard(
      all.filter((c) => c.podiums > 0),
      (c) => [c.titles, c.podiums],
      nameOf,
    ).map(([c, rank]) => ({ ...row(c, rank), titles: c.titles, podiums: c.podiums })),
    mostAttended: leaderboard(
      all.filter((c) => c.events > 0),
      (c) => [c.events],
      nameOf,
    ).map(([c, rank]) => ({ ...row(c, rank), events: c.events })),
    mostWins: leaderboard(
      all.filter((c) => c.wins > 0),
      (c) => [c.wins],
      nameOf,
    ).map(([c, rank]) => ({ ...row(c, rank), wins: c.wins, matches: c.matches })),
    winRate: leaderboard(
      all.filter((c) => c.matches >= MIN_WIN_RATE_MATCHES),
      (c) => [c.wins / c.matches],
      nameOf,
    ).map(([c, rank]) => ({
      ...row(c, rank),
      winRate: c.wins / c.matches,
      wins: c.wins,
      matches: c.matches,
    })),
    records: [
      biggestWin(ordered, nameOf),
      perEventRecord(
        ordered,
        nameOf,
        "highestScore",
        "Highest score in a tournament",
        (s) => s.scored,
      ),
      highestGroupScore(ordered, nameOf),
      perEventRecord(
        ordered,
        nameOf,
        "mostWinsInEvent",
        "Most wins in a tournament",
        (s) => s.wins,
      ),
      longestStreak(ordered, nameOf),
    ].filter((r): r is SeriesRecord => r !== null),
  };
}

function sides(match: SeriesMatch) {
  return [
    [match.teamA, match.scoreA, match.scoreB],
    [match.teamB, match.scoreB, match.scoreA],
  ] as const;
}

// Sort by the value tuple (descending, then name), assign competition ranks
// and keep every row ranked within LEADERBOARD_SIZE so ties at the cutoff
// stay in.
function leaderboard<T extends { key: string }>(
  items: T[],
  value: (item: T) => number[],
  nameOf: (key: string) => string,
): [T, number][] {
  const compare = (a: number[], b: number[]) => {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return b[i] - a[i];
    return 0;
  };
  const sorted = [...items].sort(
    (a, b) => compare(value(a), value(b)) || nameOf(a.key).localeCompare(nameOf(b.key)),
  );
  const ranked: [T, number][] = [];
  sorted.forEach((item, i) => {
    const prev = ranked[i - 1];
    const rank = prev && compare(value(prev[0]), value(item)) === 0 ? prev[1] : i + 1;
    ranked.push([item, rank]);
  });
  return ranked.filter(([, rank]) => rank <= LEADERBOARD_SIZE);
}

function holdersOf<T>(
  candidates: { value: number; item: T }[],
  toHolder: (item: T) => { names: string[]; detail: string },
) {
  if (candidates.length === 0) return null;
  const best = Math.max(...candidates.map((c) => c.value));
  if (best <= 0) return null;
  return {
    value: best,
    holders: candidates.filter((c) => c.value === best).map((c) => toHolder(c.item)),
  };
}

function biggestWin(
  ordered: SeriesTournament[],
  nameOf: (key: string) => string,
): SeriesRecord | null {
  const candidates = ordered.flatMap((tournament) =>
    tournament.matches.map((match) => ({
      value: Math.abs(match.scoreA - match.scoreB),
      item: { tournament, match },
    })),
  );
  const result = holdersOf(candidates, ({ tournament, match }) => {
    const aWon = match.scoreA > match.scoreB;
    const winners = aWon ? match.teamA : match.teamB;
    const [hi, lo] = aWon ? [match.scoreA, match.scoreB] : [match.scoreB, match.scoreA];
    return { names: winners.map(nameOf), detail: `${hi}–${lo} · ${tournament.name}` };
  });
  return result && { id: "biggestWin", title: "Biggest win", ...result };
}

type EventTotals = { scored: number; wins: number; matches: number };

function perEventRecord(
  ordered: SeriesTournament[],
  nameOf: (key: string) => string,
  id: RecordId,
  title: string,
  pick: (s: EventTotals) => number,
  opts: {
    includeMatch?: (match: SeriesMatch) => boolean;
    detail?: (tournament: SeriesTournament, s: EventTotals) => string;
  } = {},
): SeriesRecord | null {
  const includeMatch = opts.includeMatch ?? (() => true);
  const detail = opts.detail ?? ((tournament) => tournament.name);
  const candidates = ordered.flatMap((tournament) => {
    const totals = new Map<string, EventTotals>();
    for (const match of tournament.matches.filter(includeMatch))
      for (const [side, mine, theirs] of sides(match))
        for (const key of side) {
          const entry = totals.get(key) ?? { scored: 0, wins: 0, matches: 0 };
          entry.scored += mine;
          entry.wins += Number(mine > theirs);
          entry.matches++;
          totals.set(key, entry);
        }
    return [...totals]
      .sort(([a], [b]) => nameOf(a).localeCompare(nameOf(b)))
      .map(([key, s]) => ({ value: pick(s), item: { key, tournament, s } }));
  });
  const result = holdersOf(candidates, ({ key, tournament, s }) => ({
    names: [nameOf(key)],
    detail: detail(tournament, s),
  }));
  return result && { id, title, ...result };
}

// Points from group matches only, in tournaments that have a finals stage
// (otherwise it would just repeat highestScore). Shows the player's maximum
// possible that night when the scoring has a fixed per-match cap.
function highestGroupScore(
  ordered: SeriesTournament[],
  nameOf: (key: string) => string,
): SeriesRecord | null {
  const withFinals = ordered.filter((t) => t.matches.some((m) => m.stage === "final"));
  return perEventRecord(
    withFinals,
    nameOf,
    "highestGroupScore",
    "Highest group-stage score",
    (s) => s.scored,
    {
      includeMatch: (m) => m.stage === "group",
      detail: (tournament, s) =>
        tournament.maxPointsPerMatch
          ? `of ${tournament.maxPointsPerMatch * s.matches} · ${tournament.name}`
          : tournament.name,
    },
  );
}

// Consecutive match wins per player across the series, in tournament start
// order then round then court. A loss or a draw ends a streak.
function longestStreak(
  ordered: SeriesTournament[],
  nameOf: (key: string) => string,
): SeriesRecord | null {
  type Run = { length: number; from: SeriesTournament; to: SeriesTournament };
  const current = new Map<string, Run>();
  const best = new Map<string, Run>();
  for (const tournament of ordered) {
    const matches = [...tournament.matches].sort(
      (a, b) => a.roundNumber - b.roundNumber || a.court - b.court,
    );
    for (const match of matches)
      for (const [side, mine, theirs] of sides(match))
        for (const key of side) {
          if (mine <= theirs) {
            current.delete(key);
            continue;
          }
          const run = current.get(key);
          const next = run
            ? { ...run, length: run.length + 1, to: tournament }
            : { length: 1, from: tournament, to: tournament };
          current.set(key, next);
          if (next.length > (best.get(key)?.length ?? 0)) best.set(key, next);
        }
  }
  const candidates = [...best]
    .sort(([a], [b]) => nameOf(a).localeCompare(nameOf(b)))
    .map(([key, run]) => ({ value: run.length, item: { key, run } }));
  const result = holdersOf(candidates, ({ key, run }) => ({
    names: [nameOf(key)],
    detail: run.from === run.to ? run.from.name : `${run.from.name} → ${run.to.name}`,
  }));
  return result && { id: "longestStreak", title: "Longest win streak", ...result };
}
