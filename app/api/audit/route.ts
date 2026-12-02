import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { auditLog, users } from "@/lib/db/schema";
import { eq, desc, and, or, sql } from "drizzle-orm";
import { getSession } from "@/lib/auth";
import { seasonRevealedSql } from "@/lib/freeze";

// Sealed December: audit entries carry points, so other farmers' entries about
// December activity stay hidden until that season is revealed (see lib/freeze.ts).
const loggedActivityDate = sql`json_extract(${auditLog.metadata}, '$.activityDate')`;
const hiddenActivityEntry = sql`(${auditLog.action} IN ('activity_create', 'activity_delete')
  AND ${loggedActivityDate} >= (substr(${loggedActivityDate}, 1, 4) || '-12-01')
  AND NOT ${seasonRevealedSql(sql`CAST(substr(${loggedActivityDate}, 1, 4) AS INTEGER)`)})`;
const hiddenSyncEntry = sql`(${auditLog.action} = 'strava_sync'
  AND ${auditLog.createdAt} >= (substr(${auditLog.createdAt}, 1, 4) || '-12-01')
  AND NOT ${seasonRevealedSql(sql`CAST(substr(${auditLog.createdAt}, 1, 4) AS INTEGER)`)})`;
const publicEntry = sql`NOT (${hiddenActivityEntry} OR ${hiddenSyncEntry})`;

export async function GET(request: Request) {
  const session = await getSession();
  const url = new URL(request.url);
  const userId = url.searchParams.get("userId");
  const action = url.searchParams.get("action");
  const limit = parseInt(url.searchParams.get("limit") || "50", 10);
  const offset = parseInt(url.searchParams.get("offset") || "0", 10);

  const conditions = [session ? or(eq(auditLog.userId, session.id), publicEntry)! : publicEntry];
  if (userId) conditions.push(eq(auditLog.userId, parseInt(userId)));
  if (action)
    conditions.push(
      eq(
        auditLog.action,
        action as
          | "activity_create"
          | "activity_delete"
          | "amendment_propose"
          | "amendment_withdraw"
          | "vote_cast"
          | "pin_change"
      )
    );

  const where = and(...conditions);

  const rows = await db
    .select({
      id: auditLog.id,
      userId: auditLog.userId,
      action: auditLog.action,
      entityType: auditLog.entityType,
      entityId: auditLog.entityId,
      metadata: auditLog.metadata,
      isSketch: auditLog.isSketch,
      createdAt: auditLog.createdAt,
      userName: users.name,
      userColor: users.color,
    })
    .from(auditLog)
    .innerJoin(users, eq(auditLog.userId, users.id))
    .where(where)
    .orderBy(desc(auditLog.createdAt))
    .limit(limit)
    .offset(offset);

  const parsed = rows.map((r) => ({
    ...r,
    metadata: JSON.parse(r.metadata),
  }));

  return NextResponse.json(parsed);
}
