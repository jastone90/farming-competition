import type { ActivityType } from "@/lib/scoring/types";

/** Human-readable labels for each activity type (competition names). */
export const ACTIVITY_TYPE_LABELS: Record<ActivityType, string> = {
  ride: "Ride",
  run: "Run",
  weight_training: "Haybailz",
  swimming: "Swim",
  hiking: "Hike",
};

/** Earliest season the app shows. 2021 was reconstructed from photos of the original sheet. */
export const FIRST_SEASON = 2021;

/**
 * Amendment #23: hiking counts from the 2027 season. Earlier hikes can't be logged,
 * and Strava hikes before then are skipped (see lib/strava/mapper.ts).
 */
export const HIKING_FIRST_SEASON = 2027;
export const HIKING_RULE_SUMMARY =
  "Amendment #23: you must carry your own backpack with overnight gear (shelter, sleeping system, food, and water).";

/** Chart / badge colors per activity type. */
export const ACTIVITY_TYPE_COLORS: Record<ActivityType, string> = {
  ride: "#3B82F6",
  run: "#22C55E",
  swimming: "#06B6D4",
  weight_training: "#F59E0B",
  hiking: "#A16207",
};
