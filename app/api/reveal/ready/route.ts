import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { getRevealSeason, getRevealStatus, setReady } from "@/lib/reveal";
import { logAudit } from "@/lib/audit";

/** Mark yourself ready (or not ready) in the Reveal Room. Body: { ready: boolean } */
export async function POST(request: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  if (typeof body.ready !== "boolean") {
    return NextResponse.json({ error: "ready must be true or false" }, { status: 400 });
  }

  const param = new URL(request.url).searchParams.get("season");
  const season = param ? parseInt(param, 10) : getRevealSeason();
  const result = await setReady(season, session.id, body.ready);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  await logAudit({
    userId: session.id,
    action: "reveal_ready",
    entityType: "season",
    entityId: season,
    metadata: { season, ready: body.ready },
  });

  return NextResponse.json(await getRevealStatus(season, session.id));
}
