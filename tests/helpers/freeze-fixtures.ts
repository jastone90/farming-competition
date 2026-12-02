/**
 * Shared fixtures for the sealed December / Reveal Room tests.
 *
 * Brian's December ride (777.77 SFUs, "SECRET-BRIAN-DECEMBER", 123.4 mi) is the
 * sentinel: no route may return it to anyone but Brian until 2026 is revealed.
 */
import type { Client } from "@libsql/client";

export const ALAN = { id: 1, name: "Alan", color: "#ef4444", stravaAthleteId: null };
export const BRIAN = { id: 2, name: "Brian", color: "#3b82f6", stravaAthleteId: null };
export const MARTIN = { id: 3, name: "Martin", color: "#22c55e", stravaAthleteId: null };
export const WILL = { id: 4, name: "Will", color: "#a855f7", stravaAthleteId: null };
export const NEWBIE = { id: 5, name: "Newbie", color: "#000000", stravaAthleteId: null };

export const SECRET_TITLE = "SECRET-BRIAN-DECEMBER";
export const SECRET_POINTS = 777.77;
/** Strings that would give Brian's December away if they showed up in a response. */
export const SECRET_STRINGS = [SECRET_TITLE, "777.77", "797.77", "123.4"];

export async function seedSealedDecember(client: Client) {
  await client.executeMultiple(`
    DELETE FROM reveal_ready; DELETE FROM audit_log; DELETE FROM activities;
    DELETE FROM seasons; DELETE FROM users;
  `);

  const created = "2026-01-01T00:00:00.000Z";
  for (const u of [ALAN, BRIAN, MARTIN, WILL, NEWBIE]) {
    await client.execute({
      sql: "INSERT INTO users (id, name, pin, color, created_at) VALUES (?, ?, '1234', ?, ?)",
      args: [u.id, u.name, u.color, created],
    });
  }

  await client.execute(
    "INSERT INTO seasons (year, start_date, end_date, is_active) VALUES (2025, '2025-01-01', '2025-12-25', 0), (2026, '2026-01-01', '2026-12-25', 1)"
  );

  const acts: [number, string, string, number, number | null][] = [
    // userId, date, title, points, miles
    [ALAN.id, "2026-11-20", "Alan November Run", 10, 2.5],
    [ALAN.id, "2026-12-12", "Alan December Run", 33.33, 8.3],
    [BRIAN.id, "2026-11-25", "Brian November Ride", 20, 20],
    [BRIAN.id, "2026-12-10", SECRET_TITLE, SECRET_POINTS, 123.4],
    [MARTIN.id, "2025-12-20", "Martin 2025 December Ride", 5, 5],
    [MARTIN.id, "2026-11-01", "Martin November Ride", 15, 15],
    [WILL.id, "2026-11-02", "Will November Walk", 1, 0.25],
  ];
  for (const [userId, date, title, points, miles] of acts) {
    await client.execute({
      sql: `INSERT INTO activities (user_id, source, title, type, distance_miles, raw_points, modified_points,
              activity_date, season, created_at)
            VALUES (?, 'manual', ?, 'ride', ?, ?, ?, ?, ?, ?)`,
      args: [userId, title, miles, points, points, date, Number(date.slice(0, 4)), created],
    });
  }

  // Audit entries that would leak Brian's December
  await client.execute({
    sql: `INSERT INTO audit_log (user_id, action, entity_type, entity_id, metadata, created_at)
          VALUES (?, 'activity_create', 'activity', 4, ?, '2026-12-10T15:00:00.000Z'),
                 (?, 'strava_sync', 'activity', NULL, ?, '2026-12-11T06:00:00.000Z'),
                 (?, 'activity_create', 'activity', 3, ?, '2026-11-25T15:00:00.000Z')`,
    args: [
      BRIAN.id,
      JSON.stringify({ title: SECRET_TITLE, type: "ride", activityDate: "2026-12-10", points: SECRET_POINTS }),
      BRIAN.id,
      JSON.stringify({ imported: 1, skipped: 0, totalPoints: SECRET_POINTS, triggeredBy: "scheduled" }),
      BRIAN.id,
      JSON.stringify({ title: "Brian November Ride", type: "ride", activityDate: "2026-11-25", points: 20 }),
    ],
  });
}

export async function revealSeasonDirectly(client: Client, season: number) {
  await client.execute({
    sql: "UPDATE seasons SET revealed_at = '2026-12-31T21:00:00.000Z' WHERE year = ?",
    args: [season],
  });
}
