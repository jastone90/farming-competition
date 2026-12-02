/**
 * Sealed December.
 *
 * From Dec 1 until a season is revealed, each farmer sees only their OWN
 * activities dated Dec 1 or later. Everyone else is frozen at Nov 30.
 * The season is revealed in the Reveal Room once every participant has
 * pressed Ready and someone presses Reveal (see lib/reveal.ts).
 * Revealing also locks the season: no activities can be added, changed,
 * or deleted for it afterwards.
 *
 * Enforcement is server-side. Every query that reads activities must AND in
 * `visibleTo(viewerId)` (lists that may include the viewer's own data) or
 * `publiclyVisible()` (records, totals, and anything shared). Hiding data in
 * the UI alone is not enough, because the API is public.
 *
 * Seasons before FIRST_SEALED_SEASON predate this rule and always count as revealed.
 */
import { sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { db as defaultDb } from "@/lib/db";
import { activities, seasons } from "@/lib/db/schema";

export const FIRST_SEALED_SEASON = 2026;

type Db = typeof defaultDb;

/** First day that is hidden from other farmers. */
export function freezeStartDate(season: number): string {
  return `${season}-12-01`;
}

/** Last day other farmers' totals are shown for. */
export function frozenThroughDate(season: number): string {
  return `${season}-11-30`;
}

/** First day the Reveal Room accepts Ready presses (the day after the competition ends). */
export function revealOpensDate(season: number): string {
  return `${season}-12-26`;
}

/** Today as YYYY-MM-DD in the server's local time zone. */
export function localToday(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function seasonLockedMessage(season: number): string {
  return `The ${season} season has been revealed and is locked. No more changes.`;
}

/** SQL: is the season given by `seasonExpr` revealed? */
export function seasonRevealedSql(seasonExpr: SQLWrapper): SQL {
  return sql`(${seasonExpr} < ${FIRST_SEALED_SEASON} OR ${seasonExpr} IN (SELECT ${seasons.year} FROM ${seasons} WHERE ${seasons.revealedAt} IS NOT NULL))`;
}

/** SQL: activities anyone may see (before Dec 1, or in a revealed season). */
export function publiclyVisible(): SQL {
  return sql`(${activities.activityDate} < (${activities.season} || '-12-01') OR ${seasonRevealedSql(activities.season)})`;
}

/** SQL: activities this viewer may see (public ones plus all of their own). */
export function visibleTo(viewerId: number | null | undefined): SQL {
  if (viewerId == null) return publiclyVisible();
  return sql`(${publiclyVisible()} OR ${activities.userId} = ${viewerId})`;
}

export interface FreezeContext {
  today: string;
  isRevealed(season: number): boolean;
  /** True when other farmers' December for this season is currently hidden. */
  isFrozen(season: number): boolean;
}

/** One small query; use when a route needs to ask about several seasons. */
export async function getFreezeContext(
  db: Db = defaultDb,
  now: Date = new Date()
): Promise<FreezeContext> {
  const rows = await db
    .select({ year: seasons.year })
    .from(seasons)
    .where(sql`${seasons.revealedAt} IS NOT NULL`);
  const revealed = new Set(rows.map((r) => r.year));
  const today = localToday(now);
  const isRevealed = (season: number) => season < FIRST_SEALED_SEASON || revealed.has(season);
  return {
    today,
    isRevealed,
    isFrozen: (season: number) => today >= freezeStartDate(season) && !isRevealed(season),
  };
}

export async function isSeasonRevealed(season: number, db: Db = defaultDb): Promise<boolean> {
  return (await getFreezeContext(db)).isRevealed(season);
}

/** True if any activity is currently hidden from someone. Used to block the full DB export. */
export async function hasHiddenActivities(db: Db = defaultDb): Promise<boolean> {
  const row = await db
    .select({ id: activities.id })
    .from(activities)
    .where(sql`NOT ${publiclyVisible()}`)
    .limit(1)
    .get();
  return row !== undefined;
}
