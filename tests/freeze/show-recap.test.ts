/**
 * Year-recap math used by the reveal show.
 */
import { describe, it, expect } from "vitest";
import { cumulative, leaderOn, leadStats, monthWinners, type RecapFarmer } from "@/lib/show-recap";

// A tiny 5-day "season": Jan 30, Jan 31, Feb 1, Feb 2, Mar 1
const days = ["2026-01-30", "2026-01-31", "2026-02-01", "2026-02-02", "2026-03-01"];
const farmer = (id: number, name: string, daily: number[]): RecapFarmer => ({ id, name, color: "#000", daily });
const alan = farmer(1, "Alan", [10, 0, 0, 0, 1]);
const brian = farmer(2, "Brian", [0, 5, 3, 4, 0]);
const will = farmer(3, "Will", [0, 0, 0, 0, 0]);
const farmers = [alan, brian, will];
const totals = farmers.map((f) => cumulative(f.daily));

describe("cumulative", () => {
  it("is a running total, rounded to cents", () => {
    expect(cumulative([0.1, 0.2, 0.3])).toEqual([0.1, 0.3, 0.6]);
  });
});

describe("monthWinners", () => {
  it("finds the top farmer of each finished month", () => {
    const months = monthWinners(days, farmers, days.length - 1);
    expect(months.map((m) => [m.month, m.winner?.name, m.winner?.points, m.endIndex])).toEqual([
      ["Jan", "Alan", 10, 1],
      ["Feb", "Brian", 7, 3],
      ["Mar", "Alan", 1, 4],
    ]);
  });

  it("leaves out months that end after the cutoff", () => {
    expect(monthWinners(days, farmers, 3).map((m) => m.month)).toEqual(["Jan", "Feb"]);
  });

  it("has no winner for a month nobody farmed", () => {
    const idle = monthWinners(days, [will], days.length - 1);
    expect(idle.every((m) => m.winner === null)).toBe(true);
  });
});

describe("leaderOn / leadStats", () => {
  it("knows who leads each day, and that a tie has no leader", () => {
    expect(leaderOn(farmers, totals, 0)).toBe(1); // Alan 10
    expect(leaderOn(farmers, totals, 3)).toBe(2); // Brian 12 vs Alan 10
    const tied = [farmer(1, "A", [5]), farmer(2, "B", [5])];
    expect(leaderOn(tied, tied.map((f) => cumulative(f.daily)), 0)).toBeNull();
  });

  it("counts lead changes and the longest-reigning leader", () => {
    // Alan leads Jan 30 to Feb 1 (10 vs 5, 10 vs 8), Brian takes over Feb 2 (12 vs 10) and keeps it Mar 1 (12 vs 11)
    expect(leadStats(farmers, totals, days.length - 1)).toEqual({
      leadChanges: 1,
      leaderAtEnd: 2,
      longestLeader: { id: 1, days: 3 },
    });
  });
});
