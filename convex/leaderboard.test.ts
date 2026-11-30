/// <reference types="vite/client" />
import { describe, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob(["./**/*.ts", "./_generated/*.js", "!./**/*.test.ts"]);

// Mexicano standings come straight from the stored leaderboard table, so
// this exercises `recalculate` end to end.
async function setup(options: { leaderboardScoringMode?: "accumulate" | "differential" } = {}) {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const organizationId = await ctx.db.insert("organizations", {
      clerkOrgId: "club",
      name: "Club",
      slug: "club",
      status: "active",
    });
    const venueId = await ctx.db.insert("venues", {
      organizationId,
      name: "Courts",
      courtCount: 1,
    });
    const tournamentId = await ctx.db.insert("tournaments", {
      organizationId,
      venueId,
      name: "Mexicano",
      format: "mexicano",
      state: "in_progress",
      startsAt: 0,
      endsAt: 1000,
      leaderboardScoringMode: options.leaderboardScoringMode,
    });
    const participants = [];
    for (const name of ["A", "B", "C", "D"]) {
      const memberId = await ctx.db.insert("members", { organizationId, name });
      participants.push(
        await ctx.db.insert("participants", {
          tournamentId,
          memberId,
          isWalkIn: true,
          walkInName: name,
          entryType: "solo",
        }),
      );
    }
    const roundId = await ctx.db.insert("rounds", {
      tournamentId,
      roundNumber: 1,
      state: "completed",
    });
    const pairAId = await ctx.db.insert("pairs", {
      tournamentId,
      participantAId: participants[0],
      participantBId: participants[1],
    });
    const pairBId = await ctx.db.insert("pairs", {
      tournamentId,
      participantAId: participants[2],
      participantBId: participants[3],
    });
    const matchId = await ctx.db.insert("matches", {
      roundId,
      pairAId,
      pairBId,
      courtNumber: 1,
      state: "completed",
    });
    return { tournamentId, matchId, participants };
  });

  // Writes rows the way the old `recalculate` did for a 10-10 draw: a loss
  // for pair A, a win for pair B, and no draws count.
  async function legacyDraw(options: { recordScore: boolean }) {
    await t.run(async (ctx) => {
      if (options.recordScore) await ctx.db.patch(ids.matchId, { scoreA: 10, scoreB: 10 });
      for (const [index, participantId] of ids.participants.entries()) {
        const pairA = index < 2;
        await ctx.db.insert("leaderboard", {
          tournamentId: ids.tournamentId,
          participantId,
          points: 10,
          wins: pairA ? 0 : 1,
          losses: pairA ? 1 : 0,
        });
      }
    });
  }

  async function score(scoreA: number, scoreB: number, prev?: [number, number]) {
    await t.mutation(internal.leaderboard.recalculate, {
      matchId: ids.matchId,
      scoreA,
      scoreB,
      prevScoreA: prev?.[0],
      prevScoreB: prev?.[1],
    });
  }

  async function standings() {
    const rows = await t.query(api.leaderboard.get, { tournamentId: ids.tournamentId });
    return Object.fromEntries(
      rows.map((row) => [
        row.players[0].displayName,
        { points: row.points, wins: row.wins, losses: row.losses, played: row.played },
      ]),
    );
  }

  return { t, ...ids, score, standings, legacyDraw };
}

describe("stored leaderboard draws", () => {
  test("a draw is neither a win nor a loss but still counts as played", async () => {
    const { score, standings } = await setup();
    await score(10, 10);
    const draw = { points: 10, wins: 0, losses: 0, played: 1 };
    expect(await standings()).toEqual({ A: draw, B: draw, C: draw, D: draw });
  });

  test("a draw adds nothing in differential scoring", async () => {
    const { score, standings } = await setup({ leaderboardScoringMode: "differential" });
    await score(10, 10);
    const draw = { points: 0, wins: 0, losses: 0, played: 1 };
    expect(await standings()).toEqual({ A: draw, B: draw, C: draw, D: draw });
  });

  test("re-scoring a draw as a win reverses the draw", async () => {
    const { score, standings } = await setup();
    await score(10, 10);
    await score(12, 8, [10, 10]);
    expect(await standings()).toMatchObject({
      A: { points: 12, wins: 1, losses: 0, played: 1 },
      C: { points: 8, wins: 0, losses: 1, played: 1 },
    });
  });

  test("re-scoring a win as a draw reverses the win and loss", async () => {
    const { score, standings } = await setup();
    await score(8, 12);
    await score(10, 10, [8, 12]);
    const draw = { points: 10, wins: 0, losses: 0, played: 1 };
    expect(await standings()).toEqual({ A: draw, B: draw, C: draw, D: draw });
  });
});

describe("draw backfill", () => {
  test("rebuilds rows that counted a draw as a win and a loss, and is safe to re-run", async () => {
    const { t, tournamentId, standings, legacyDraw } = await setup();
    await legacyDraw({ recordScore: true });
    expect(await standings()).toMatchObject({ A: { losses: 1 }, C: { wins: 1 } });

    const draw = { points: 10, wins: 0, losses: 0, played: 1 };
    for (let run = 0; run < 2; run++) {
      expect(await t.mutation(internal.leaderboard.rebuildForTournament, { tournamentId })).toBe(
        "rebuilt",
      );
      expect(await standings()).toEqual({ A: draw, B: draw, C: draw, D: draw });
    }
  });

  test("leaves a tournament alone when a completed match has no recorded score", async () => {
    const { t, tournamentId, standings, legacyDraw } = await setup();
    await legacyDraw({ recordScore: false });
    expect(await t.mutation(internal.leaderboard.rebuildForTournament, { tournamentId })).toBe(
      "missing_scores",
    );
    expect(await standings()).toMatchObject({ A: { losses: 1 }, C: { wins: 1 } });
  });

  test("leaves a tournament without draws alone", async () => {
    const { t, tournamentId, matchId, score } = await setup();
    await t.run((ctx) => ctx.db.patch(matchId, { scoreA: 12, scoreB: 8 }));
    await score(12, 8);
    const before = await t.run((ctx) => ctx.db.query("leaderboard").take(10));
    expect(await t.mutation(internal.leaderboard.rebuildForTournament, { tournamentId })).toBe(
      "no_draws",
    );
    expect(await t.run((ctx) => ctx.db.query("leaderboard").take(10))).toEqual(before);
  });

  test("backfillDraws pages through every tournament", async () => {
    vi.useFakeTimers();
    const { t, standings, legacyDraw } = await setup();
    await legacyDraw({ recordScore: true });
    await t.run(async (ctx) => {
      const tournament = (await ctx.db.query("tournaments").first())!;
      const { _id, _creationTime, ...fields } = tournament;
      for (let i = 0; i < 12; i++) await ctx.db.insert("tournaments", { ...fields, name: `T${i}` });
    });
    await t.mutation(internal.leaderboard.backfillDraws, {});
    // 13 tournaments at 10 per page: the first page schedules the second.
    expect(await t.run((ctx) => ctx.db.system.query("_scheduled_functions").take(10))).toHaveLength(
      1,
    );
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(
      (await t.run((ctx) => ctx.db.system.query("_scheduled_functions").take(10))).map(
        (job) => job.state.kind,
      ),
    ).toEqual(["success"]);
    const draw = { points: 10, wins: 0, losses: 0, played: 1 };
    expect(await standings()).toEqual({ A: draw, B: draw, C: draw, D: draw });
    vi.useRealTimers();
  });
});
