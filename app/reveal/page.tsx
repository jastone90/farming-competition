"use client";

/**
 * The Reveal Room (see lib/reveal.ts).
 *   Before Dec 26: December is sealed. Voting for the reveal opens December 26th.
 *   From Dec 26: every farmer logs in and votes Ready, so the group agrees on
 *   when to reveal. Once all have voted, anyone presses Reveal, which unseals
 *   December for everyone, locks the season, and starts the show (put this page on the TV).
 * ?season=2024 opens a past season, whose show can be replayed any time.
 */
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { RevealShow, type ShowData } from "@/components/reveal-show";

interface RevealStatus {
  season: number;
  today: string;
  frozenThrough: string;
  revealOpensOn: string;
  freezeActive: boolean;
  readyOpen: boolean;
  revealed: boolean;
  revealedAt: string | null;
  participants: { id: number; name: string; color: string; ready: boolean }[];
  readyCount: number;
  allReady: boolean;
  viewer: { id: number; isParticipant: boolean; ready: boolean } | null;
  revealedSeasons: number[];
}

const POLL_MS = 3000;

function daysBetween(fromYmd: string, toYmd: string) {
  const toDate = (s: string) => {
    const [y, m, d] = s.split("-").map(Number);
    return new Date(y, m - 1, d).getTime();
  };
  return Math.round((toDate(toYmd) - toDate(fromYmd)) / 86400000);
}

function Loading() {
  return <div className="py-16 text-center text-sm text-muted-foreground">Loading the Reveal Room...</div>;
}

// useSearchParams needs a Suspense boundary, or the production build fails
export default function RevealPage() {
  return (
    <Suspense fallback={<Loading />}>
      <RevealRoom />
    </Suspense>
  );
}

function RevealRoom() {
  const seasonParam = useSearchParams().get("season");
  const [status, setStatus] = useState<RevealStatus | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState<ShowData | null>(null);
  const [justRevealed, setJustRevealed] = useState(false);
  const wasRevealed = useRef<boolean | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/reveal${seasonParam ? `?season=${encodeURIComponent(seasonParam)}` : ""}`, {
      cache: "no-store",
    });
    if (!res.ok) return;
    const next: RevealStatus = await res.json();
    if (wasRevealed.current === null) setJustRevealed(false); // just switched seasons
    // Someone else pressed Reveal while this page was open
    else if (wasRevealed.current === false && next.revealed) setJustRevealed(true);
    wasRevealed.current = next.revealed;
    setStatus(next);
  }, [seasonParam]);

  useEffect(() => {
    wasRevealed.current = null; // a different season was picked, start fresh
    load();
    const t = setInterval(() => {
      if (!wasRevealed.current) load();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  async function startShow(season: number) {
    setError("");
    const res = await fetch(`/api/reveal/show?season=${season}`, { cache: "no-store" });
    const body = await res.json();
    if (!res.ok) return setError(body.error || "Couldn't load the show");
    setShow(body);
  }

  async function post(url: string, body: unknown) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Something went wrong");
        return null;
      }
      wasRevealed.current = data.revealed;
      setStatus(data);
      return data as RevealStatus;
    } finally {
      setBusy(false);
    }
  }

  async function toggleReady() {
    if (!status?.viewer) return;
    await post(`/api/reveal/ready?season=${status.season}`, { ready: !status.viewer.ready });
  }

  async function reveal() {
    if (!status) return;
    const ok = confirm(
      `Reveal the ${status.season} season?\n\nEveryone's December becomes visible to everyone, and the season is locked for good. No take-backs.`
    );
    if (!ok) return;
    const result = await post(`/api/reveal?season=${status.season}`, {});
    if (result?.revealed) await startShow(result.season);
  }

  if (show) return <RevealShow data={show} onClose={() => setShow(null)} />;

  if (!status) return <Loading />;

  const daysUntilOpen = daysBetween(status.today, status.revealOpensOn);
  const pastSeasons = status.revealedSeasons.filter((y) => y !== status.season);

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <div className="text-center mb-8">
        <div className="text-5xl mb-3">{status.revealed ? "🔓" : "🔒"}</div>
        <h1 className="text-2xl font-black">The {status.season} Reveal Room</h1>
        <p className="text-sm text-muted-foreground mt-2 max-w-xl mx-auto">
          From Dec 1, everyone sees only their own December. Everyone else is frozen at Nov 30. Voting for the reveal
          opens December 26th, so we all agree on when it happens. Once every farmer has voted Ready, anyone can press
          Reveal. That shows everyone&apos;s December and locks the season.
        </p>
      </div>

      {error && (
        <div className="mb-4 rounded-md border border-red-300 bg-red-50 dark:bg-red-950/30 dark:border-red-900 px-3 py-2 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {status.revealed ? (
        <div className="rounded-xl border border-border bg-card p-6 text-center">
          {justRevealed && <div className="text-lg font-bold mb-2">🎉 It&apos;s been revealed! Watch the big screen.</div>}
          <div className="text-sm text-muted-foreground">
            {status.revealedAt
              ? `Revealed ${new Date(status.revealedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}. The season is locked.`
              : "This season is revealed and locked."}
          </div>
          <button
            onClick={() => startShow(status.season)}
            className="mt-5 rounded-lg bg-amber-500 px-6 py-3 text-lg font-bold text-stone-950 hover:bg-amber-400"
          >
            ▶ Start the show
          </button>
          <p className="mt-3 text-xs text-muted-foreground">Full screen, made for the TV. Space or → to advance.</p>
        </div>
      ) : !status.readyOpen ? (
        <div className="rounded-xl border border-border bg-card p-6 text-center">
          <div className="text-sm text-muted-foreground">
            {status.freezeActive ? "🔒 December is sealed." : "The freeze starts Dec 1."}
          </div>
          <div className="text-xl font-bold mt-2">🗳️ Voting for the reveal opens December 26th</div>
          <div className="text-sm text-muted-foreground mt-1">
            {daysUntilOpen === 1 ? "That's tomorrow." : `That's ${daysUntilOpen} days from now.`} Every farmer votes
            Ready, so we all agree on when it&apos;s revealed. Once everyone has voted, anyone can press Reveal.
          </div>
          <Link href="/activities" className="inline-block mt-4 text-sm font-semibold text-amber-700 dark:text-amber-400 hover:underline">
            Back to farming &rarr;
          </Link>
        </div>
      ) : (
        <div className="rounded-xl border border-border bg-card p-6">
          <div className="flex items-baseline justify-between mb-4">
            <h2 className="font-bold">🗳️ Voting is open: ready to reveal?</h2>
            <span className="text-sm text-muted-foreground tabular-nums">
              {status.readyCount} of {status.participants.length} voted Ready
            </span>
          </div>

          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {status.participants.map((p) => (
              <li
                key={p.id}
                className={`flex items-center gap-3 rounded-lg border px-3 py-3 transition-colors ${
                  p.ready ? "border-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 dark:border-emerald-800" : "border-border"
                }`}
              >
                <span
                  className="h-9 w-9 rounded-full flex items-center justify-center text-white font-bold shrink-0"
                  style={{ backgroundColor: p.color }}
                >
                  {p.name[0]}
                </span>
                <span className="flex-1 font-semibold">
                  {p.name}
                  {status.viewer?.id === p.id && <span className="text-xs text-muted-foreground font-normal"> (you)</span>}
                </span>
                <span className="text-sm">{p.ready ? "✅ Voted Ready" : "⏳ Hasn't voted"}</span>
              </li>
            ))}
          </ul>

          <div className="mt-6 flex flex-col items-center gap-4">
            {!status.viewer ? (
              <Link href="/login" className="text-sm font-semibold text-amber-700 dark:text-amber-400 hover:underline">
                Log in to vote &rarr;
              </Link>
            ) : status.viewer.isParticipant ? (
              <button
                onClick={toggleReady}
                disabled={busy}
                className={`rounded-lg px-5 py-2 font-semibold border transition-colors disabled:opacity-50 ${
                  status.viewer.ready
                    ? "border-border text-muted-foreground hover:bg-muted"
                    : "border-emerald-500 bg-emerald-500 text-white hover:bg-emerald-600"
                }`}
              >
                {status.viewer.ready ? "Take back my vote" : "🗳️ Vote Ready"}
              </button>
            ) : (
              <p className="text-sm text-muted-foreground">You didn&apos;t compete this season, so you&apos;re just here to watch.</p>
            )}

            {status.allReady ? (
              status.viewer ? (
                <button
                  onClick={reveal}
                  disabled={busy}
                  className="rounded-xl bg-red-600 px-10 py-5 text-2xl font-black text-white shadow-lg hover:bg-red-500 disabled:opacity-50"
                  style={{ animation: "fc-room-pulse 1.4s ease-in-out infinite" }}
                >
                  🚜 REVEAL THE {status.season} SEASON
                </button>
              ) : (
                <p className="text-sm font-semibold">Everyone has voted Ready. Log in to press Reveal.</p>
              )
            ) : (
              <p className="text-xs text-muted-foreground">The Reveal button appears once everyone has voted Ready.</p>
            )}
          </div>
          <style>{`@keyframes fc-room-pulse { 0%, 100% { transform: scale(1) } 50% { transform: scale(1.05) } }`}</style>
        </div>
      )}

      {(pastSeasons.length > 0 || seasonParam) && (
        <div className="mt-10 text-center">
          <div className="text-xs uppercase tracking-[0.2em] text-muted-foreground mb-3">Past reveals</div>
          <div className="flex flex-wrap justify-center gap-2">
            {seasonParam && (
              <Link
                href="/reveal"
                className="rounded-full border border-amber-400 px-4 py-1.5 text-sm font-semibold text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30"
              >
                &larr; This year
              </Link>
            )}
            {pastSeasons.map((y) => (
              <Link
                key={y}
                href={`/reveal?season=${y}`}
                className="rounded-full border border-border px-4 py-1.5 text-sm font-semibold tabular-nums hover:bg-muted"
              >
                ▶ {y}
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
