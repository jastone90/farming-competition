import { describe, it, expect } from "vitest";
import { describeOpenVote } from "@/lib/amendment-status";

describe("describeOpenVote", () => {
  it("Amendment #23 today: 3 Yee, Martin hasn't voted", () => {
    expect(describeOpenVote({ yee: 3, needed: 3, waitingOn: ["Martin"] })).toEqual({
      tone: "pass",
      text: "Has enough Yee to pass. Closes when Martin votes.",
    });
  });

  it("still undecided", () => {
    expect(describeOpenVote({ yee: 1, needed: 3, waitingOn: ["Brian", "Martin"] })).toEqual({
      tone: "pending",
      text: "Waiting on Brian and Martin.",
    });
  });

  it("can no longer pass", () => {
    expect(describeOpenVote({ yee: 1, needed: 3, waitingOn: ["Will"] })).toEqual({
      tone: "fail",
      text: "Can't reach 3 Yee anymore. Closes when Will votes.",
    });
  });

  it("lists three or more names with commas", () => {
    expect(describeOpenVote({ yee: 1, needed: 3, waitingOn: ["Brian", "Martin", "Will"] }).text).toBe(
      "Waiting on Brian, Martin and Will."
    );
  });
});
