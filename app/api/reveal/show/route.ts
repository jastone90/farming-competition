import { NextResponse } from "next/server";
import { getRevealSeason, getShowData } from "@/lib/reveal";
import { isSeasonRevealed } from "@/lib/freeze";

/** Data for the reveal show. Only available once the season is revealed. */
export async function GET(request: Request) {
  const param = new URL(request.url).searchParams.get("season");
  const season = param ? parseInt(param, 10) : getRevealSeason();

  if (!(await isSeasonRevealed(season))) {
    return NextResponse.json({ error: `The ${season} season hasn't been revealed yet.` }, { status: 403 });
  }

  return NextResponse.json(await getShowData(season));
}
