import { mutation, query } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { v } from "convex/values";
import { isOrgMember, requireOrgAdmin, requireOrgAdminOrPin } from "./lib/auth";
import { internal } from "./_generated/api";
import {
  DEFAULT_TIEBREAK_ORDER,
  getRankingOrder,
  tiebreakValidator,
  validateTiebreakOrder,
} from "./lib/tiebreaks";
import {
  americanoVariantValidator,
  groupSplitModeValidator,
  isDoubleAmericano,
  assertDoubleFinalsComplete,
} from "./lib/doubleAmericano";
import { hasRatingAwards, usesLegacyStandings, withTiebreakLock } from "./lib/tournamentStandings";
import { requireSeriesInOrg } from "./series";

const formatValidator = v.union(
  v.literal("americano"),
  v.literal("mexicano"),
  v.literal("knockout"),
  v.literal("round_robin"),
  v.literal("king_of_the_court"),
  v.literal("snakes_and_ladders"),
  v.literal("team_clash"),
);

const scoringModeValidator = v.union(
  v.literal("first_to"),
  v.literal("shared_total"),
  v.literal("time_based"),
);

const leaderboardScoringModeValidator = v.union(v.literal("accumulate"), v.literal("differential"));

const stateValidator = v.union(
  v.literal("draft"),
  v.literal("published"),
  v.literal("registration_open"),
  v.literal("in_progress"),
  v.literal("completed"),
  v.literal("archived"),
);

export const create = mutation({
  args: {
    organizationId: v.id("organizations"),
    venueId: v.id("venues"),
    name: v.string(),
    format: formatValidator,
    courtCount: v.optional(v.number()),
    roundDurationMs: v.optional(v.number()),
    pointsToWin: v.optional(v.number()),
    scoringMode: v.optional(scoringModeValidator),
    leaderboardScoringMode: v.optional(leaderboardScoringModeValidator),
    americanoVariant: v.optional(americanoVariantValidator),
    groupSplitMode: v.optional(groupSplitModeValidator),
    tiebreakOrder: v.optional(v.array(tiebreakValidator)),
    seriesId: v.optional(v.id("series")),
    startsAt: v.number(),
    endsAt: v.number(),
  },
  handler: async (ctx, args) => {
    await requireOrgAdmin(ctx, args.organizationId);
    if (args.seriesId) await requireSeriesInOrg(ctx, args.seriesId, args.organizationId);
    if (args.tiebreakOrder) validateTiebreakOrder(args.tiebreakOrder);
    const venue = await ctx.db.get(args.venueId);
    if (!venue) throw new Error("Venue not found");
    const courtCount = args.courtCount ?? venue.courtCount;
    if (courtCount < 1) throw new Error("Need at least 1 court");
    if (courtCount > venue.courtCount) throw new Error(`Venue only has ${venue.courtCount} courts`);
    if (
      args.americanoVariant === "double" &&
      (args.format !== "americano" || !Number.isInteger(courtCount) || courtCount < 2)
    )
      throw new Error("Double Americano needs the Americano format and at least two courts");
    return ctx.db.insert("tournaments", {
      organizationId: args.organizationId,
      venueId: args.venueId,
      name: args.name,
      format: args.format,
      americanoVariant: args.format === "americano" ? args.americanoVariant : undefined,
      groupSplitMode:
        args.americanoVariant === "double" ? (args.groupSplitMode ?? "random") : undefined,
      courtCount,
      roundDurationMs: args.roundDurationMs,
      pointsToWin: args.pointsToWin,
      scoringMode: args.scoringMode,
      leaderboardScoringMode: args.leaderboardScoringMode,
      tiebreakOrder:
        args.format === "americano" ? (args.tiebreakOrder ?? DEFAULT_TIEBREAK_ORDER) : undefined,
      seriesId: args.seriesId,
      startsAt: args.startsAt,
      endsAt: args.endsAt,
      state: "draft",
    });
  },
});

function withoutPin<T extends Doc<"tournaments">>(tournament: T): T {
  return { ...tournament, managePin: undefined };
}

// Tournament queries are public, so only members may read the manage PIN.
async function forViewer<T extends Doc<"tournaments">>(ctx: QueryCtx, tournament: T) {
  const member = await isOrgMember(ctx, tournament.organizationId);
  return member ? tournament : withoutPin(tournament);
}

export const list = query({
  args: { organizationId: v.id("organizations") },
  handler: async (ctx, args) => {
    const tournaments = await ctx.db
      .query("tournaments")
      .withIndex("by_organization", (q) => q.eq("organizationId", args.organizationId))
      .order("desc")
      .take(50);
    const member = await isOrgMember(ctx, args.organizationId);
    return member ? tournaments : tournaments.map(withoutPin);
  },
});

export const listMyTournaments = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return [];
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerk_user_id", (q) => q.eq("clerkUserId", identity.tokenIdentifier))
      .unique();
    if (!user) return [];

    const participations = await ctx.db
      .query("participants")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .take(200);

    const seen = new Set<string>();
    const tournaments = [];
    for (const p of participations) {
      if (seen.has(p.tournamentId)) continue;
      seen.add(p.tournamentId);
      const t = await ctx.db.get(p.tournamentId);
      if (!t) continue;
      const org = await ctx.db.get(t.organizationId);
      tournaments.push({
        ...(await forViewer(ctx, t)),
        clubName: org?.name ?? "Unknown",
        orgSlug: org?.slug ?? "",
      });
    }
    return tournaments.sort((a, b) => b.startsAt - a.startsAt);
  },
});

export const listByOrgIds = query({
  args: { organizationIds: v.array(v.id("organizations")) },
  handler: async (ctx, args) => {
    const all = await Promise.all(
      args.organizationIds.map(async (orgId) => {
        const tournaments = await ctx.db
          .query("tournaments")
          .withIndex("by_organization", (q) => q.eq("organizationId", orgId))
          .order("desc")
          .take(50);
        const [org, member] = await Promise.all([ctx.db.get(orgId), isOrgMember(ctx, orgId)]);
        return tournaments.map((t) => ({
          ...(member ? t : withoutPin(t)),
          clubName: org?.name ?? "Unknown",
          orgSlug: org?.slug ?? "",
        }));
      }),
    );
    return all.flat().sort((a, b) => b.startsAt - a.startsAt);
  },
});

export const listWithDetails = query({
  args: {
    organizationId: v.id("organizations"),
    seriesId: v.optional(v.id("series")),
    // Only tournaments with no series — lets admins reach older untagged
    // tournaments (beyond the newest 50) to bulk-assign them.
    unassigned: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const seriesId = args.seriesId;
    const tournaments = await (
      seriesId || args.unassigned
        ? ctx.db
            .query("tournaments")
            .withIndex("by_organization_and_seriesId", (q) =>
              q.eq("organizationId", args.organizationId).eq("seriesId", seriesId),
            )
        : ctx.db
            .query("tournaments")
            .withIndex("by_organization", (q) => q.eq("organizationId", args.organizationId))
    )
      .order("desc")
      .take(50);

    const member = await isOrgMember(ctx, args.organizationId);
    return Promise.all(
      tournaments.map(async (t) => {
        const rounds = await ctx.db
          .query("rounds")
          .withIndex("by_tournament", (q) => q.eq("tournamentId", t._id))
          .take(100);
        const totalRounds = rounds.length;
        const completedRounds = rounds.filter((r) => r.state === "completed").length;
        return {
          ...(member ? t : withoutPin(t)),
          totalRounds,
          completedRounds,
        };
      }),
    );
  },
});

export const get = query({
  args: { tournamentId: v.id("tournaments") },
  handler: async (ctx, args) => {
    const tournament = await ctx.db.get(args.tournamentId);
    if (!tournament) return null;
    return withTiebreakLock(ctx, await forViewer(ctx, tournament));
  },
});

export const getPublic = query({
  args: { tournamentId: v.id("tournaments") },
  handler: async (ctx, args) => {
    const t = await ctx.db.get(args.tournamentId);
    if (!t) return null;
    const org = await ctx.db.get(t.organizationId);
    const venue = await ctx.db.get(t.venueId);
    const participants = await ctx.db
      .query("participants")
      .withIndex("by_tournament", (q) => q.eq("tournamentId", args.tournamentId))
      .take(200);
    return {
      _id: t._id,
      name: t.name,
      format: t.format,
      state: t.state,
      startsAt: t.startsAt,
      endsAt: t.endsAt,
      clubName: org?.name ?? "Unknown",
      venueName: venue?.name ?? "Unknown",
      playerCount: participants.length,
    };
  },
});

// Public — deliberately no Clerk auth. Doubles as the PIN check for the
// /manage/:id page: returns the tournament only if the pin matches.
export const getForManage = query({
  args: { tournamentId: v.id("tournaments"), pin: v.string() },
  handler: async (ctx, args) => {
    const t = await ctx.db.get(args.tournamentId);
    if (!t || !t.managePin || t.managePin !== args.pin) return null;
    return withTiebreakLock(ctx, t);
  },
});

export const update = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    name: v.optional(v.string()),
    courtCount: v.optional(v.number()),
    roundDurationMs: v.optional(v.number()),
    pointsToWin: v.optional(v.number()),
    scoringMode: v.optional(scoringModeValidator),
    leaderboardScoringMode: v.optional(leaderboardScoringModeValidator),
    americanoVariant: v.optional(americanoVariantValidator),
    groupSplitMode: v.optional(groupSplitModeValidator),
    tiebreakOrder: v.optional(v.array(tiebreakValidator)),
    seededScheduling: v.optional(v.boolean()),
    // null removes the tournament from its series.
    seriesId: v.optional(v.union(v.id("series"), v.null())),
    startsAt: v.optional(v.number()),
    endsAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const tournament = await ctx.db.get(args.tournamentId);
    if (!tournament) throw new Error("Tournament not found");
    await requireOrgAdmin(ctx, tournament.organizationId);
    if (args.seriesId) await requireSeriesInOrg(ctx, args.seriesId, tournament.organizationId);
    if (
      args.leaderboardScoringMode !== undefined &&
      args.leaderboardScoringMode !== tournament.leaderboardScoringMode
    ) {
      const scoredMatches = await ctx.db
        .query("leaderboard")
        .withIndex("by_tournament", (q) => q.eq("tournamentId", tournament._id))
        .take(1);
      if (scoredMatches.length)
        throw new Error("Cannot change leaderboard scoring after matches are scored");
    }
    if (args.seededScheduling !== undefined) {
      if (tournament.format !== "round_robin")
        throw new Error("Seeded scheduling is only available for Round Robin");
      const rounds = await ctx.db
        .query("rounds")
        .withIndex("by_tournament", (q) => q.eq("tournamentId", tournament._id))
        .take(1);
      if (rounds.length)
        throw new Error("Cannot change seeded scheduling after rounds are generated");
    }
    if (args.americanoVariant !== undefined || args.groupSplitMode !== undefined) {
      if (tournament.format !== "americano")
        throw new Error("Variant settings are only available for Americano");
      const rounds = await ctx.db
        .query("rounds")
        .withIndex("by_tournament", (q) => q.eq("tournamentId", tournament._id))
        .take(1);
      if (rounds.length)
        throw new Error("Cannot change variant or split mode after rounds are generated");
      if (!["draft", "published", "registration_open"].includes(tournament.state))
        throw new Error("Tournament is not accepting variant changes");
      const venue = await ctx.db.get(tournament.venueId);
      const courts = args.courtCount ?? tournament.courtCount ?? venue?.courtCount ?? 0;
      if (
        (args.americanoVariant ?? tournament.americanoVariant) === "double" &&
        (!Number.isInteger(courts) || courts < 2)
      )
        throw new Error("Double Americano needs at least two courts");
    }
    if (args.tiebreakOrder) {
      validateTiebreakOrder(args.tiebreakOrder);
      if (tournament.format !== "americano")
        throw new Error("Tiebreak settings are only available for Americano");
      const previousOrder = getRankingOrder(tournament.tiebreakOrder);
      const changed =
        !tournament.tiebreakOrder ||
        args.tiebreakOrder.some((criterion, index) => criterion !== previousOrder[index]);
      if (
        changed &&
        (tournament.tiebreakOrderLocked ||
          tournament.state === "completed" ||
          tournament.state === "archived" ||
          (await hasRatingAwards(ctx, tournament)))
      ) {
        throw new Error("Cannot change tiebreak order on a completed tournament");
      }
    }
    if (
      args.pointsToWin !== undefined &&
      (!Number.isInteger(args.pointsToWin) || args.pointsToWin < 1)
    ) {
      throw new Error("Points target must be a positive whole number");
    }
    if (args.courtCount !== undefined) {
      const hasRounds = await ctx.db
        .query("rounds")
        .withIndex("by_tournament", (q) => q.eq("tournamentId", args.tournamentId))
        .take(1);
      if (hasRounds.length > 0)
        throw new Error("Cannot change court count after rounds are generated");
      const venue = await ctx.db.get(tournament.venueId);
      if (
        isDoubleAmericano(tournament) &&
        args.americanoVariant !== "single" &&
        (!Number.isInteger(args.courtCount) || args.courtCount < 2)
      )
        throw new Error("Double Americano needs at least two courts");
      if (args.courtCount < 1) throw new Error("Need at least 1 court");
      if (venue && args.courtCount > venue.courtCount) {
        throw new Error(`Venue only has ${venue.courtCount} courts`);
      }
    }
    const { tournamentId: _tournamentId, seriesId, ...patch } = args;
    const filteredPatch = Object.fromEntries(
      Object.entries(patch).filter(([, v]) => v !== undefined),
    );
    await ctx.db.patch(args.tournamentId, {
      ...filteredPatch,
      ...(seriesId !== undefined && { seriesId: seriesId ?? undefined }),
    });
    if (
      (args.americanoVariant !== undefined &&
        args.americanoVariant !== tournament.americanoVariant) ||
      (args.groupSplitMode !== undefined && args.groupSplitMode !== tournament.groupSplitMode)
    ) {
      const participants = await ctx.db
        .query("participants")
        .withIndex("by_tournament", (q) => q.eq("tournamentId", tournament._id))
        .take(200);
      for (const participant of participants)
        if (participant.group !== undefined)
          await ctx.db.patch(participant._id, { group: undefined });
    }
  },
});

export const duplicate = mutation({
  args: { tournamentId: v.id("tournaments") },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.tournamentId);
    if (!source) throw new Error("Tournament not found");
    await requireOrgAdmin(ctx, source.organizationId);

    const durationMs = source.endsAt - source.startsAt;
    const startsAt = Date.now() + 60 * 60 * 1000;
    return ctx.db.insert("tournaments", {
      organizationId: source.organizationId,
      venueId: source.venueId,
      name: `${source.name} (Copy)`,
      format: source.format,
      americanoVariant: source.americanoVariant,
      groupSplitMode: source.groupSplitMode,
      courtCount: source.courtCount,
      roundDurationMs: source.roundDurationMs,
      pointsToWin: source.pointsToWin,
      scoringMode: source.scoringMode,
      leaderboardScoringMode: source.leaderboardScoringMode,
      tiebreakOrder:
        source.format === "americano" ? getRankingOrder(source.tiebreakOrder) : undefined,
      seriesId: source.seriesId,
      startsAt,
      endsAt: startsAt + durationMs,
      state: "draft",
    });
  },
});

// Bulk-assigns tournaments to a series (or removes them from one with null),
// e.g. to tag months of past Tuesday tournaments at once.
export const setSeries = mutation({
  args: {
    organizationId: v.id("organizations"),
    tournamentIds: v.array(v.id("tournaments")),
    seriesId: v.union(v.id("series"), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireOrgAdmin(ctx, args.organizationId);
    if (args.tournamentIds.length > 100) throw new Error("Too many tournaments at once");
    if (args.seriesId) await requireSeriesInOrg(ctx, args.seriesId, args.organizationId);
    for (const tournamentId of args.tournamentIds) {
      const tournament = await ctx.db.get(tournamentId);
      if (!tournament || tournament.organizationId !== args.organizationId)
        throw new Error("Tournament not found");
      await ctx.db.patch(tournamentId, { seriesId: args.seriesId ?? undefined });
    }
    return null;
  },
});

export const deleteTournament = mutation({
  args: { tournamentId: v.id("tournaments") },
  handler: async (ctx, args) => {
    const tournament = await ctx.db.get(args.tournamentId);
    if (!tournament) throw new Error("Tournament not found");
    await requireOrgAdmin(ctx, tournament.organizationId);
    if (tournament.state !== "draft") throw new Error("Only draft tournaments can be deleted");
    const rounds = await ctx.db
      .query("rounds")
      .withIndex("by_tournament", (q) => q.eq("tournamentId", args.tournamentId))
      .take(1);
    if (rounds.length > 0) throw new Error("Cannot delete a tournament with rounds");
    const participants = await ctx.db
      .query("participants")
      .withIndex("by_tournament", (q) => q.eq("tournamentId", args.tournamentId))
      .take(100);
    for (const p of participants) await ctx.db.delete(p._id);
    await ctx.db.delete(args.tournamentId);
  },
});

// Scoped in_progress -> completed transition, callable by an org admin or
// by the tournament's manage PIN (courtside staff running /manage have no
// Clerk session) -- unlike updateState, which only allows an org admin and
// can move a tournament through any state.
export const finish = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    pin: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const tournament = await ctx.db.get(args.tournamentId);
    if (!tournament) throw new Error("Tournament not found");
    await requireOrgAdminOrPin(ctx, tournament, args.pin);
    if (tournament.state !== "in_progress") throw new Error("Tournament is not in progress");
    const tiebreakOrder =
      tournament.format === "americano" && !(await usesLegacyStandings(ctx, tournament))
        ? getRankingOrder(tournament.tiebreakOrder)
        : tournament.tiebreakOrder;
    await assertDoubleFinalsComplete(ctx, tournament);
    await ctx.db.patch(args.tournamentId, {
      state: "completed",
      tiebreakOrder,
      tiebreakOrderLocked: true,
    });
    await ctx.scheduler.runAfter(0, internal.ratings.awardRatings, {
      tournamentId: args.tournamentId,
    });
  },
});

export const updateState = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    state: stateValidator,
  },
  handler: async (ctx, args) => {
    const tournament = await ctx.db.get(args.tournamentId);
    if (!tournament) throw new Error("Tournament not found");
    await requireOrgAdmin(ctx, tournament.organizationId);
    if (args.state === "completed") await assertDoubleFinalsComplete(ctx, tournament);
    const tiebreakOrder =
      args.state === "completed" &&
      tournament.format === "americano" &&
      !(await usesLegacyStandings(ctx, tournament))
        ? getRankingOrder(tournament.tiebreakOrder)
        : tournament.tiebreakOrder;
    const tiebreakOrderLocked =
      args.state === "completed" ||
      args.state === "archived" ||
      (await withTiebreakLock(ctx, tournament)).tiebreakOrderLocked;
    await ctx.db.patch(args.tournamentId, {
      state: args.state,
      tiebreakOrder,
      tiebreakOrderLocked,
    });
    if (args.state === "completed") {
      await ctx.scheduler.runAfter(0, internal.ratings.awardRatings, {
        tournamentId: args.tournamentId,
      });
    }
  },
});
