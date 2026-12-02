/**
 * Amendment #23: hiking scores 4 SFU/mile + 0.016667 SFU/ft of elevation, from 2027.
 * Covers the scoring, the startup database upgrade that adds the rules to live
 * databases, and the "not before 2027" check when logging by hand.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { scoringRules as configRules } from "@/lib/db/scoring-config";
import type { ActiveRule } from "@/lib/scoring/types";

const h = vi.hoisted(() => ({ viewer: null as null | { id: number; name: string; color: string; stravaAthleteId: null } }));

vi.mock("@/lib/db", async () => {
  const { createTestDb } = await import("../helpers/test-db");
  const t = createTestDb();
  await t.setup();
  return { db: t.db, client: t.client };
});
vi.mock("@/lib/auth", () => ({ getSession: async () => h.viewer }));

import { client, db } from "@/lib/db";
import { scoreActivity } from "@/lib/scoring/engine";
import { getActiveRulesForSeason } from "@/lib/scoring/active-rules";
import { addHikingRules } from "@/lib/db/migrate";
import { POST as createActivity } from "@/app/api/activities/route";

/** Rules from scoring-config.ts as they'd be active in a given season */
function configRulesFor(season: number): ActiveRule[] {
  return configRules
    .filter((r) => r.isActive && r.effectiveSeason <= season)
    .map((r) => ({ ruleType: r.ruleType, config: r.config }) as ActiveRule);
}

const hike = { type: "hiking" as const, isIndoor: false, distanceMiles: 8, elevationGainFeet: 2000 };

describe("hiking scoring", () => {
  it("is 4 SFU/mi + 0.016667 SFU/ft in 2027", () => {
    const result = scoreActivity({ ...hike, activityDate: "2027-06-01" }, configRulesFor(2027));
    expect(result.pointBreakdown.base.points).toBe(32);
    expect(result.pointBreakdown.elevation.points).toBeCloseTo(33.33);
    expect(result.rawPoints).toBeCloseTo(65.33);
  });

  it("scores nothing under 2026 rules", () => {
    expect(scoreActivity({ ...hike, activityDate: "2026-06-01" }, configRulesFor(2026)).rawPoints).toBe(0);
  });

  it("gets the kidz multiplier like everything else", () => {
    const result = scoreActivity({ ...hike, withChild: true, activityDate: "2027-06-01" }, configRulesFor(2027));
    expect(result.rawPoints).toBeCloseTo(65.33 * 2.5, 1);
  });

  it("doesn't change how runs and rides score", () => {
    const run = { type: "run" as const, isIndoor: false, distanceMiles: 5, elevationGainFeet: 1000, activityDate: "2027-06-01" };
    const ride = { ...run, type: "ride" as const };
    expect(scoreActivity(run, configRulesFor(2027)).rawPoints).toBe(scoreActivity(run, configRulesFor(2026)).rawPoints);
    expect(scoreActivity(ride, configRulesFor(2027)).rawPoints).toBe(scoreActivity(ride, configRulesFor(2026)).rawPoints);
  });
});

describe("adding the hiking rules to an existing database", () => {
  beforeEach(async () => {
    await client.executeMultiple(
      "DELETE FROM scoring_rules; DELETE FROM scoring_engine_versions; DELETE FROM amendments; DELETE FROM activities; DELETE FROM users;"
    );
    await client.execute("INSERT INTO users (id, name, pin, color, created_at) VALUES (1, 'Alan', '1234', '#f00', '2026-01-01')");
  });

  it("adds the two 2027 rules and engine 1.5 once, linked to Amendment #23", async () => {
    await client.execute(
      "INSERT INTO amendments (id, number, title, description, proposed_by_user_id, status, season, voting_opens_at, created_at) VALUES (40, 23, 'NEW ACTIVITY: HIKING', '...', 1, 'approved', 2026, '2026-11-01', '2026-11-01')"
    );
    await client.execute(
      "INSERT INTO scoring_engine_versions (version, summary, effective_date, created_at) VALUES ('1.4', 'Kidz', '2026-04-03', '2026-04-03')"
    );

    await addHikingRules(client);
    await addHikingRules(client); // second server start: no duplicates

    const rules = await client.execute("SELECT rule_type, config, effective_season, amendment_id FROM scoring_rules ORDER BY id");
    expect(rules.rows.map((r) => [r.rule_type, JSON.parse(String(r.config)), r.effective_season, r.amendment_id])).toEqual([
      ["base_hiking", { pointsPerMile: 4 }, 2027, 40],
      ["elevation_bonus", { pointsPerFoot: 0.016667, activityType: "hiking", outdoorOnly: false }, 2027, 40],
    ]);
    const versions = await client.execute("SELECT version FROM scoring_engine_versions ORDER BY id");
    expect(versions.rows.map((r) => r.version)).toEqual(["1.4", "1.5"]);
  });

  it("works without Amendment #23 in the database", async () => {
    await addHikingRules(client);
    const rules = await client.execute("SELECT amendment_id FROM scoring_rules");
    expect(rules.rows).toHaveLength(2);
    expect(rules.rows.every((r) => r.amendment_id === null)).toBe(true);
  });

  it("only becomes active for the 2027 season", async () => {
    await addHikingRules(client);
    expect((await getActiveRulesForSeason(2026, db)).map((r) => r.ruleType)).not.toContain("base_hiking");
    expect((await getActiveRulesForSeason(2027, db)).map((r) => r.ruleType)).toContain("base_hiking");
  });
});

describe("logging a hike by hand", () => {
  const req = (body: unknown) =>
    new Request("http://localhost:3000/api/activities", { method: "POST", body: JSON.stringify(body) });

  beforeEach(async () => {
    await client.executeMultiple("DELETE FROM scoring_rules; DELETE FROM activities; DELETE FROM users; DELETE FROM seasons;");
    await client.execute("INSERT INTO users (id, name, pin, color, created_at) VALUES (1, 'Alan', '1234', '#f00', '2026-01-01')");
    await addHikingRules(client);
    h.viewer = { id: 1, name: "Alan", color: "#f00", stravaAthleteId: null };
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2027, 0, 15, 12, 0, 0));
  });

  afterEach(() => {
    vi.useRealTimers();
    h.viewer = null;
  });

  it("is refused before 2027", async () => {
    const res = await createActivity(req({ ...hike, activityDate: "2026-12-20" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("2027");
  });

  it("scores from Jan 1, 2027", async () => {
    const res = await createActivity(req({ ...hike, activityDate: "2027-01-01" }));
    expect(res.status).toBe(200);
    const saved = await res.json();
    expect(saved).toMatchObject({ type: "hiking", season: 2027 });
    expect(saved.modifiedPoints).toBeCloseTo(65.33);
  });
});
