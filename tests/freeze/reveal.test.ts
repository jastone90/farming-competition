/**
 * Reveal Room: Ready / Reveal rules, the season lock, and the show data.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ALAN, BRIAN, MARTIN, WILL, NEWBIE, SECRET_TITLE, SECRET_POINTS, seedSealedDecember } from "../helpers/freeze-fixtures";

const h = vi.hoisted(() => ({ viewer: null as null | { id: number; name: string; color: string; stravaAthleteId: null } }));

vi.mock("@/lib/db", async () => {
  const { createTestDb } = await import("../helpers/test-db");
  const t = createTestDb();
  await t.setup();
  return { db: t.db, client: t.client };
});
vi.mock("@/lib/auth", () => ({ getSession: async () => h.viewer }));

import { client } from "@/lib/db";
import { getRevealSeason, getRevealStatus, getShowData, revealSeason, setReady } from "@/lib/reveal";
import { GET as getStatus, POST as pressReveal } from "@/app/api/reveal/route";
import { POST as pressReady } from "@/app/api/reveal/ready/route";
import { GET as getShow } from "@/app/api/reveal/show/route";
import { POST as createActivity } from "@/app/api/activities/route";
import { DELETE as deleteActivity } from "@/app/api/activities/[id]/route";

const PARTICIPANTS = [ALAN, BRIAN, MARTIN, WILL];
const req = (path: string, body?: unknown) =>
  new Request(`http://localhost:3000${path}`, body === undefined ? {} : { method: "POST", body: JSON.stringify(body) });

async function everyoneReady() {
  for (const u of PARTICIPANTS) expect(await setReady(2026, u.id, true)).toEqual({ ok: true });
}

beforeEach(async () => {
  await seedSealedDecember(client);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 31, 20, 0, 0)); // New Year's Eve
});

afterEach(() => {
  vi.useRealTimers();
  h.viewer = null;
});

describe("which season the Reveal Room is about", () => {
  it("is this year from Dec 1, otherwise last year", () => {
    expect(getRevealSeason(new Date(2026, 10, 30))).toBe(2025);
    expect(getRevealSeason(new Date(2026, 11, 1))).toBe(2026);
    expect(getRevealSeason(new Date(2027, 0, 2))).toBe(2026);
  });
});

describe("Ready", () => {
  it("is closed before Dec 26", async () => {
    vi.setSystemTime(new Date(2026, 11, 25, 23, 0, 0));
    const result = await setReady(2026, ALAN.id, true);
    expect(result).toMatchObject({ ok: false, status: 403 });
  });

  it("only counts people who competed this season", async () => {
    const status = await getRevealStatus(2026, NEWBIE.id);
    expect(status.participants.map((p) => p.name)).toEqual(["Alan", "Brian", "Martin", "Will"]);
    expect(await setReady(2026, NEWBIE.id, true)).toMatchObject({ ok: false, status: 403 });
  });

  it("can be pressed and un-pressed", async () => {
    await setReady(2026, ALAN.id, true);
    await setReady(2026, ALAN.id, true); // double tap is harmless
    expect((await getRevealStatus(2026, ALAN.id)).readyCount).toBe(1);
    await setReady(2026, ALAN.id, false);
    expect((await getRevealStatus(2026, ALAN.id)).readyCount).toBe(0);
  });
});

describe("Reveal", () => {
  it("needs every participant to be ready", async () => {
    for (const u of [ALAN, BRIAN, MARTIN]) await setReady(2026, u.id, true);
    const result = await revealSeason(2026, ALAN.id);
    expect(result).toMatchObject({ ok: false, status: 403 });
    expect((result as { error: string }).error).toContain("3 of 4");
  });

  it("works once everyone is ready, and only once", async () => {
    await everyoneReady();
    expect(await revealSeason(2026, WILL.id)).toEqual({ ok: true });
    const status = await getRevealStatus(2026, ALAN.id);
    expect(status.revealed).toBe(true);
    expect(status.revealedAt).toBe(new Date(2026, 11, 31, 20, 0, 0).toISOString());
    expect(await revealSeason(2026, ALAN.id)).toMatchObject({ ok: false, status: 409 });
    expect(await setReady(2026, ALAN.id, false)).toMatchObject({ ok: false, status: 409 });
  });

  it("creates the season row if it doesn't exist yet", async () => {
    await client.execute("DELETE FROM seasons WHERE year = 2026");
    await everyoneReady();
    expect(await revealSeason(2026, ALAN.id)).toEqual({ ok: true });
    expect((await getRevealStatus(2026, null)).revealed).toBe(true);
  });

  it("lists past reveals: only revealed seasons with data, newest first", async () => {
    expect((await getRevealStatus(2026, null)).revealedSeasons).toEqual([2025]); // 2026 still sealed
    await everyoneReady();
    await revealSeason(2026, ALAN.id);
    expect((await getRevealStatus(2026, null)).revealedSeasons).toEqual([2026, 2025]);
  });

  it("goes through the API: login required, then Ready, then Reveal", async () => {
    expect((await pressReady(req("/api/reveal/ready?season=2026", { ready: true }))).status).toBe(401);

    for (const u of PARTICIPANTS) {
      h.viewer = u;
      expect((await pressReady(req("/api/reveal/ready?season=2026", { ready: true }))).status).toBe(200);
    }
    h.viewer = BRIAN;
    const before = await (await getStatus(req("/api/reveal?season=2026"))).json();
    expect(before).toMatchObject({ allReady: true, revealed: false, viewer: { id: BRIAN.id, ready: true } });

    expect((await pressReveal(req("/api/reveal?season=2026", {}))).status).toBe(200);
    const audit = await client.execute("SELECT action FROM audit_log WHERE action IN ('reveal_ready', 'season_reveal')");
    expect(audit.rows.filter((r) => r.action === "season_reveal")).toHaveLength(1);
  });
});

describe("season lock after the reveal", () => {
  async function reveal() {
    await everyoneReady();
    await revealSeason(2026, ALAN.id);
  }

  it("before the reveal, a late December entry is still allowed", async () => {
    h.viewer = ALAN;
    const res = await createActivity(req("/api/activities", { type: "run", distanceMiles: 3, activityDate: "2026-12-20" }));
    expect(res.status).toBe(200);
  });

  it("after the reveal, nothing can be added to the season", async () => {
    await reveal();
    h.viewer = ALAN;
    const res = await createActivity(req("/api/activities", { type: "run", distanceMiles: 3, activityDate: "2026-12-20" }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toContain("locked");
  });

  it("after the reveal, nothing can be deleted from the season", async () => {
    await reveal();
    h.viewer = ALAN;
    const row = await client.execute("SELECT id FROM activities WHERE user_id = 1 AND activity_date = '2026-12-12'");
    const res = await deleteActivity(req(`/api/activities/${row.rows[0].id}`), {
      params: Promise.resolve({ id: String(row.rows[0].id) }),
    });
    expect(res.status).toBe(403);
  });

  it("past seasons are locked too", async () => {
    h.viewer = ALAN;
    const res = await createActivity(req("/api/activities", { type: "run", distanceMiles: 3, activityDate: "2025-06-01" }));
    expect(res.status).toBe(403);
  });
});

describe("the show", () => {
  it("is not available before the reveal", async () => {
    expect((await getShow(req("/api/reveal/show?season=2026"))).status).toBe(403);
  });

  it("has the whole year day by day, champion, last place, and the December Offender", async () => {
    await everyoneReady();
    await revealSeason(2026, ALAN.id);

    const show = await getShowData(2026);
    expect(show.days).toHaveLength(359); // Jan 1 to Dec 25
    expect(show.days[0]).toBe("2026-01-01");
    expect(show.days[show.days.length - 1]).toBe("2026-12-25");
    expect(show.decStartIndex).toBe(334);
    expect(show.days[show.decStartIndex]).toBe("2026-12-01");
    expect(show.championId).toBe(BRIAN.id);
    expect(show.lastPlaceId).toBe(WILL.id);
    expect(show.offenderId).toBe(BRIAN.id);

    const brian = show.farmers.find((f) => f.id === BRIAN.id)!;
    expect(brian.novemberTotal).toBe(20);
    expect(brian.daily[show.days.indexOf("2026-11-25")]).toBe(20);
    expect(brian.daily[show.decStartIndex + 9]).toBe(SECRET_POINTS); // Dec 10
    expect(brian.finalTotal).toBe(797.77);
    expect(brian.december).toMatchObject({ points: SECRET_POINTS, activityCount: 1, exhibitA: { title: SECRET_TITLE } });

    // Daily points add up to each farmer's final total
    for (const f of show.farmers) {
      expect(f.daily.reduce((a, b) => a + b, 0)).toBeCloseTo(f.finalTotal);
    }

    // Final order
    expect(show.farmers.map((f) => f.name)).toEqual(["Brian", "Alan", "Martin", "Will"]);
  });

  it("has no December Offender if nobody farmed in December", async () => {
    await client.execute("DELETE FROM activities WHERE activity_date >= '2026-12-01'");
    await client.execute("UPDATE seasons SET revealed_at = '2026-12-31T20:00:00.000Z' WHERE year = 2026");
    const show = await getShowData(2026);
    expect(show.offenderId).toBeNull();
  });

  it("puts points dated after Dec 25 (older seasons) on Dec 25, so the chart ends on the official total", async () => {
    await client.execute(
      `INSERT INTO activities (user_id, source, title, type, raw_points, modified_points, activity_date, season, created_at)
       VALUES (3, 'manual', 'Old-rules Dec 28 ride', 'ride', 4, 4, '2025-12-28', 2025, '2025-12-28')`
    );
    const show = await getShowData(2025);
    const martin = show.farmers.find((f) => f.id === MARTIN.id)!;
    expect(martin.finalTotal).toBe(9); // 5 on Dec 20 + 4 on Dec 28
    expect(martin.daily[show.days.length - 1]).toBe(4);
    expect(martin.daily.reduce((a, b) => a + b, 0)).toBe(martin.finalTotal);
  });
});
