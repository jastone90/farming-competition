import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { activities, users } from "@/lib/db/schema";
import { and, eq, not, sql, desc } from "drizzle-orm";
import { getSession } from "@/lib/auth";
import { frozenThroughDate, getFreezeContext, publiclyVisible } from "@/lib/freeze";

const totals = {
  totalPoints: sql<number>`COALESCE(SUM(${activities.modifiedPoints}), 0)`.as("total_points"),
  activityCount: sql<number>`COUNT(${activities.id})`.as("activity_count"),
  totalMiles: sql<number>`COALESCE(SUM(${activities.distanceMiles}), 0)`.as("total_miles"),
  totalElevation: sql<number>`COALESCE(SUM(${activities.elevationGainFeet}), 0)`.as("total_elevation"),
};

export async function GET(request: Request) {
  const url = new URL(request.url);
  const season = parseInt(url.searchParams.get("season") || String(new Date().getFullYear()));
  const session = await getSession();
  const ctx = await getFreezeContext();

  // Standings use only public activities, so during a sealed December everyone
  // (including the viewer) is ranked on their Nov 30 totals.
  const standings = await db
    .select({ userId: activities.userId, ...totals })
    .from(activities)
    .where(and(eq(activities.season, season), publiclyVisible()))
    .groupBy(activities.userId)
    .orderBy(desc(sql`total_points`));

  // The viewer's own hidden December, shown only to them
  const mySealed = session
    ? await db
        .select(totals)
        .from(activities)
        .where(and(eq(activities.season, season), eq(activities.userId, session.id), not(publiclyVisible())))
        .get()
    : undefined;

  // Get all users
  const allUsers = await db
    .select({ id: users.id, name: users.name, color: users.color })
    .from(users);

  // Merge data
  const leaderboard = allUsers.map((user) => {
    const standing = standings.find((s) => s.userId === user.id);
    const sealed = user.id === session?.id && mySealed && mySealed.activityCount > 0 ? mySealed : null;
    return {
      userId: user.id,
      name: user.name,
      color: user.color,
      totalPoints: standing?.totalPoints ?? 0,
      activityCount: standing?.activityCount ?? 0,
      totalMiles: standing?.totalMiles ?? 0,
      totalElevation: standing?.totalElevation ?? 0,
      ...(sealed ? { sealed } : {}),
    };
  });

  leaderboard.sort((a, b) => b.totalPoints - a.totalPoints);

  return NextResponse.json({
    season,
    leaderboard,
    freeze: { active: ctx.isFrozen(season), frozenThrough: frozenThroughDate(season) },
  });
}
