/**
 * Shared season calculation.
 *
 * A "season" is a calendar year: Jan 1 – Dec 25.
 * Activities from Dec 26–31 still belong to that year's season
 * but score 0 SFUs (off-season rule, applied by the scoring engine).
 *
 * IMPORTANT: The season is simply the activity's calendar year.
 * Do NOT subtract 1 for January — that was a legacy bug.
 */
export function getSeasonForDate(date: Date | string): number {
  // "YYYY-MM-DD" strings: read the year directly. new Date("2027-01-01") is UTC midnight,
  // which is still Dec 31, 2026 on any server west of UTC.
  if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}/.test(date)) return Number(date.slice(0, 4));
  const d = typeof date === "string" ? new Date(date) : date;
  return d.getFullYear();
}
