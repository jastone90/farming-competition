/**
 * Reconstructed 2021 season: the data file itself, and the idempotent backfill
 * that adds it to any database on server start (lib/db/season-2021.ts).
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createTestDb, type TestDb } from "../helpers/test-db";
import { addSeason2021 } from "@/lib/db/season-2021";
import data from "@/lib/db/data/season-2021.json";

const NOW = "2026-12-06T00:00:00.000Z";
const NAMES = ["Alan", "Brian", "Martin", "Will"];

async function addUsers(t: TestDb, names = NAMES) {
  for (const name of names) {
    await t.client.execute({
      sql: "INSERT INTO users (name, pin, color, created_at) VALUES (?, '0000', '#000000', ?)",
      args: [name, NOW],
    });
  }
}

async function season2021(t: TestDb) {
  const r = await t.client.execute("SELECT id, raw_points FROM activities WHERE season = 2021 ORDER BY id");
  return r.rows.map((x) => ({ id: Number(x.id), points: Number(x.raw_points) }));
}

describe("season-2021.json", () => {
  it("scores every row with the 2022 rules (ride 1/mi + 1/300 per ft, run 4/mi + 4/300 per ft)", () => {
    for (const a of data.activities) {
      const w = a.type === "run" ? 4 : 1;
      expect(a.points).toBeCloseTo(w * (a.miles + a.elevation / 300), 2);
      expect(a.breakdown.base.points + (a.breakdown.elevation?.points ?? 0)).toBeCloseTo(a.points, 2);
    }
  });

  it("matches the photographed Nov 30 totals table exactly", () => {
    const table: Record<string, [number, number, number]> = {
      Alan: [4053.64, 108501, 4425.81],
      Brian: [3228.62, 107848, 4511.09],
      Martin: [1129.4, 31094, 3937.55],
      Will: [2997.42, 66330, 3847.26],
    };
    for (const [name, [miles, elev, points]] of Object.entries(table)) {
      const rows = data.activities.filter((a) => a.user === name && a.date <= "2021-11-30");
      expect(rows.reduce((s, a) => s + a.miles, 0)).toBeCloseTo(miles, 2);
      expect(rows.reduce((s, a) => s + a.elevation, 0)).toBe(elev);
      expect(rows.reduce((s, a) => s + a.points, 0)).toBeCloseTo(points, 2);
    }
  });

  it("stays inside the 2021 season", () => {
    for (const a of data.activities) {
      expect(a.date >= data.season.startDate && a.date <= data.season.endDate).toBe(true);
    }
  });
});

describe("addSeason2021", () => {
  let t: TestDb;
  beforeEach(async () => {
    t = createTestDb();
    await t.setup();
  });
  afterEach(() => t.close());

  it("adds the season and every activity to a database without 2021", async () => {
    await addUsers(t);
    const r = await addSeason2021(t.client);
    expect(r).toEqual({ status: "inserted", activities: data.activities.length, replaced: 0 });
    expect((await season2021(t)).length).toBe(data.activities.length);
    const s = await t.client.execute("SELECT start_date, end_date FROM seasons WHERE year = 2021");
    expect(s.rows[0]).toMatchObject({ start_date: "2021-01-01", end_date: "2021-12-25" });
  });

  it("is a no-op on the second run: same rows, same ids", async () => {
    await addUsers(t);
    await addSeason2021(t.client);
    const before = await season2021(t);
    expect(await addSeason2021(t.client)).toEqual({ status: "up-to-date" });
    expect(await season2021(t)).toEqual(before);
  });

  it("matches users by name, whatever their ids", async () => {
    await addUsers(t, ["Zed", ...NAMES.slice().reverse()]);
    await addSeason2021(t.client);
    const r = await t.client.execute(`
      SELECT u.name, ROUND(SUM(a.raw_points), 2) AS pts FROM activities a JOIN users u ON u.id = a.user_id
      WHERE a.season = 2021 GROUP BY u.name ORDER BY u.name`);
    const expected = NAMES.map((n) =>
      Math.round(data.activities.filter((a) => a.user === n).reduce((s, a) => s + a.points, 0) * 100) / 100);
    expect(r.rows.map((x) => Number(x.pts))).toEqual(expected);
  });

  it("replaces an older reconstruction", async () => {
    await addUsers(t);
    await t.client.execute({
      sql: `INSERT INTO activities (user_id, source, title, type, distance_miles, raw_points, modified_points,
              point_breakdown, activity_date, season, created_at)
            VALUES (1, 'manual', 'Ride', 'ride', 10, 10, 10, ?, '2021-06-01', 2021, ?)`,
      args: [JSON.stringify({ base: { label: data.label, points: 10 } }), NOW],
    });
    const r = await addSeason2021(t.client);
    expect(r).toEqual({ status: "inserted", activities: data.activities.length, replaced: 1 });
    expect((await season2021(t)).length).toBe(data.activities.length);
  });

  it("leaves real 2021 data alone", async () => {
    await addUsers(t);
    await t.client.execute({
      sql: `INSERT INTO activities (user_id, source, title, type, distance_miles, raw_points, modified_points,
              point_breakdown, activity_date, season, created_at)
            VALUES (1, 'manual', 'Ride', 'ride', 10, 10, 10, '{}', '2021-06-01', 2021, ?)`,
      args: [NOW],
    });
    expect((await addSeason2021(t.client)).status).toBe("skipped");
    expect((await season2021(t)).length).toBe(1);
  });

  it("writes nothing when a user is missing", async () => {
    await addUsers(t, ["Alan", "Brian", "Martin"]);
    const r = await addSeason2021(t.client);
    expect(r).toEqual({ status: "skipped", reason: "users not found: Will" });
    expect((await season2021(t)).length).toBe(0);
    expect((await t.client.execute("SELECT 1 FROM seasons WHERE year = 2021")).rows.length).toBe(0);
  });
});
