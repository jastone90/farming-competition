/**
 * Cookie-based session management.
 *
 * Simple PIN-based auth: users enter name + 4-digit PIN to log in.
 * Session is stored as an httpOnly cookie containing just the user ID.
 * No JWT, no server-side session store — the user ID in the cookie is
 * looked up against the DB on every request via getSession().
 * (Deliberately unsigned: it's four friends, so editing the cookie is on the honor system.)
 *
 * Wrong PINs are rate limited per name: after MAX_FAILED_LOGINS misses the
 * name is locked for LOCKOUT_MINUTES. The counter is in memory, so a server
 * restart clears it.
 */
import { cookies } from "next/headers";
import { db } from "./db";
import { users } from "./db/schema";
import { eq } from "drizzle-orm";

const SESSION_COOKIE = "farming_session";

export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MINUTES = 15;

const failedLogins = new Map<string, { count: number; lockedUntil: number }>();

/** Test hook: forget all failed-login counters. */
export function resetLoginAttempts() {
  failedLogins.clear();
}

export type LoginResult =
  | { ok: true; user: { id: number; name: string; color: string } }
  | { ok: false; reason: "invalid" }
  | { ok: false; reason: "locked"; retryAfterMinutes: number };

export async function login(name: string, pin: string): Promise<LoginResult> {
  const key = name.trim().toLowerCase();
  const now = Date.now();
  const attempts = failedLogins.get(key);
  if (attempts && attempts.lockedUntil > now) {
    return {
      ok: false,
      reason: "locked",
      retryAfterMinutes: Math.ceil((attempts.lockedUntil - now) / 60000),
    };
  }

  const user = await db
    .select()
    .from(users)
    .where(eq(users.name, name))
    .get();

  if (!user || user.pin !== pin) {
    const count = (attempts && attempts.lockedUntil === 0 ? attempts.count : 0) + 1;
    const lockedUntil = count >= MAX_FAILED_LOGINS ? now + LOCKOUT_MINUTES * 60000 : 0;
    failedLogins.set(key, { count: lockedUntil ? 0 : count, lockedUntil });
    return { ok: false, reason: "invalid" };
  }

  failedLogins.delete(key);

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, String(user.id), {
    httpOnly: true,
    secure: false,
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 30, // 30 days
    path: "/",
  });

  return { ok: true, user: { id: user.id, name: user.name, color: user.color } };
}

export async function logout() {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE);
}

export async function getSession() {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(SESSION_COOKIE);
  if (!sessionCookie?.value) return null;

  const userId = parseInt(sessionCookie.value, 10);
  if (isNaN(userId)) return null;

  const user = await db
    .select({
      id: users.id,
      name: users.name,
      color: users.color,
      stravaAthleteId: users.stravaAthleteId,
    })
    .from(users)
    .where(eq(users.id, userId))
    .get();

  return user ?? null;
}
