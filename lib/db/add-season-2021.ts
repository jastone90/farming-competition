/**
 * Add the reconstructed 2021 season to a database file, by hand.
 *
 *   npm run db:add-2021 -- path/to/farming.db
 *
 * Safe to run any number of times (see lib/db/season-2021.ts). The server also
 * runs the same step on start (instrumentation.ts), so this is only needed for a
 * database that is not served by this version of the app, e.g. a local copy.
 */
import { createClient } from "@libsql/client";
import { addSeason2021, describeSeason2021Result } from "./season-2021";

async function main() {
  const target = process.argv[2] ?? process.env.DATABASE_URL;
  if (!target) {
    console.error("usage: npm run db:add-2021 -- path/to/farming.db");
    process.exit(2);
  }
  const url = target.startsWith("file:") || target.includes("://") ? target : `file:${target}`;
  const client = createClient({ url });
  const result = await addSeason2021(client);
  console.log(`${url}: ${describeSeason2021Result(result)}`);
  client.close();
  if (result.status === "skipped") process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
