/**
 * Sealed December: no route may show another farmer's Dec 1+ activity until
 * the season is revealed. Runs every real GET route handler against an
 * in-memory database, as different viewers, at different dates.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  ALAN,
  BRIAN,
  SECRET_STRINGS,
  SECRET_TITLE,
  seedSealedDecember,
  revealSeasonDirectly,
} from "../helpers/freeze-fixtures";

const h = vi.hoisted(() => ({ viewer: null as null | { id: number; name: string; color: string; stravaAthleteId: null } }));

vi.mock("@/lib/db", async () => {
  const { createTestDb } = await import("../helpers/test-db");
  const t = createTestDb();
  await t.setup();
  return { db: t.db, client: t.client };
});
vi.mock("@/lib/auth", () => ({ getSession: async () => h.viewer }));

import { client } from "@/lib/db";
import { GET as getActivities } from "@/app/api/activities/route";
import { GET as getBreakdown } from "@/app/api/activities/breakdown/route";
import { GET as getFarmerOfMonth } from "@/app/api/activities/farmer-of-month/route";
import { GET as getLeaderboard } from "@/app/api/leaderboard/route";
import { GET as getCumulative } from "@/app/api/leaderboard/cumulative/route";
import { GET as getHistory } from "@/app/api/leaderboard/history/route";
import { GET as getRecords } from "@/app/api/leaderboard/records/route";
import { GET as getProfile } from "@/app/api/profile/[userId]/route";
import { GET as getAudit } from "@/app/api/audit/route";
import { GET as getExport } from "@/app/api/export/db/route";
import { GET as getShow } from "@/app/api/reveal/show/route";

const req = (path: string) => new Request(`http://localhost:3000${path}`);
const profileParams = (id: number) => ({ params: Promise.resolve({ userId: String(id) }) });

/** Every read route, called the way the UI calls it. */
async function callAllReadRoutes() {
  const calls: [string, () => Promise<Response>][] = [
    ["activities", () => getActivities(req("/api/activities"))],
    ["activities?season", () => getActivities(req("/api/activities?season=2026"))],
    ["activities?userId=brian", () => getActivities(req(`/api/activities?userId=${BRIAN.id}`))],
    ["breakdown", () => getBreakdown()],
    ["farmer-of-month", () => getFarmerOfMonth()],
    ["leaderboard", () => getLeaderboard(req("/api/leaderboard?season=2026"))],
    ["cumulative", () => getCumulative(req("/api/leaderboard/cumulative?season=2026"))],
    ["history", () => getHistory()],
    ["records", () => getRecords()],
    ["profile brian", () => getProfile(req(`/api/profile/${BRIAN.id}?season=2026`), profileParams(BRIAN.id))],
    ["profile alan", () => getProfile(req(`/api/profile/${ALAN.id}?season=2026`), profileParams(ALAN.id))],
    ["audit", () => getAudit(req("/api/audit"))],
    ["audit?userId=brian", () => getAudit(req(`/api/audit?userId=${BRIAN.id}`))],
  ];
  const out: Record<string, unknown> = {};
  for (const [name, call] of calls) {
    const res = await call();
    expect(res.status, name).toBe(200);
    out[name] = await res.json();
  }
  return out;
}

/** Catches sums that include the secret too (all legit numbers here are < 700 or years). */
function suspiciousNumbers(value: unknown, path = "", found: string[] = []): string[] {
  if (typeof value === "number" && value >= 700 && value < 2000) found.push(`${path}=${value}`);
  else if (Array.isArray(value)) value.forEach((v, i) => suspiciousNumbers(v, `${path}[${i}]`, found));
  else if (value && typeof value === "object")
    for (const [k, v] of Object.entries(value)) suspiciousNumbers(v, `${path}.${k}`, found);
  return found;
}

function expectNoSecrets(responses: Record<string, unknown>) {
  for (const [name, body] of Object.entries(responses)) {
    const text = JSON.stringify(body);
    for (const secret of SECRET_STRINGS) {
      expect(text.includes(secret), `${name} leaked "${secret}"`).toBe(false);
    }
    expect(suspiciousNumbers(body), `${name} leaked a total`).toEqual([]);
  }
}

beforeEach(async () => {
  await seedSealedDecember(client);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 15, 12, 0, 0)); // Dec 15, 2026
});

afterEach(() => {
  vi.useRealTimers();
  h.viewer = null;
});

describe("sealed December, Dec 15 2026 (2026 not revealed)", () => {
  it("no read route leaks Brian's December to Alan", async () => {
    h.viewer = ALAN;
    expectNoSecrets(await callAllReadRoutes());
  });

  it("no read route leaks Brian's December to someone logged out", async () => {
    h.viewer = null;
    expectNoSecrets(await callAllReadRoutes());
  });

  it("Brian still sees his own December activity", async () => {
    h.viewer = BRIAN;
    const res = await getActivities(req(`/api/activities?userId=${BRIAN.id}`));
    const titles = (await res.json()).map((a: { title: string }) => a.title);
    expect(titles).toContain(SECRET_TITLE);
  });

  it("Alan sees his own December activity and his live total", async () => {
    h.viewer = ALAN;
    const acts = await (await getActivities(req("/api/activities?season=2026"))).json();
    expect(acts.map((a: { title: string }) => a.title)).toContain("Alan December Run");

    const profile = await (await getProfile(req(`/api/profile/${ALAN.id}`), profileParams(ALAN.id))).json();
    expect(profile.allTime.totalPoints).toBeCloseTo(43.33);
    expect(profile.sealedDecember).toBe(false);
  });

  it("leaderboard ranks everyone on Nov 30 totals and shows Alan his December privately", async () => {
    h.viewer = ALAN;
    const body = await (await getLeaderboard(req("/api/leaderboard?season=2026"))).json();
    expect(body.freeze).toEqual({ active: true, frozenThrough: "2026-11-30" });

    const byName = Object.fromEntries(body.leaderboard.map((e: { name: string }) => [e.name, e]));
    expect(body.leaderboard[0].name).toBe("Brian"); // 20 vs Alan's 10 on Nov 30
    expect(byName.Brian.totalPoints).toBe(20);
    expect(byName.Brian.sealed).toBeUndefined();
    expect(byName.Alan.totalPoints).toBe(10);
    expect(byName.Alan.sealed).toMatchObject({ totalPoints: 33.33, activityCount: 1 });
  });

  it("cumulative chart stops other lines at Nov 30 but keeps Alan's going", async () => {
    h.viewer = ALAN;
    const body = await (await getCumulative(req("/api/leaderboard/cumulative?season=2026"))).json();
    expect(body.frozen).toBe(true);
    const row = (label: string) => body.data.find((d: { date: string }) => d.date === label);
    expect(row("Nov 30").Brian).toBe(20);
    expect(row("Dec 12").Brian).toBeNull();
    expect(row("Dec 12").Alan).toBeCloseTo(43.33);
  });

  it("someone else's profile is frozen at Nov 30 with no rank for 2026", async () => {
    h.viewer = ALAN;
    const body = await (await getProfile(req(`/api/profile/${BRIAN.id}`), profileParams(BRIAN.id))).json();
    expect(body.sealedDecember).toBe(true);
    expect(body.allTime.totalPoints).toBe(20);
    const s2026 = body.seasonSummaries.find((s: { season: number }) => s.season === 2026);
    expect(s2026.rank).toBeNull();
    expect(s2026.isChampion).toBe(false);
  });

  it("history hides the 2026 champion and December shamer", async () => {
    const body = await (await getHistory()).json();
    expect(body.champions.find((c: { year: number }) => c.year === 2026)).toMatchObject({ champion: null, sealed: true });
    expect(body.shameList.find((c: { year: number }) => c.year === 2026)).toMatchObject({ shamer: null, sealed: true });
  });

  it("past seasons are unaffected: Martin's 2025 December still counts", async () => {
    const records = await (await getRecords()).json();
    expect(records.biggestDecember).toMatchObject({ holder: "Martin", season: 2025, value: 5 });
  });

  it("audit log hides Brian's December entries from Alan but not from Brian", async () => {
    h.viewer = ALAN;
    const forAlan = await (await getAudit(req("/api/audit"))).json();
    expect(forAlan.map((e: { action: string }) => e.action)).toEqual(["activity_create"]); // only the Nov 25 one

    h.viewer = BRIAN;
    const forBrian = await (await getAudit(req("/api/audit"))).json();
    expect(forBrian).toHaveLength(3);
  });

  it("database export and the show are blocked", async () => {
    h.viewer = ALAN;
    expect((await getExport()).status).toBe(403);
    expect((await getShow(req("/api/reveal/show?season=2026"))).status).toBe(403);
  });
});

describe("sealed December edge dates", () => {
  it("before Dec 1 nothing is marked frozen", async () => {
    vi.setSystemTime(new Date(2026, 10, 28, 12, 0, 0)); // Nov 28
    await client.execute("DELETE FROM activities WHERE activity_date >= '2026-12-01'");
    h.viewer = ALAN;
    const body = await (await getLeaderboard(req("/api/leaderboard?season=2026"))).json();
    expect(body.freeze.active).toBe(false);
  });

  it("stays sealed into January if nobody has revealed yet", async () => {
    vi.setSystemTime(new Date(2027, 0, 3, 12, 0, 0)); // Jan 3, 2027
    h.viewer = ALAN;
    expectNoSecrets(await callAllReadRoutes());
    // December 2026 has no public data, so no Farmer of the Month yet
    expect(await (await getFarmerOfMonth()).json()).toBeNull();
  });
});

describe("after the reveal", () => {
  beforeEach(async () => {
    await revealSeasonDirectly(client, 2026);
    vi.setSystemTime(new Date(2026, 11, 31, 22, 0, 0));
    h.viewer = ALAN;
  });

  it("everyone's December is visible", async () => {
    const acts = await (await getActivities(req(`/api/activities?userId=${BRIAN.id}`))).json();
    expect(acts.map((a: { title: string }) => a.title)).toContain(SECRET_TITLE);

    const lb = await (await getLeaderboard(req("/api/leaderboard?season=2026"))).json();
    expect(lb.freeze.active).toBe(false);
    expect(lb.leaderboard[0]).toMatchObject({ name: "Brian", totalPoints: 797.77 });
  });

  it("the history shows the champion and the December shamer", async () => {
    const body = await (await getHistory()).json();
    expect(body.champions.find((c: { year: number }) => c.year === 2026).champion.name).toBe("Brian");
    expect(body.shameList.find((c: { year: number }) => c.year === 2026).shamer.name).toBe("Brian");
  });

  it("database export works again", async () => {
    // The export reads a real file; with an in-memory DB it can only get past the freeze check
    const res = await getExport();
    expect(res.status).not.toBe(403);
  });
});
