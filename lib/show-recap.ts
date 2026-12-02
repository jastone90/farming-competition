/**
 * Year-recap math for the reveal show (components/reveal-show.tsx).
 * Pure functions with no database access, so the browser can use them and tests can check them.
 */

export interface RecapFarmer {
  id: number;
  name: string;
  color: string;
  /** Points per day, one entry per day of the season */
  daily: number[];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const round = (n: number) => Math.round(n * 100) / 100;

/** Running total for each day. */
export function cumulative(daily: number[]): number[] {
  let total = 0;
  return daily.map((p) => (total = round(total + p)));
}

export interface MonthWinner {
  month: string;
  /** Index of the month's last day; the show reveals the row once the chart passes it */
  endIndex: number;
  winner: { id: number; name: string; color: string; points: number } | null;
}

/** Who farmed the most in each month that ends on or before `throughIndex`. */
export function monthWinners(days: string[], farmers: RecapFarmer[], throughIndex: number): MonthWinner[] {
  const out: MonthWinner[] = [];
  let start = 0;
  for (let i = 0; i < days.length; i++) {
    const monthEnds = i === days.length - 1 || days[i + 1].slice(5, 7) !== days[i].slice(5, 7);
    if (!monthEnds) continue;
    if (i > throughIndex) break;

    let winner: MonthWinner["winner"] = null;
    for (const f of farmers) {
      let points = 0;
      for (let d = start; d <= i; d++) points += f.daily[d] ?? 0;
      if (points > 0 && (!winner || points > winner.points)) {
        winner = { id: f.id, name: f.name, color: f.color, points: round(points) };
      }
    }
    out.push({ month: MONTHS[parseInt(days[i].slice(5, 7), 10) - 1], endIndex: i, winner });
    start = i + 1;
  }
  return out;
}

/** Leader by running total on a given day, or null if nobody has points or the top is tied. */
export function leaderOn(farmers: RecapFarmer[], totals: number[][], day: number): number | null {
  let best: number | null = null;
  let bestValue = 0;
  let tied = false;
  for (let k = 0; k < farmers.length; k++) {
    const v = totals[k][day] ?? 0;
    if (v > bestValue) {
      best = farmers[k].id;
      bestValue = v;
      tied = false;
    } else if (v === bestValue && v > 0) {
      tied = true;
    }
  }
  return tied ? null : best;
}

/** How often the lead changed hands, and who led the most days, through `throughIndex`. */
export function leadStats(farmers: RecapFarmer[], totals: number[][], throughIndex: number) {
  let leader: number | null = null;
  let leadChanges = 0;
  const daysLed = new Map<number, number>();

  for (let day = 0; day <= throughIndex; day++) {
    const top = leaderOn(farmers, totals, day);
    // A tie keeps the current leader
    if (top !== null && top !== leader) {
      if (leader !== null) leadChanges++;
      leader = top;
    }
    if (leader !== null) daysLed.set(leader, (daysLed.get(leader) ?? 0) + 1);
  }

  let longest: { id: number; days: number } | null = null;
  for (const [id, days] of daysLed) {
    if (!longest || days > longest.days) longest = { id, days };
  }
  return { leadChanges, leaderAtEnd: leader, longestLeader: longest };
}
