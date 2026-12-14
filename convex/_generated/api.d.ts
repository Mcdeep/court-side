/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as awards from "../awards.js";
import type * as clerkActions from "../clerkActions.js";
import type * as clerkAdmin from "../clerkAdmin.js";
import type * as formats_americano from "../formats/americano.js";
import type * as formats_double_americano from "../formats/double_americano.js";
import type * as formats_king_of_the_court from "../formats/king_of_the_court.js";
import type * as formats_knockout from "../formats/knockout.js";
import type * as formats_mexicano from "../formats/mexicano.js";
import type * as formats_round_robin from "../formats/round_robin.js";
import type * as formats_snakes_and_ladders from "../formats/snakes_and_ladders.js";
import type * as leaderboard from "../leaderboard.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_awards_americano from "../lib/awards/americano.js";
import type * as lib_awards_double from "../lib/awards/double.js";
import type * as lib_awards_fixedPairs from "../lib/awards/fixedPairs.js";
import type * as lib_awards_fixtures from "../lib/awards/fixtures.js";
import type * as lib_awards_general from "../lib/awards/general.js";
import type * as lib_awards_index from "../lib/awards/index.js";
import type * as lib_awards_model from "../lib/awards/model.js";
import type * as lib_awards_pick from "../lib/awards/pick.js";
import type * as lib_awards_types from "../lib/awards/types.js";
import type * as lib_doubleAmericano from "../lib/doubleAmericano.js";
import type * as lib_recordedScore from "../lib/recordedScore.js";
import type * as lib_roundGeneration from "../lib/roundGeneration.js";
import type * as lib_scoredMatches from "../lib/scoredMatches.js";
import type * as lib_seriesStats from "../lib/seriesStats.js";
import type * as lib_standings from "../lib/standings.js";
import type * as lib_tiebreaks from "../lib/tiebreaks.js";
import type * as lib_tournamentStandings from "../lib/tournamentStandings.js";
import type * as matches from "../matches.js";
import type * as members from "../members.js";
import type * as organizations from "../organizations.js";
import type * as participants from "../participants.js";
import type * as ratings from "../ratings.js";
import type * as rounds from "../rounds.js";
import type * as scores from "../scores.js";
import type * as seed from "../seed.js";
import type * as series from "../series.js";
import type * as seriesStats from "../seriesStats.js";
import type * as teams from "../teams.js";
import type * as tournaments from "../tournaments.js";
import type * as users from "../users.js";
import type * as venues from "../venues.js";

import type { ApiFromModules, FilterApi, FunctionReference } from "convex/server";

declare const fullApi: ApiFromModules<{
  awards: typeof awards;
  clerkActions: typeof clerkActions;
  clerkAdmin: typeof clerkAdmin;
  "formats/americano": typeof formats_americano;
  "formats/double_americano": typeof formats_double_americano;
  "formats/king_of_the_court": typeof formats_king_of_the_court;
  "formats/knockout": typeof formats_knockout;
  "formats/mexicano": typeof formats_mexicano;
  "formats/round_robin": typeof formats_round_robin;
  "formats/snakes_and_ladders": typeof formats_snakes_and_ladders;
  leaderboard: typeof leaderboard;
  "lib/auth": typeof lib_auth;
  "lib/awards/americano": typeof lib_awards_americano;
  "lib/awards/double": typeof lib_awards_double;
  "lib/awards/fixedPairs": typeof lib_awards_fixedPairs;
  "lib/awards/fixtures": typeof lib_awards_fixtures;
  "lib/awards/general": typeof lib_awards_general;
  "lib/awards/index": typeof lib_awards_index;
  "lib/awards/model": typeof lib_awards_model;
  "lib/awards/pick": typeof lib_awards_pick;
  "lib/awards/types": typeof lib_awards_types;
  "lib/doubleAmericano": typeof lib_doubleAmericano;
  "lib/recordedScore": typeof lib_recordedScore;
  "lib/roundGeneration": typeof lib_roundGeneration;
  "lib/scoredMatches": typeof lib_scoredMatches;
  "lib/seriesStats": typeof lib_seriesStats;
  "lib/standings": typeof lib_standings;
  "lib/tiebreaks": typeof lib_tiebreaks;
  "lib/tournamentStandings": typeof lib_tournamentStandings;
  matches: typeof matches;
  members: typeof members;
  organizations: typeof organizations;
  participants: typeof participants;
  ratings: typeof ratings;
  rounds: typeof rounds;
  scores: typeof scores;
  seed: typeof seed;
  series: typeof series;
  seriesStats: typeof seriesStats;
  teams: typeof teams;
  tournaments: typeof tournaments;
  users: typeof users;
  venues: typeof venues;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<typeof fullApi, FunctionReference<any, "public">>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<typeof fullApi, FunctionReference<any, "internal">>;

export declare const components: {};
