/**
 * Plain-English status for an open amendment vote (Amendments page).
 * A vote stays open until everyone has voted, so "3 of 3 Yee" alone looks finished
 * when it isn't. This says what's still needed.
 */

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function describeOpenVote({
  yee,
  needed,
  waitingOn,
}: {
  yee: number;
  /** Yee votes needed to pass (the 3/4 supermajority) */
  needed: number;
  /** Names of farmers who haven't voted yet */
  waitingOn: string[];
}): { tone: "pass" | "fail" | "pending"; text: string } {
  if (waitingOn.length === 0) return { tone: "pending", text: "Everyone has voted." };
  const closes = `Closes when ${joinNames(waitingOn)} ${waitingOn.length === 1 ? "votes" : "vote"}.`;
  if (yee >= needed) return { tone: "pass", text: `Has enough Yee to pass. ${closes}` };
  if (yee + waitingOn.length < needed) return { tone: "fail", text: `Can't reach ${needed} Yee anymore. ${closes}` };
  return { tone: "pending", text: `Waiting on ${joinNames(waitingOn)}.` };
}
