import { describe, expect, test } from "vitest";
import { computeSeriesStats, type SeriesMatch, type SeriesTournament } from "./seriesStats";

// Player keys are lowercase letters/words; display name is the key upper-cased.
type Game = [string[], string[], number, number];

function t(
  name: string,
  startsAt: number,
  games: Game[],
  placements: SeriesTournament["placements"] = [],
  attendees?: string[],
): SeriesTournament {
  const matches: SeriesMatch[] = games.map(([teamA, teamB, scoreA, scoreB], i) => ({
    roundNumber: i + 1,
    court: 1,
    stage: "group",
    teamA,
    teamB,
    scoreA,
    scoreB,
  }));
  return {
    name,
    startsAt,
    attendees: attendees ?? [...new Set(games.flatMap(([a, b]) => [...a, ...b]))],
    matches,
    placements,
  };
}

function namesFor(tournaments: SeriesTournament[]) {
  const keys = new Set(tournaments.flatMap((x) => x.attendees));
  return new Map([...keys].map((k) => [k, k.toUpperCase()]));
}

const stats = (tournaments: SeriesTournament[]) =>
  computeSeriesStats(namesFor(tournaments), tournaments);

describe("computeSeriesStats", () => {
  test("summary counts events, distinct players and matches", () => {
    const result = stats([
      t("T1", 1, [
        [["a", "b"], ["c", "d"], 10, 5],
        [["a", "c"], ["b", "d"], 8, 7],
      ]),
      t("T2", 2, [[["a", "d"], ["b", "c"], 3, 9]]),
    ]);
    expect(result.summary).toEqual({ events: 2, players: 4, matches: 3 });
  });

  test("hall of fame credits both players of a winning pair and lists ties", () => {
    const result = stats([
      t(
        "T1",
        1,
        [[["a", "b"], ["c", "d"], 10, 5]],
        [
          { playerKeys: ["a", "b"], rank: 1 },
          { playerKeys: ["c", "d"], rank: 3 },
        ],
      ),
      t(
        "T2",
        2,
        [[["a", "b"], ["c", "d"], 5, 10]],
        [
          { playerKeys: ["c", "d"], rank: 1 },
          { playerKeys: ["a", "b"], rank: 2 },
        ],
      ),
    ]);
    expect(result.hallOfFame).toHaveLength(4);
    for (const row of result.hallOfFame)
      expect(row).toMatchObject({ rank: 1, titles: 1, podiums: 2 });
    expect(result.hallOfFame.map((r) => r.name).sort()).toEqual(["A", "B", "C", "D"]);
  });

  test("tournament with null placements adds no titles", () => {
    const result = stats([t("T1", 1, [[["a", "b"], ["c", "d"], 10, 5]], null)]);
    expect(result.hallOfFame).toEqual([]);
  });

  test("win rate requires 10 matches and counts draws as played", () => {
    const aGames: Game[] = [
      ...Array.from({ length: 6 }, (): Game => [["a", "x"], ["y", "z"], 10, 5]),
      [["a", "x"], ["y", "z"], 7, 7],
      ...Array.from({ length: 3 }, (): Game => [["a", "x"], ["y", "z"], 5, 10]),
    ];
    const bGames: Game[] = Array.from({ length: 9 }, (): Game => [["b", "p"], ["q", "r"], 10, 0]);
    const result = stats([t("T1", 1, [...aGames, ...bGames])]);
    const names = result.winRate.map((r) => r.name);
    expect(names).toContain("A");
    expect(names).not.toContain("B");
    expect(result.winRate.find((r) => r.name === "A")).toMatchObject({
      winRate: 0.6,
      wins: 6,
      matches: 10,
    });
  });

  test("biggest win lists every tied match with winner score first", () => {
    const result = stats([
      t("Week 1", 1, [[["a", "b"], ["c", "d"], 18, 2]]),
      t("Week 2", 2, [[["a", "b"], ["c", "d"], 2, 18]]),
    ]);
    const record = result.records.find((r) => r.id === "biggestWin");
    expect(record?.value).toBe(16);
    expect(record?.holders).toEqual([
      { names: ["A", "B"], detail: "18–2 · Week 1" },
      { names: ["C", "D"], detail: "18–2 · Week 2" },
    ]);
  });

  test("highest score and most wins in one tournament", () => {
    const result = stats([
      t("T1", 1, [
        [["a", "b"], ["c", "d"], 10, 5],
        [["a", "c"], ["b", "d"], 10, 9],
      ]),
      t("T2", 2, [[["b", "d"], ["a", "c"], 30, 0]]),
    ]);
    expect(result.records.find((r) => r.id === "highestScore")).toMatchObject({
      value: 30,
      holders: [
        { names: ["B"], detail: "T2" },
        { names: ["D"], detail: "T2" },
      ],
    });
    expect(result.records.find((r) => r.id === "mostWinsInEvent")).toMatchObject({
      value: 2,
      holders: [{ names: ["A"], detail: "T1" }],
    });
  });

  test("longest streak spans tournaments and is broken by a draw", () => {
    const result = stats([
      t("T1", 1, [
        [["a", "x"], ["y", "z"], 5, 10],
        [["a", "x"], ["y", "z"], 10, 5],
        [["a", "w"], ["y", "z"], 10, 5],
      ]),
      t("T2", 2, [
        [["a", "v"], ["y", "z"], 10, 5],
        [["a", "v"], ["y", "z"], 10, 5],
        [["a", "v"], ["y", "z"], 10, 5],
        [["a", "v"], ["y", "z"], 5, 5],
        [["a", "v"], ["y", "z"], 10, 5],
      ]),
    ]);
    expect(result.records.find((r) => r.id === "longestStreak")).toMatchObject({
      value: 5,
      holders: [{ names: ["A"], detail: "T1 → T2" }],
    });
  });

  test("streak orders tournaments by start time, not input order", () => {
    const result = stats([
      t("Later", 2, [[["a", "x"], ["y", "z"], 0, 10]]),
      t("Earlier", 1, [
        [["a", "x"], ["y", "z"], 10, 0],
        [["a", "x"], ["y", "z"], 10, 0],
      ]),
    ]);
    expect(result.records.find((r) => r.id === "longestStreak")?.holders).toEqual([
      { names: ["A"], detail: "Earlier" },
      { names: ["X"], detail: "Earlier" },
    ]);
  });

  test("leaderboard keeps ties at the cutoff", () => {
    const players = "abcdefghijkl".split("");
    // Player i attends 12 - i events, except j, k, l who all attend 3.
    const counts = players.map((_, i) => (i >= 9 ? 3 : 12 - i));
    const tournaments = Array.from({ length: 12 }, (_, week) =>
      t(
        `W${week}`,
        week,
        [],
        [],
        players.filter((_, i) => week < counts[i]),
      ),
    );
    const result = stats(tournaments);
    expect(result.mostAttended).toHaveLength(12);
    expect(result.mostAttended.slice(-3).map((r) => r.rank)).toEqual([10, 10, 10]);
    expect(result.mostAttended[0]).toEqual({ name: "A", rank: 1, events: 12 });
  });

  test("leaderboard drops rows beyond the cutoff", () => {
    const players = "abcdefghijkl".split("");
    const tournaments = Array.from({ length: 12 }, (_, week) =>
      t(
        `W${week}`,
        week,
        [],
        [],
        players.filter((_, i) => week < 12 - i),
      ),
    );
    expect(stats(tournaments).mostAttended).toHaveLength(10);
  });

  test("record book lists every tied holder", () => {
    const games: Game[] = ["a", "b", "c"].map((x): Game => [
      [`${x}1`, `${x}2`],
      [`${x}3`, `${x}4`],
      10,
      10,
    ]);
    const record = stats([t("T1", 1, games)]).records.find((r) => r.id === "highestScore");
    expect(record?.value).toBe(10);
    expect(record?.holders).toHaveLength(12);
  });

  test("group-stage score excludes finals and shows the night's maximum", () => {
    const week = t("T1", 1, [
      [["a", "b"], ["c", "d"], 10, 10],
      [["a", "b"], ["c", "d"], 10, 10],
    ]);
    week.maxPointsPerMatch = 20;
    week.matches.push({
      roundNumber: 3,
      court: 1,
      stage: "final",
      teamA: ["a", "b"],
      teamB: ["c", "d"],
      scoreA: 15,
      scoreB: 5,
    });
    const records = stats([week]).records;
    expect(records.find((r) => r.id === "highestScore")?.value).toBe(35);
    expect(records.find((r) => r.id === "highestGroupScore")).toEqual({
      id: "highestGroupScore",
      title: "Highest group-stage score",
      value: 20,
      holders: [
        { names: ["A"], detail: "of 40 · T1" },
        { names: ["B"], detail: "of 40 · T1" },
        { names: ["C"], detail: "of 40 · T1" },
        { names: ["D"], detail: "of 40 · T1" },
      ],
    });
  });

  test("group-stage record is left out when no tournament has finals", () => {
    const records = stats([t("T1", 1, [[["a", "b"], ["c", "d"], 10, 5]])]).records;
    expect(records.map((r) => r.id)).not.toContain("highestGroupScore");
  });

  test("empty input yields empty stats", () => {
    expect(computeSeriesStats(new Map(), [])).toEqual({
      summary: { events: 0, players: 0, matches: 0 },
      hallOfFame: [],
      mostAttended: [],
      mostWins: [],
      winRate: [],
      records: [],
    });
  });
});
