/**
 * Season 2021 backfill.
 *
 * The 2021 data was lost; it was reconstructed from photos of the original
 * spreadsheet (totals table + "Total Points" chart) and lives in
 * data/season-2021.json. Every row carries data.label in its point breakdown.
 *
 * addSeason2021() is idempotent and safe to run on every server start:
 *   - 2021 already matches the file          -> no-op
 *   - no 2021 rows, or an older reconstruction -> (re)written in one transaction
 *   - 2021 has rows that are NOT a reconstruction (real data) -> left alone
 *   - a user named in the file is missing     -> nothing written
 * Users are matched by name, not id, so it works on any copy of the database.
 */
import type { Client, InStatement } from "@libsql/client";
import data from "./data/season-2021.json";

export type Season2021Result =
  | { status: "inserted"; activities: number; replaced: number }
  | { status: "up-to-date" }
  | { status: "skipped"; reason: string };

const LABEL_MATCH = `%${data.label}%`;

async function hasTable(client: Client, name: string) {
  const r = await client.execute({ sql: "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", args: [name] });
  return r.rows.length > 0;
}

/** One comparable string per activity: who, when, what, and the numbers. */
function key(userId: number, date: string, type: string, miles: number, elevation: number, points: number) {
  return `${userId}|${date}|${type}|${miles}|${elevation}|${points}`;
}

export async function addSeason2021(client: Client): Promise<Season2021Result> {
  const year = data.season.year;
  for (const t of ["users", "seasons", "activities"]) {
    if (!(await hasTable(client, t))) return { status: "skipped", reason: `no ${t} table` };
  }

  const users = await client.execute("SELECT id, name FROM users");
  const idByName = new Map(users.rows.map((r) => [String(r.name), Number(r.id)]));
  const missing = [...new Set(data.activities.map((a) => a.user))].filter((n) => !idByName.has(n));
  if (missing.length > 0) return { status: "skipped", reason: `users not found: ${missing.join(", ")}` };

  const existing = await client.execute({
    sql: `SELECT user_id, activity_date, type, distance_miles, elevation_gain_feet, raw_points,
                 point_breakdown LIKE ? AS is_reconstruction
          FROM activities WHERE season = ?`,
    args: [LABEL_MATCH, year],
  });
  const real = existing.rows.filter((r) => !Number(r.is_reconstruction)).length;
  if (real > 0) return { status: "skipped", reason: `${real} non-reconstructed ${year} activities already present` };

  const want = data.activities
    .map((a) => key(idByName.get(a.user)!, a.date, a.type, a.miles, a.elevation, a.points))
    .sort();
  const have = existing.rows
    .map((r) => key(Number(r.user_id), String(r.activity_date), String(r.type), Number(r.distance_miles),
                    Number(r.elevation_gain_feet), Number(r.raw_points)))
    .sort();
  const addSeason: InStatement = {
    sql: "INSERT OR IGNORE INTO seasons (year, start_date, end_date, is_active) VALUES (?, ?, ?, 0)",
    args: [year, data.season.startDate, data.season.endDate],
  };
  if (want.length === have.length && want.every((k, i) => k === have[i])) {
    await client.execute(addSeason);  // activities match; only the season row could be missing
    return { status: "up-to-date" };
  }

  const now = new Date().toISOString();
  const stmts: InStatement[] = [
    addSeason,
    { sql: "DELETE FROM activities WHERE season = ? AND point_breakdown LIKE ?", args: [year, LABEL_MATCH] },
    ...data.activities.map((a) => ({
      sql: `INSERT INTO activities (user_id, source, title, type, is_indoor, distance_miles, elevation_gain_feet,
              raw_points, modified_points, point_breakdown, activity_date, season, created_at)
            VALUES (?, 'manual', ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [idByName.get(a.user)!, a.title, a.type, a.miles, a.elevation, a.points, a.points,
             JSON.stringify(a.breakdown), a.date, year, now],
    })),
  ];
  await client.batch(stmts, "write");  // one transaction: all of it or none of it
  return { status: "inserted", activities: data.activities.length, replaced: existing.rows.length };
}

export function describeSeason2021Result(r: Season2021Result): string {
  switch (r.status) {
    case "inserted":
      return `Added ${r.activities} reconstructed 2021 activities` + (r.replaced ? ` (replaced ${r.replaced} older ones)` : "");
    case "up-to-date":
      return "2021 season already up to date";
    case "skipped":
      return `2021 season not added: ${r.reason}`;
  }
}
