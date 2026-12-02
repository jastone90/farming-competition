/**
 * Reveal Room: ends a season's sealed December (see lib/freeze.ts).
 *
 * 1. Voting opens Dec 26: each participant logs in and votes Ready (they can take it back),
 *    so the group agrees on when to reveal.
 * 2. Once every participant has voted Ready, anyone logged in can press Reveal.
 * 3. Reveal sets seasons.revealed_at: everyone's December becomes visible and
 *    the season is locked against further changes.
 *
 * A participant is anyone with at least one activity in the season, so an
 * account that never competed can't hold up the reveal.
 */
import { and, eq, sql } from "drizzle-orm";
import { db as defaultDb } from "@/lib/db";
import { activities, revealReady, seasons, users } from "@/lib/db/schema";
import {
  freezeStartDate,
  frozenThroughDate,
  getFreezeContext,
  localToday,
  revealOpensDate,
} from "@/lib/freeze";

type Db = typeof defaultDb;

/** The season the Reveal Room is about: this year from Dec 1, otherwise last year. */
export function getRevealSeason(now: Date = new Date()): number {
  const year = now.getFullYear();
  return localToday(now) >= freezeStartDate(year) ? year : year - 1;
}

export async function getParticipants(season: number, db: Db = defaultDb) {
  return db
    .selectDistinct({ id: users.id, name: users.name, color: users.color })
    .from(users)
    .innerJoin(activities, eq(activities.userId, users.id))
    .where(eq(activities.season, season))
    .orderBy(users.name);
}

export async function getRevealStatus(
  season: number,
  viewerId: number | null,
  db: Db = defaultDb,
  now: Date = new Date()
) {
  const ctx = await getFreezeContext(db, now);
  const [participants, readyRows, seasonRow, seasonsWithData] = await Promise.all([
    getParticipants(season, db),
    db.select({ userId: revealReady.userId }).from(revealReady).where(eq(revealReady.season, season)),
    db.select({ revealedAt: seasons.revealedAt }).from(seasons).where(eq(seasons.year, season)).get(),
    db.selectDistinct({ season: activities.season }).from(activities),
  ]);
  const readyIds = new Set(readyRows.map((r) => r.userId));
  const revealed = ctx.isRevealed(season);
  const readyOpen = !revealed && ctx.today >= revealOpensDate(season);
  const withReady = participants.map((p) => ({ ...p, ready: readyIds.has(p.id) }));
  const readyCount = withReady.filter((p) => p.ready).length;
  const viewerEntry = viewerId == null ? undefined : withReady.find((p) => p.id === viewerId);

  return {
    season,
    today: ctx.today,
    frozenThrough: frozenThroughDate(season),
    revealOpensOn: revealOpensDate(season),
    freezeActive: ctx.isFrozen(season),
    readyOpen,
    revealed,
    revealedAt: seasonRow?.revealedAt ?? null,
    participants: withReady,
    readyCount,
    allReady: withReady.length > 0 && readyCount === withReady.length,
    viewer:
      viewerId == null
        ? null
        : { id: viewerId, isParticipant: viewerEntry !== undefined, ready: viewerEntry?.ready ?? false },
    /** Every revealed season with data, newest first, for the "Past reveals" links */
    revealedSeasons: seasonsWithData
      .map((r) => r.season)
      .filter((s) => ctx.isRevealed(s))
      .sort((a, b) => b - a),
  };
}

type ActionResult = { ok: true } | { ok: false; status: number; error: string };

export async function setReady(
  season: number,
  userId: number,
  ready: boolean,
  db: Db = defaultDb,
  now: Date = new Date()
): Promise<ActionResult> {
  const status = await getRevealStatus(season, userId, db, now);
  if (status.revealed) return { ok: false, status: 409, error: `The ${season} season has already been revealed.` };
  if (!status.readyOpen) return { ok: false, status: 403, error: `Voting for the ${season} reveal opens December 26th.` };
  if (!status.viewer?.isParticipant) {
    return { ok: false, status: 403, error: `Only farmers who competed in ${season} can vote.` };
  }

  if (ready) {
    await db
      .insert(revealReady)
      .values({ season, userId, readyAt: now.toISOString() })
      .onConflictDoNothing();
  } else {
    await db.delete(revealReady).where(and(eq(revealReady.season, season), eq(revealReady.userId, userId)));
  }
  return { ok: true };
}

export async function revealSeason(
  season: number,
  userId: number,
  db: Db = defaultDb,
  now: Date = new Date()
): Promise<ActionResult> {
  const status = await getRevealStatus(season, userId, db, now);
  if (status.revealed) return { ok: false, status: 409, error: `The ${season} season has already been revealed.` };
  if (!status.readyOpen) return { ok: false, status: 403, error: `Voting for the ${season} reveal opens December 26th.` };
  if (!status.allReady) {
    return {
      ok: false,
      status: 403,
      error: `Everyone has to vote Ready first (${status.readyCount} of ${status.participants.length} have).`,
    };
  }

  const revealedAt = now.toISOString();
  const existing = await db.select({ year: seasons.year }).from(seasons).where(eq(seasons.year, season)).get();
  if (existing) {
    // The IS NULL guard makes two simultaneous presses harmless
    await db
      .update(seasons)
      .set({ revealedAt })
      .where(and(eq(seasons.year, season), sql`${seasons.revealedAt} IS NULL`));
  } else {
    await db
      .insert(seasons)
      .values({ year: season, startDate: `${season}-01-01`, endDate: `${season}-12-25`, revealedAt })
      .onConflictDoNothing();
  }
  return { ok: true };
}

/** Everything the reveal show needs. Only call for a revealed season. */
export async function getShowData(season: number, db: Db = defaultDb) {
  const participants = await getParticipants(season, db);
  const rows = await db
    .select({
      userId: activities.userId,
      date: activities.activityDate,
      title: activities.title,
      type: activities.type,
      points: activities.modifiedPoints,
    })
    .from(activities)
    .where(eq(activities.season, season));

  const decStart = freezeStartDate(season);
  // Every day of the competition, Jan 1 to Dec 25 (the year recap plays all of them)
  const days: string[] = [];
  for (let d = new Date(season, 0, 1); d <= new Date(season, 11, 25); d.setDate(d.getDate() + 1)) {
    days.push(localToday(d));
  }
  const decStartIndex = days.indexOf(decStart);
  const dayIndex = new Map(days.map((d, i) => [d, i]));
  const lastDay = days.length - 1;
  // Older seasons (before the Dec 26-31 zero-points rule) have points dated after Dec 25.
  // They count in the official totals, so they land on Dec 25 and the chart ends on the right number.
  const indexFor = (date: string) => dayIndex.get(date) ?? (date > days[lastDay] ? lastDay : undefined);

  const round = (n: number) => Math.round(n * 100) / 100;
  const farmers = participants.map((p) => {
    const mine = rows.filter((r) => r.userId === p.id);
    const december = mine.filter((r) => r.date >= decStart);
    const daily = new Array(days.length).fill(0);
    for (const r of mine) {
      const i = indexFor(r.date);
      if (i !== undefined) daily[i] += r.points;
    }
    const exhibitA = december.reduce<(typeof december)[number] | null>(
      (best, r) => (!best || r.points > best.points ? r : best),
      null
    );
    return {
      id: p.id,
      name: p.name,
      color: p.color,
      novemberTotal: round(mine.filter((r) => r.date < decStart).reduce((s, r) => s + r.points, 0)),
      daily: daily.map(round),
      finalTotal: round(mine.reduce((s, r) => s + r.points, 0)),
      december: {
        points: round(december.reduce((s, r) => s + r.points, 0)),
        activityCount: december.length,
        exhibitA: exhibitA
          ? { title: exhibitA.title, type: exhibitA.type, date: exhibitA.date, points: round(exhibitA.points) }
          : null,
      },
    };
  });

  farmers.sort((a, b) => b.finalTotal - a.finalTotal);
  const offender = farmers.reduce<(typeof farmers)[number] | null>(
    (worst, f) => (f.december.points > 0 && (!worst || f.december.points > worst.december.points) ? f : worst),
    null
  );

  return {
    season,
    days,
    decStartIndex,
    farmers,
    championId: farmers[0]?.id ?? null,
    lastPlaceId: farmers.length > 1 ? farmers[farmers.length - 1].id : null,
    offenderId: offender?.id ?? null,
  };
}
