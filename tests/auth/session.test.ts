/**
 * Login cookie and the wrong-PIN lockout.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));

vi.mock("@/lib/db", async () => {
  const { createTestDb } = await import("../helpers/test-db");
  const t = createTestDb();
  await t.setup();
  await t.client.execute(
    "INSERT INTO users (id, name, pin, color, created_at) VALUES (1, 'Alan', '1234', '#f00', '2026-01-01'), (2, 'Brian', '4321', '#00f', '2026-01-01')"
  );
  return { db: t.db, client: t.client };
});

import { getSession, login, resetLoginAttempts, MAX_FAILED_LOGINS, LOCKOUT_MINUTES } from "@/lib/auth";

beforeEach(() => {
  jar.clear();
  resetLoginAttempts();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("session cookie", () => {
  it("logging in sets a cookie that getSession accepts", async () => {
    const result = await login("Alan", "1234");
    expect(result).toMatchObject({ ok: true, user: { id: 1, name: "Alan" } });
    expect((await getSession())?.name).toBe("Alan");
  });

  it("a wrong PIN sets no cookie", async () => {
    expect(await login("Alan", "9999")).toEqual({ ok: false, reason: "invalid" });
    expect(await getSession()).toBeNull();
  });
});

describe("wrong-PIN lockout", () => {
  it(`locks a name after ${MAX_FAILED_LOGINS} wrong PINs, even if the next PIN is right`, async () => {
    for (let i = 0; i < MAX_FAILED_LOGINS; i++) {
      expect(await login("Brian", "0000")).toEqual({ ok: false, reason: "invalid" });
    }
    expect(await login("Brian", "4321")).toMatchObject({ ok: false, reason: "locked" });
    expect(await login("brian ", "4321")).toMatchObject({ ok: false, reason: "locked" });
    // Other farmers are unaffected
    expect(await login("Alan", "1234")).toMatchObject({ ok: true });
  });

  it(`unlocks after ${LOCKOUT_MINUTES} minutes`, async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 20, 12, 0, 0));
    for (let i = 0; i < MAX_FAILED_LOGINS; i++) await login("Brian", "0000");
    vi.setSystemTime(new Date(2026, 11, 20, 12, LOCKOUT_MINUTES + 1, 0));
    expect(await login("Brian", "4321")).toMatchObject({ ok: true });
  });

  it("a correct PIN resets the count", async () => {
    for (let i = 0; i < MAX_FAILED_LOGINS - 1; i++) await login("Brian", "0000");
    await login("Brian", "4321");
    for (let i = 0; i < MAX_FAILED_LOGINS - 1; i++) await login("Brian", "0000");
    expect(await login("Brian", "4321")).toMatchObject({ ok: true });
  });
});
