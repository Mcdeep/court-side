/// <reference types="vite/client" />
import { describe, expect, test } from "vitest";
import { convexTest } from "convex-test";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import schema from "./schema";

const modules = import.meta.glob(["./**/*.ts", "./_generated/*.js", "!./**/*.test.ts"]);

type Base = {
  organizationId: Id<"organizations">;
  venueId: Id<"venues">;
  seriesId: Id<"series">;
};
type Player = {
  userId?: Id<"users">;
  memberId?: Id<"members">;
  walkInName?: string;
  group?: 1 | 2;
};
// Indices into the players array, then the score (omitted = unscored).
type Game = [number, number, number, number, number?, number?];

const year = (y: number) => Date.UTC(y, 5, 1);

async function setup() {
  const t = convexTest(schema, modules);
  const base = await t.run(async (ctx) => {
    const organizationId = await ctx.db.insert("organizations", {
      clerkOrgId: "club",
      name: "Club",
      slug: "club",
      status: "active",
    });
    const venueId = await ctx.db.insert("venues", {
      organizationId,
      name: "Courts",
      courtCount: 2,
    });
    const seriesId = await ctx.db.insert("series", { organizationId, name: "Tuesday" });
    return { organizationId, venueId, seriesId };
  });
  return { t, base };
}

async function seedTournament(
  ctx: MutationCtx,
  base: Base,
  opts: {
    name: string;
    startsAt: number;
    players: Player[];
    games: Game[];
    state?: "completed" | "in_progress" | "archived";
    double?: boolean;
    // Double Americano finals, in finalMatchIndex order.
    finals?: Game[];
    awardedRatingTiers?: number[];
  },
) {
  const tournamentId = await ctx.db.insert("tournaments", {
    organizationId: base.organizationId,
    venueId: base.venueId,
    seriesId: base.seriesId,
    name: opts.name,
    format: "americano",
    state: opts.state ?? "completed",
    ...(opts.double ? { americanoVariant: "double" as const } : {}),
    ...(opts.awardedRatingTiers ? { awardedRatingTiers: opts.awardedRatingTiers } : {}),
    startsAt: opts.startsAt,
    endsAt: opts.startsAt + 1000,
  });
  const participantIds: Id<"participants">[] = [];
  for (const player of opts.players)
    participantIds.push(
      await ctx.db.insert("participants", {
        tournamentId,
        entryType: "solo",
        isWalkIn: !player.userId && !player.memberId,
        ...player,
      }),
    );
  const roundId = await ctx.db.insert("rounds", {
    tournamentId,
    roundNumber: 1,
    state: "completed",
  });
  const totals = new Map<Id<"participants">, { points: number; wins: number; losses: number }>();
  for (const [c, [a1, a2, b1, b2, scoreA, scoreB]] of opts.games.entries()) {
    const pairAId = await ctx.db.insert("pairs", {
      tournamentId,
      participantAId: participantIds[a1],
      participantBId: participantIds[a2],
    });
    const pairBId = await ctx.db.insert("pairs", {
      tournamentId,
      participantAId: participantIds[b1],
      participantBId: participantIds[b2],
    });
    const scored = scoreA !== undefined && scoreB !== undefined;
    await ctx.db.insert("matches", {
      roundId,
      courtNumber: c + 1,
      pairAId,
      pairBId,
      state: "completed",
      ...(scored ? { scoreA, scoreB } : {}),
    });
    if (!scored) continue;
    for (const [ids, mine, theirs] of [
      [[a1, a2], scoreA, scoreB],
      [[b1, b2], scoreB, scoreA],
    ] as const)
      for (const i of ids) {
        const row = totals.get(participantIds[i]) ?? { points: 0, wins: 0, losses: 0 };
        row.points += mine;
        row.wins += Number(mine > theirs);
        row.losses += Number(mine < theirs);
        totals.set(participantIds[i], row);
      }
  }
  if (opts.finals) {
    const finalRoundId = await ctx.db.insert("rounds", {
      tournamentId,
      roundNumber: 2,
      stage: "final",
      state: "completed",
    });
    for (const [i, [a1, a2, b1, b2, scoreA, scoreB]] of opts.finals.entries()) {
      const pairAId = await ctx.db.insert("pairs", {
        tournamentId,
        participantAId: participantIds[a1],
        participantBId: participantIds[a2],
      });
      const pairBId = await ctx.db.insert("pairs", {
        tournamentId,
        participantAId: participantIds[b1],
        participantBId: participantIds[b2],
      });
      await ctx.db.insert("matches", {
        roundId: finalRoundId,
        courtNumber: i + 1,
        finalMatchIndex: i,
        pairAId,
        pairBId,
        state: "completed",
        scoreA,
        scoreB,
      });
    }
  }
  for (const [participantId, row] of totals)
    await ctx.db.insert("leaderboard", { tournamentId, participantId, ...row });
  return { tournamentId, participantIds };
}

const walkIns = (...names: string[]) => names.map((walkInName) => ({ walkInName }));

describe("seriesStats.get", () => {
  test("returns null for an unknown series", async () => {
    const { t, base } = await setup();
    await t.run(async (ctx) => ctx.db.delete(base.seriesId));
    expect(await t.query(api.seriesStats.get, { seriesId: base.seriesId })).toBeNull();
  });

  test("merges a walk-in across weeks by case-insensitive name", async () => {
    const { t, base } = await setup();
    await t.run(async (ctx) => {
      await seedTournament(ctx, base, {
        name: "W1",
        startsAt: year(2026),
        players: walkIns("Sam ", "B", "C", "D"),
        games: [[0, 1, 2, 3, 10, 5]],
      });
      await seedTournament(ctx, base, {
        name: "W2",
        startsAt: year(2026) + 1,
        players: walkIns("sam", "B", "C", "E"),
        games: [[0, 1, 2, 3, 10, 5]],
      });
    });
    const result = await t.query(api.seriesStats.get, { seriesId: base.seriesId, year: 2026 });
    const sam = result!.stats.mostAttended.filter((r) => r.name.toLowerCase() === "sam");
    expect(sam).toEqual([{ name: "Sam", rank: 1, events: 2 }]);
  });

  test("merges a linked member with their user account", async () => {
    const { t, base } = await setup();
    await t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", {
        clerkUserId: "u1",
        name: "Alex",
        email: "alex@example.test",
      });
      const memberId = await ctx.db.insert("members", {
        organizationId: base.organizationId,
        name: "Alex M",
        userId,
      });
      await seedTournament(ctx, base, {
        name: "W1",
        startsAt: year(2026),
        players: [{ memberId }, ...walkIns("B", "C", "D")],
        games: [[0, 1, 2, 3, 10, 5]],
      });
      await seedTournament(ctx, base, {
        name: "W2",
        startsAt: year(2026) + 1,
        players: [{ userId }, ...walkIns("B", "C", "D")],
        games: [[0, 1, 2, 3, 10, 5]],
      });
    });
    const result = await t.query(api.seriesStats.get, { seriesId: base.seriesId, year: 2026 });
    expect(result!.stats.mostAttended.filter((r) => r.name.startsWith("Alex"))).toEqual([
      { name: "Alex", rank: 1, events: 2 },
    ]);
  });

  test("defaults to the current year and lists available years", async () => {
    const { t, base } = await setup();
    const now = new Date().getUTCFullYear();
    await t.run(async (ctx) => {
      for (const y of [now - 1, now])
        await seedTournament(ctx, base, {
          name: `Y${y}`,
          startsAt: year(y),
          players: walkIns("A", "B", "C", "D"),
          games: [[0, 1, 2, 3, 10, 5]],
        });
    });
    const current = await t.query(api.seriesStats.get, { seriesId: base.seriesId });
    expect(current!.year).toBe(now);
    expect(current!.years).toEqual([now, now - 1]);
    expect(current!.stats.summary.events).toBe(1);
    const all = await t.query(api.seriesStats.get, { seriesId: base.seriesId, year: "all" });
    expect(all!.year).toBe("all");
    expect(all!.stats.summary.events).toBe(2);
  });

  test("falls back to the latest year with data when the current year has none", async () => {
    const { t, base } = await setup();
    const now = new Date().getUTCFullYear();
    await t.run(async (ctx) => {
      await seedTournament(ctx, base, {
        name: "Old",
        startsAt: year(now - 2),
        players: walkIns("A", "B", "C", "D"),
        games: [[0, 1, 2, 3, 10, 5]],
      });
    });
    const result = await t.query(api.seriesStats.get, { seriesId: base.seriesId });
    expect(result!.year).toBe(now - 2);
    expect(result!.stats.summary.events).toBe(1);
  });

  test("ignores tournaments that are not completed", async () => {
    const { t, base } = await setup();
    await t.run(async (ctx) => {
      await seedTournament(ctx, base, {
        name: "Live",
        startsAt: year(2025),
        players: walkIns("A", "B", "C", "D"),
        games: [[0, 1, 2, 3, 10, 5]],
        state: "in_progress",
      });
    });
    const result = await t.query(api.seriesStats.get, { seriesId: base.seriesId, year: "all" });
    expect(result!.years).toEqual([]);
    expect(result!.stats.summary.events).toBe(0);
  });

  test("skips matches without a recorded score", async () => {
    const { t, base } = await setup();
    await t.run(async (ctx) => {
      await seedTournament(ctx, base, {
        name: "W1",
        startsAt: year(2026),
        players: walkIns("A", "B", "C", "D"),
        games: [
          [0, 1, 2, 3, 10, 5],
          [0, 2, 1, 3],
        ],
      });
    });
    const result = await t.query(api.seriesStats.get, { seriesId: base.seriesId, year: 2026 });
    expect(result!.stats.summary.matches).toBe(1);
  });

  test("credits the tournament winner with a title", async () => {
    const { t, base } = await setup();
    await t.run(async (ctx) => {
      await seedTournament(ctx, base, {
        name: "W1",
        startsAt: year(2026),
        players: walkIns("A", "B", "C", "D"),
        games: [
          [0, 1, 2, 3, 15, 5],
          [0, 2, 1, 3, 12, 8],
        ],
      });
    });
    const result = await t.query(api.seriesStats.get, { seriesId: base.seriesId, year: 2026 });
    expect(result!.stats.hallOfFame[0]).toMatchObject({ name: "A", rank: 1, titles: 1 });
  });

  test("a registered player who played no scored match does not count as attending", async () => {
    const { t, base } = await setup();
    await t.run(async (ctx) => {
      await seedTournament(ctx, base, {
        name: "W1",
        startsAt: year(2026),
        players: walkIns("A", "B", "C", "D", "NoShow"),
        games: [[0, 1, 2, 3, 10, 5]],
      });
    });
    const result = await t.query(api.seriesStats.get, { seriesId: base.seriesId, year: 2026 });
    expect(result!.stats.summary.players).toBe(4);
    expect(result!.stats.mostAttended.map((r) => r.name)).not.toContain("NoShow");
  });

  test("archived tournaments count once ratings were awarded", async () => {
    const { t, base } = await setup();
    await t.run(async (ctx) => {
      await seedTournament(ctx, base, {
        name: "Awarded",
        startsAt: year(2026),
        players: walkIns("A", "B", "C", "D"),
        games: [[0, 1, 2, 3, 10, 5]],
        state: "archived",
        awardedRatingTiers: [10, 5],
      });
      await seedTournament(ctx, base, {
        name: "Abandoned",
        startsAt: year(2025),
        players: walkIns("A", "B", "C", "D"),
        games: [[0, 1, 2, 3, 10, 5]],
        state: "archived",
      });
    });
    const result = await t.query(api.seriesStats.get, { seriesId: base.seriesId, year: "all" });
    expect(result!.years).toEqual([2026]);
    expect(result!.stats.summary.events).toBe(1);
  });

  test("merges a walk-in into the roster member with the same name", async () => {
    const { t, base } = await setup();
    await t.run(async (ctx) => {
      const memberId = await ctx.db.insert("members", {
        organizationId: base.organizationId,
        name: "Lloyd",
      });
      await seedTournament(ctx, base, {
        name: "W1",
        startsAt: year(2026),
        players: walkIns(" lloyd", "B", "C", "D"),
        games: [[0, 1, 2, 3, 10, 5]],
      });
      await seedTournament(ctx, base, {
        name: "W2",
        startsAt: year(2026) + 1,
        players: [{ memberId }, ...walkIns("B", "C", "D")],
        games: [[0, 1, 2, 3, 10, 5]],
      });
    });
    const result = await t.query(api.seriesStats.get, { seriesId: base.seriesId, year: 2026 });
    expect(result!.stats.mostAttended.filter((r) => r.name.toLowerCase() === "lloyd")).toEqual([
      { name: "Lloyd", rank: 1, events: 2 },
    ]);
  });

  const sixteen = () =>
    Array.from({ length: 16 }, (_, i) => ({
      walkInName: `P${i}`,
      group: (i < 8 ? 1 : 2) as 1 | 2,
    }));
  const finals: Game[] = [
    [0, 1, 8, 9, 12, 8],
    [2, 3, 10, 11, 12, 8],
    [4, 5, 12, 13, 12, 8],
    [6, 7, 14, 15, 12, 8],
  ];

  test("double americano titles and podiums come from the finals", async () => {
    const { t, base } = await setup();
    await t.run(async (ctx) => {
      await seedTournament(ctx, base, {
        name: "DA",
        startsAt: year(2026),
        players: sixteen(),
        games: [
          [0, 1, 2, 3, 10, 5],
          [8, 9, 10, 11, 5, 10],
        ],
        double: true,
        finals,
      });
    });
    const result = await t.query(api.seriesStats.get, { seriesId: base.seriesId, year: 2026 });
    const hof = Object.fromEntries(
      result!.stats.hallOfFame.map((r) => [r.name, [r.titles, r.podiums]]),
    );
    expect(hof).toEqual({
      P0: [1, 1],
      P1: [1, 1],
      P8: [0, 1],
      P9: [0, 1],
      P2: [0, 1],
      P3: [0, 1],
    });
    const records = result!.stats.records;
    expect(records.find((r) => r.id === "highestScore")).toMatchObject({
      value: 22,
      holders: [
        { names: ["P0"], detail: "DA" },
        { names: ["P1"], detail: "DA" },
      ],
    });
    expect(records.find((r) => r.id === "highestGroupScore")).toMatchObject({
      value: 10,
      holders: [
        { names: ["P0"], detail: "DA" },
        { names: ["P1"], detail: "DA" },
        { names: ["P10"], detail: "DA" },
        { names: ["P11"], detail: "DA" },
      ],
    });
  });

  test("double americano without decided finals awards no titles", async () => {
    const { t, base } = await setup();
    await t.run(async (ctx) => {
      await seedTournament(ctx, base, {
        name: "DA",
        startsAt: year(2026),
        players: sixteen(),
        games: [
          [0, 1, 2, 3, 10, 5],
          [8, 9, 10, 11, 5, 10],
        ],
        double: true,
        finals: finals.slice(0, 3),
      });
    });
    const result = await t.query(api.seriesStats.get, { seriesId: base.seriesId, year: 2026 });
    expect(result!.stats.hallOfFame).toEqual([]);
  });

  test("a corrected account link keeps one history for the roster member", async () => {
    const { t, base } = await setup();
    await t.run(async (ctx) => {
      const wrong = await ctx.db.insert("users", {
        clerkUserId: "wrong",
        name: "Wrong Account",
        email: "wrong@example.test",
      });
      const right = await ctx.db.insert("users", {
        clerkUserId: "right",
        name: "Robin",
        email: "robin@example.test",
      });
      const memberId = await ctx.db.insert("members", {
        organizationId: base.organizationId,
        name: "Robin",
        userId: wrong,
      });
      await seedTournament(ctx, base, {
        name: "W1",
        startsAt: year(2026),
        players: [{ memberId, userId: wrong }, ...walkIns("B", "C", "D")],
        games: [[0, 1, 2, 3, 10, 5]],
      });
      // The admin corrects the link; older participant rows keep the old account.
      await ctx.db.patch(memberId, { userId: right });
      await seedTournament(ctx, base, {
        name: "W2",
        startsAt: year(2026) + 1,
        players: [{ memberId, userId: right }, ...walkIns("B", "C", "D")],
        games: [[0, 1, 2, 3, 10, 5]],
      });
    });
    const result = await t.query(api.seriesStats.get, { seriesId: base.seriesId, year: 2026 });
    const names = result!.stats.mostAttended.map((r) => r.name);
    expect(names).not.toContain("Wrong Account");
    expect(result!.stats.mostAttended.find((r) => r.name === "Robin")?.events).toBe(2);
  });

  test("an unlinked roster member keeps one history", async () => {
    const { t, base } = await setup();
    await t.run(async (ctx) => {
      const old = await ctx.db.insert("users", {
        clerkUserId: "old",
        name: "Old Account",
        email: "old@example.test",
      });
      const memberId = await ctx.db.insert("members", {
        organizationId: base.organizationId,
        name: "Sky",
      });
      await seedTournament(ctx, base, {
        name: "W1",
        startsAt: year(2026),
        players: [{ memberId, userId: old }, ...walkIns("B", "C", "D")],
        games: [[0, 1, 2, 3, 10, 5]],
      });
      await seedTournament(ctx, base, {
        name: "W2",
        startsAt: year(2026) + 1,
        players: [{ memberId }, ...walkIns("B", "C", "D")],
        games: [[0, 1, 2, 3, 10, 5]],
      });
    });
    const result = await t.query(api.seriesStats.get, { seriesId: base.seriesId, year: 2026 });
    expect(result!.stats.mostAttended.find((r) => r.name === "Sky")?.events).toBe(2);
    expect(result!.stats.mostAttended.map((r) => r.name)).not.toContain("Old Account");
  });

  test("finds completed tournaments behind more than 500 earlier unplayed ones", async () => {
    const { t, base } = await setup();
    await t.run(async (ctx) => {
      for (let i = 0; i < 501; i++)
        await ctx.db.insert("tournaments", {
          organizationId: base.organizationId,
          venueId: base.venueId,
          seriesId: base.seriesId,
          name: `Draft ${i}`,
          format: "americano",
          state: "archived",
          startsAt: year(2025),
          endsAt: year(2025),
        });
      await seedTournament(ctx, base, {
        name: "Played",
        startsAt: year(2026),
        players: walkIns("A", "B", "C", "D"),
        games: [[0, 1, 2, 3, 10, 5]],
      });
    });
    const result = await t.query(api.seriesStats.get, { seriesId: base.seriesId, year: 2026 });
    expect(result!.years).toEqual([2026]);
    expect(result!.stats.summary.events).toBe(1);
  });

  test("series with no completed tournaments returns empty stats", async () => {
    const { t, base } = await setup();
    const result = await t.query(api.seriesStats.get, { seriesId: base.seriesId });
    expect(result!.years).toEqual([]);
    expect(result!.stats.summary).toEqual({ events: 0, players: 0, matches: 0 });
  });

  test("response contains no ids or emails", async () => {
    const { t, base } = await setup();
    const ids = await t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", {
        clerkUserId: "u1",
        name: "Alex",
        email: "alex@example.test",
      });
      const memberId = await ctx.db.insert("members", {
        organizationId: base.organizationId,
        name: "Bea",
      });
      const { participantIds } = await seedTournament(ctx, base, {
        name: "W1",
        startsAt: year(2026),
        players: [{ userId }, { memberId }, ...walkIns("C", "D")],
        games: [[0, 1, 2, 3, 10, 5]],
      });
      return [userId, memberId, ...participantIds];
    });
    const json = JSON.stringify(
      await t.query(api.seriesStats.get, { seriesId: base.seriesId, year: 2026 }),
    );
    for (const id of ids) expect(json).not.toContain(id);
    expect(json).not.toContain("@");
  });
});
