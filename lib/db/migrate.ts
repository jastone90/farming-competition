/**
 * Startup schema upgrades for existing databases.
 *
 * The app has no migration history (databases are seeded, then copied around),
 * so each upgrade here must be idempotent: safe to run on every server start,
 * on a brand-new database, and on one that already has the change.
 *
 * upgradeDatabase() is called from instrumentation.ts, which Next.js finishes before serving requests.
 */
import type { Client } from "@libsql/client";
import { scoringRules, engineVersions } from "./scoring-config";

async function hasTable(client: Client, name: string) {
  const r = await client.execute({ sql: "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", args: [name] });
  return r.rows.length > 0;
}

export async function ensureSchema(client: Client): Promise<void> {
  // Sealed December / Reveal Room (lib/freeze.ts, lib/reveal.ts)
  const seasonCols = await client.execute("PRAGMA table_info(seasons)");
  const hasRevealedAt = seasonCols.rows.some((r) => r.name === "revealed_at");
  if (seasonCols.rows.length > 0 && !hasRevealedAt) {
    await client.execute("ALTER TABLE seasons ADD COLUMN revealed_at TEXT");
    console.log("[migrate] Added seasons.revealed_at");
  }

  await client.executeMultiple(`
    CREATE TABLE IF NOT EXISTS reveal_ready (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      season INTEGER NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id),
      ready_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS reveal_ready_season_user ON reveal_ready (season, user_id);
  `);
}

/** Everything a live database needs on server start: new tables/columns, then new rule rows. */
export async function upgradeDatabase(client: Client): Promise<void> {
  await ensureSchema(client);
  await addHikingRules(client);
  await moveHikingAmendmentTo2027(client);
}

/**
 * Amendment #23 (hiking) was proposed in December 2026, before the proposal form let you pick
 * a season, so it was saved as a 2026 amendment. It's for 2027. If it already passed, its
 * effective date (Feb 1 of its season, per Amendment #7) moves to 2027 too. Runs once: after
 * that the season is 2027 and the WHERE clause no longer matches.
 */
export async function moveHikingAmendmentTo2027(client: Client) {
  if (!(await hasTable(client, "amendments"))) return;
  const r = await client.execute(`
    UPDATE amendments
    SET season = 2027,
        effective_date = CASE WHEN effective_date = '2026-02-01' THEN '2027-02-01' ELSE effective_date END
    WHERE number = 23 AND season = 2026 AND upper(title) LIKE '%HIKING%'
  `);
  if (r.rowsAffected > 0) console.log("[migrate] Moved Amendment #23 (hiking) to the 2027 season");
}

/**
 * Amendment #23: hiking scores from 2027. Scoring rules live in the database, and
 * re-seeding would wipe live data, so the two hiking rules (and engine version 1.5)
 * are added here, once. Only these rows are added: the other rules in
 * scoring-config.ts don't exactly match what live databases hold, so syncing
 * everything could create duplicate rules.
 */
export async function addHikingRules(client: Client) {
  if (!(await hasTable(client, "scoring_rules"))) return;
  const existing = await client.execute("SELECT 1 FROM scoring_rules WHERE rule_type = 'base_hiking' LIMIT 1");
  if (existing.rows.length > 0) return;

  const now = new Date().toISOString();
  const amendmentId = (await hasTable(client, "amendments"))
    ? ((await client.execute("SELECT id FROM amendments WHERE number = 23 LIMIT 1")).rows[0]?.id ?? null)
    : null;

  const hikingRules = scoringRules.filter(
    (r) => r.ruleType === "base_hiking" || ("activityType" in r.config && r.config.activityType === "hiking")
  );
  for (const r of hikingRules) {
    await client.execute({
      sql: `INSERT INTO scoring_rules (amendment_id, rule_type, config, is_active, effective_season, created_at)
            VALUES (?, ?, ?, ?, ?, ?)`,
      args: [amendmentId, r.ruleType, JSON.stringify(r.config), r.isActive ? 1 : 0, r.effectiveSeason, now],
    });
  }

  const v15 = engineVersions.find((v) => v.version === "1.5");
  if (v15 && (await hasTable(client, "scoring_engine_versions"))) {
    const hasVersion = await client.execute("SELECT 1 FROM scoring_engine_versions WHERE version = '1.5' LIMIT 1");
    if (hasVersion.rows.length === 0) {
      await client.execute({
        sql: "INSERT INTO scoring_engine_versions (version, summary, effective_date, created_at) VALUES (?, ?, ?, ?)",
        args: [v15.version, v15.summary, v15.effectiveDate, now],
      });
    }
  }
  console.log(`[migrate] Added hiking scoring rules for ${hikingRules[0]?.effectiveSeason} (Amendment #23)`);
}
