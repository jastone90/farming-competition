import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { getRevealSeason, getRevealStatus, revealSeason } from "@/lib/reveal";
import { logAudit } from "@/lib/audit";

function seasonFrom(request: Request): number {
  const param = new URL(request.url).searchParams.get("season");
  return param ? parseInt(param, 10) : getRevealSeason();
}

/** Reveal Room status: who is ready, whether Reveal can be pressed. */
export async function GET(request: Request) {
  const session = await getSession();
  const status = await getRevealStatus(seasonFrom(request), session?.id ?? null);
  return NextResponse.json(status);
}

/** Press Reveal. Requires every participant to be ready. */
export async function POST(request: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const season = seasonFrom(request);
  const result = await revealSeason(season, session.id);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  await logAudit({
    userId: session.id,
    action: "season_reveal",
    entityType: "season",
    entityId: season,
    metadata: { season },
  });

  return NextResponse.json(await getRevealStatus(season, session.id));
}
