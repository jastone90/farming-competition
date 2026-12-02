import { NextResponse } from "next/server";
import { scoreActivity } from "@/lib/scoring/engine";
import { getActiveRulesForSeason } from "@/lib/scoring/active-rules";
import { getSeasonForDate } from "@/lib/utils/season";

export async function POST(request: Request) {
  const body = await request.json();
  const { type, isIndoor, distanceMiles, durationMinutes, elevationGainFeet, caloriesBurned, poundsLifted, withChild, activityDate } = body;

  // Use the rules for the activity's own season (so a 2027 hike previews correctly in December 2026)
  const season = activityDate ? getSeasonForDate(activityDate) : new Date().getFullYear();
  const activeRules = await getActiveRulesForSeason(season);

  const result = scoreActivity(
    { type, isIndoor: isIndoor || false, activityDate, distanceMiles, durationMinutes, elevationGainFeet, caloriesBurned, poundsLifted, withChild: withChild || false },
    activeRules
  );

  return NextResponse.json(result);
}
