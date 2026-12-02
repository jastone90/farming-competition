/**
 * Amendment seasons: which season an amendment counts for, end to end through the
 * real propose and vote routes, plus the one-time move of Amendment #23 to 2027.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const h = vi.hoisted(() => ({ viewer: null as null | { id: number; name: string; color: string; stravaAthleteId: null } }));

vi.mock("@/lib/db", async () => {
  const { createTestDb } = await import("../helpers/test-db");
  const t = createTestDb();
  await t.setup();
  return { db: t.db, client: t.client };
});
vi.mock("@/lib/auth", () => ({ getSession: async () => h.viewer }));

import { client } from "@/lib/db";
import { POST as propose } from "@/app/api/amendments/route";
import { POST as vote } from "@/app/api/amendments/[id]/vote/route";
import { moveHikingAmendmentTo2027 } from "@/lib/db/migrate";

const FARMERS = [1, 2, 3, 4].map((id) => ({ id, name: `Farmer${id}`, color: "#000", stravaAthleteId: null }));
const post = (url: string, body: unknown) => new Request(url, { method: "POST", body: JSON.stringify(body) });

beforeEach(async () => {
  await client.executeMultiple("DELETE FROM votes; DELETE FROM audit_log; DELETE FROM amendments; DELETE FROM users;");
  for (const f of FARMERS) {
    await client.execute({
      sql: "INSERT INTO users (id, name, pin, color, created_at) VALUES (?, ?, '1234', '#000', '2026-01-01T00:00:00.000Z')",
      args: [f.id, f.name],
    });
  }
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 2, 12, 0, 0)); // Dec 2, 2026
});

afterEach(() => {
  vi.useRealTimers();
  h.viewer = null;
});

describe("proposing for next season", () => {
  it("a 2027 amendment that passes is a 2027 amendment, effective Feb 1, 2027", async () => {
    h.viewer = FARMERS[0];
    const res = await propose(post("http://localhost/api/amendments", { title: "NEW ACTIVITY: HIKING", description: "4 SFU/mi", season: 2027 }));
    expect(res.status).toBe(200);
    const amendment = await res.json();
    expect(amendment.season).toBe(2027);

    for (const f of FARMERS) {
      h.viewer = f;
      await vote(post(`http://localhost/api/amendments/${amendment.id}/vote`, { vote: "yee" }), {
        params: Promise.resolve({ id: String(amendment.id) }),
      });
    }
    const row = (await client.execute({ sql: "SELECT status, season, effective_date FROM amendments WHERE id = ?", args: [amendment.id] })).rows[0];
    expect(row).toMatchObject({ status: "approved", season: 2027, effective_date: "2027-02-01" });
  });

  it("defaults to this season when no season is sent", async () => {
    h.viewer = FARMERS[0];
    const amendment = await (await propose(post("http://localhost/api/amendments", { title: "T", description: "D" }))).json();
    expect(amendment.season).toBe(2026);
  });

  it("only allows this season or next", async () => {
    h.viewer = FARMERS[0];
    const res = await propose(post("http://localhost/api/amendments", { title: "T", description: "D", season: 2030 }));
    expect(res.status).toBe(400);
  });
});

describe("moving Amendment #23 to 2027", () => {
  async function insert23(status: string, effectiveDate: string | null, title = "NEW ACTIVITY: HIKING") {
    await client.execute({
      sql: `INSERT INTO amendments (number, title, description, proposed_by_user_id, status, effective_date, season, voting_opens_at, created_at)
            VALUES (23, ?, '4 SFU/mi', 1, ?, ?, 2026, '2026-11-20', '2026-11-20')`,
      args: [title, status, effectiveDate],
    });
  }
  const read23 = async () =>
    (await client.execute("SELECT season, status, effective_date FROM amendments WHERE number = 23")).rows[0];

  it("moves it while voting is still open", async () => {
    await insert23("voting", null);
    await moveHikingAmendmentTo2027(client);
    expect(await read23()).toMatchObject({ season: 2027, status: "voting", effective_date: null });
  });

  it("moves the effective date too if it already passed as 2026", async () => {
    await insert23("approved", "2026-02-01");
    await moveHikingAmendmentTo2027(client);
    await moveHikingAmendmentTo2027(client); // second server start changes nothing
    expect(await read23()).toMatchObject({ season: 2027, effective_date: "2027-02-01" });
  });

  it("leaves a different #23 alone", async () => {
    await insert23("approved", "2026-02-01", "Something else entirely");
    await moveHikingAmendmentTo2027(client);
    expect(await read23()).toMatchObject({ season: 2026, effective_date: "2026-02-01" });
  });
});
