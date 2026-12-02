export async function register() {
  // Only run on the server, not during builds or edge runtime
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Upgrade the database schema before any request is served
    const { client } = await import("./lib/db");
    const { ensureSchema } = await import("./lib/db/migrate");
    await ensureSchema(client);

    const { startDailySyncScheduler } = await import(
      "./lib/strava/daily-sync-scheduler"
    );
    startDailySyncScheduler();
  }
}
