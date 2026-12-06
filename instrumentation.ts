export async function register() {
  // Only run on the server, not during builds or edge runtime
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Upgrade the database schema before any request is served
    const { client } = await import("./lib/db");
    const { ensureSchema } = await import("./lib/db/migrate");
    await ensureSchema(client);

    // Reconstructed 2021 season: idempotent, a no-op once present. A failure is logged,
    // never fatal: missing history must not keep the site down.
    const { addSeason2021, describeSeason2021Result } = await import("./lib/db/season-2021");
    try {
      const result = await addSeason2021(client);
      if (result.status !== "up-to-date") console.log(`[migrate] ${describeSeason2021Result(result)}`);
    } catch (err) {
      console.error("[migrate] 2021 season backfill failed:", err);
    }

    const { startDailySyncScheduler } = await import(
      "./lib/strava/daily-sync-scheduler"
    );
    startDailySyncScheduler();
  }
}
