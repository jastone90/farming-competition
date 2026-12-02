/**
 * Startup schema upgrades for existing databases.
 *
 * The app has no migration history (databases are seeded, then copied around),
 * so each upgrade here must be idempotent: safe to run on every server start,
 * on a brand-new database, and on one that already has the change.
 *
 * Called from instrumentation.ts, which Next.js finishes before serving requests.
 */
import type { Client } from "@libsql/client";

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
