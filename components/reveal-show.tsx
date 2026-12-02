"use client";

/**
 * The reveal show: a full-screen sequence for the TV, run by whoever has the remote.
 *   title -> recap (the year, Jan 1 to Nov 30, fast) -> frozen (Nov 30)
 *   -> december (day by day, slowing near Christmas) -> champion -> court
 *   -> offender (Sec. 8008.135(s)) -> end
 * Space, Enter, or the right arrow advance (and skip the recap). Esc closes.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RevealChart } from "@/components/reveal-chart";
import { cumulative, leaderOn, leadStats, monthWinners } from "@/lib/show-recap";

export interface ShowFarmer {
  id: number;
  name: string;
  color: string;
  novemberTotal: number;
  /** Points per day, Jan 1 to Dec 25 */
  daily: number[];
  finalTotal: number;
  december: {
    points: number;
    activityCount: number;
    exhibitA: { title: string; type: string; date: string; points: number } | null;
  };
}

export interface ShowData {
  season: number;
  /** Every day of the competition, Jan 1 to Dec 25 */
  days: string[];
  decStartIndex: number;
  farmers: ShowFarmer[];
  championId: number | null;
  lastPlaceId: number | null;
  offenderId: number | null;
}

const STAGES = ["title", "recap", "frozen", "december", "champion", "court", "offender", "end"] as const;
type Stage = (typeof STAGES)[number];
const CHART_STAGES: Stage[] = ["recap", "frozen", "december"];

const KEYFRAMES = `
@keyframes fc-pop { 0% { opacity: 0; transform: scale(.6) } 60% { opacity: 1; transform: scale(1.06) } 100% { opacity: 1; transform: scale(1) } }
@keyframes fc-fade { from { opacity: 0; transform: translateY(12px) } to { opacity: 1; transform: none } }
@keyframes fc-fall { from { transform: translateY(-12vh) rotate(0deg) } to { transform: translateY(112vh) rotate(720deg) } }
@keyframes fc-gain { 0% { opacity: 0; transform: translateY(8px) } 20% { opacity: 1 } 100% { opacity: 0; transform: translateY(-22px) } }
@keyframes fc-siren { 0%, 100% { background-color: #2a0707 } 50% { background-color: #7f1d1d } }
@keyframes fc-shake { 0%, 100% { transform: translateX(0) rotate(0) } 15% { transform: translateX(-10px) rotate(-3deg) } 30% { transform: translateX(10px) rotate(3deg) } 45% { transform: translateX(-8px) rotate(-2deg) } 60% { transform: translateX(8px) rotate(2deg) } 75% { transform: translateX(-4px) } }
@keyframes fc-pulse { 0%, 100% { transform: scale(1) } 50% { transform: scale(1.08) } }
`;

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The whole Jan 1 to Nov 30 recap takes about this long */
const RECAP_SECONDS = 15;
/** When December starts, the chart zooms in to Nov 1 onward over this long (during the pause before Dec 1) */
const ZOOM_MS = 1200;
const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

const fmt = (n: number) => n.toFixed(1);
const prettyDate = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "short", day: "numeric" });
};

/** Milliseconds per December day: a pause before Dec 1, then slower as Christmas gets close. */
function decemberMsPerDay(decDay: number) {
  if (decDay < 0) return 1400;
  if (decDay < 18) return 650;
  if (decDay < 23) return 1300;
  return 2200;
}

export function RevealShow({ data, onClose }: { data: ShowData; onClose: () => void }) {
  const [stage, setStage] = useState<Stage>("title");
  const [cursor, setCursor] = useState(0); // fractional day index into data.days
  const cursorRef = useRef(0);
  const [zoom, setZoom] = useState(0); // 0 = whole year, 1 = Nov 1 onward

  const novIdx = data.decStartIndex - 1; // Nov 30
  const zoomStart = Math.max(0, data.days.findIndex((d) => d.endsWith("-11-01"))); // Nov 1
  const lastIdx = data.days.length - 1; // Dec 25
  const decemberDone = cursor >= lastIdx;

  const byId = useMemo(() => new Map(data.farmers.map((f) => [f.id, f])), [data.farmers]);
  const champion = data.championId != null ? byId.get(data.championId) : undefined;
  const lastPlace = data.lastPlaceId != null ? byId.get(data.lastPlaceId) : undefined;
  const offender = data.offenderId != null ? byId.get(data.offenderId) : undefined;
  const runnerUp = data.farmers[1];

  // Year recap numbers (December is left out on purpose: its top farmer is the Offender)
  const totals = useMemo(() => data.farmers.map((f) => cumulative(f.daily)), [data.farmers]);
  const series = useMemo(
    () => data.farmers.map((f, k) => ({ id: f.id, name: f.name, color: f.color, values: totals[k] })),
    [data.farmers, totals]
  );
  const months = useMemo(() => monthWinners(data.days, data.farmers, novIdx), [data.days, data.farmers, novIdx]);
  const lead = useMemo(() => leadStats(data.farmers, totals, novIdx), [data.farmers, totals, novIdx]);

  const jumpTo = (c: number) => {
    cursorRef.current = c;
    setCursor(c);
  };

  const canAdvance = stage !== "december" || decemberDone;
  const next = useCallback(() => {
    if (!canAdvance) return;
    if (stage === "recap") {
      // Skip the rest of the recap
      cursorRef.current = novIdx;
      setCursor(novIdx);
      setStage("frozen");
      return;
    }
    const i = STAGES.indexOf(stage);
    if (i < STAGES.length - 1) setStage(STAGES[i + 1]);
  }, [canAdvance, stage, novIdx]);

  const replay = () => {
    jumpTo(0);
    setZoom(0);
    setStage("title");
  };

  // The chart plays itself during the recap and December
  useEffect(() => {
    if (stage !== "recap" && stage !== "december") return;
    const end = stage === "recap" ? novIdx : lastIdx;
    const recapMsPerDay = (RECAP_SECONDS * 1000) / Math.max(1, novIdx);
    let raf = 0;
    const startedAt = performance.now();
    let last = startedAt;
    const tick = (now: number) => {
      const dt = Math.min(now - last, 100);
      last = now;
      if (stage === "december") setZoom(easeInOut(Math.min(1, (now - startedAt) / ZOOM_MS)));
      const c = cursorRef.current;
      const msPerDay = stage === "recap" ? recapMsPerDay : decemberMsPerDay(Math.floor(c) - data.decStartIndex);
      const nextC = Math.min(end, c + dt / msPerDay);
      cursorRef.current = nextC;
      setCursor(nextC);
      if (nextC >= end) {
        if (stage === "recap") setStage("frozen");
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [stage, novIdx, lastIdx, data.decStartIndex]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
      else if (e.key === " " || e.key === "Enter" || e.key === "ArrowRight") {
        e.preventDefault();
        next();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, onClose]);

  // Lock page scroll while the show is up
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const day = Math.floor(cursor);
  const currentDate = data.days[Math.min(day, lastIdx)];
  const currentLeader = byId.get(leaderOn(data.farmers, totals, Math.min(day, lastIdx)) ?? -1);
  const gains =
    stage === "december" && day >= data.decStartIndex
      ? new Map(data.farmers.map((f) => [f.id, f.daily[day] ?? 0]))
      : undefined;
  const isChartStage = CHART_STAGES.includes(stage);
  const offenderStage = stage === "offender";

  return (
    <div
      className="fixed inset-0 z-[100] flex flex-col text-white select-none"
      style={{
        backgroundColor: "#0c0a09",
        animation: offenderStage && offender ? "fc-siren 1.2s ease-in-out infinite" : undefined,
      }}
    >
      <style>{KEYFRAMES}</style>

      <div className="flex items-center justify-between px-6 py-4 text-sm text-stone-400">
        <span>🌾 {data.season} Farming Competition</span>
        <button onClick={onClose} className="hover:text-white" aria-label="Close the show">
          Esc ✕
        </button>
      </div>

      <div
        className="flex-1 flex flex-col items-center justify-center px-6 pb-6 overflow-hidden min-h-0"
        key={isChartStage ? "chart" : stage}
      >
        {stage === "title" && (
          <div className="text-center" style={{ animation: "fc-pop 900ms ease-out both" }}>
            <div className="text-[clamp(3rem,10vw,8rem)] leading-none">🌾🚜🌾</div>
            <h1 className="mt-6 text-[clamp(2.5rem,7vw,6rem)] font-black tracking-tight">
              The {data.season} Reveal
            </h1>
            <p className="mt-4 text-[clamp(1.1rem,2.5vw,2rem)] text-stone-300">
              First, a quick look back at the year. Then December gets unsealed.
            </p>
          </div>
        )}

        {isChartStage && (
          <div className="w-full max-w-7xl h-full flex flex-col min-h-0">
            <div className="text-center mb-4 shrink-0">
              {stage === "recap" && (
                <>
                  <div className="text-[clamp(2.5rem,7vw,6rem)] font-black leading-none">
                    {MONTH_NAMES[parseInt(currentDate.slice(5, 7), 10) - 1]}
                  </div>
                  <div className="text-stone-400 text-[clamp(1rem,1.8vw,1.5rem)] mt-2">
                    {currentLeader ? (
                      <>
                        <b style={{ color: currentLeader.color }}>{currentLeader.name}</b> leads the year so far
                      </>
                    ) : (
                      "The year begins..."
                    )}
                  </div>
                </>
              )}
              {stage === "frozen" && (
                <div style={{ animation: "fc-fade 700ms ease-out both" }}>
                  <div className="text-[clamp(1.8rem,4.5vw,4rem)] font-black leading-none">🔒 November 30</div>
                  <div className="text-stone-300 text-[clamp(1rem,1.8vw,1.5rem)] mt-3">
                    The last numbers anyone saw. Then December was sealed.
                  </div>
                  <div className="text-stone-400 text-[clamp(0.9rem,1.5vw,1.25rem)] mt-1">
                    The lead changed hands {lead.leadChanges} {lead.leadChanges === 1 ? "time" : "times"}
                    {lead.longestLeader && byId.get(lead.longestLeader.id) && (
                      <>
                        {" · "}
                        <b style={{ color: byId.get(lead.longestLeader.id)!.color }}>
                          {byId.get(lead.longestLeader.id)!.name}
                        </b>{" "}
                        led for {lead.longestLeader.days} days
                      </>
                    )}
                  </div>
                </div>
              )}
              {stage === "december" && (
                <>
                  <div
                    key={day}
                    className="text-[clamp(2.5rem,8vw,7rem)] font-black leading-none tabular-nums"
                    style={{ animation: "fc-pop 400ms ease-out both" }}
                  >
                    {prettyDate(currentDate)}
                  </div>
                  <div className="text-stone-400 text-[clamp(1rem,1.8vw,1.5rem)] mt-2">
                    {decemberDone
                      ? "🏁 Final day. The season is over."
                      : day >= data.decStartIndex + 19
                        ? "The final stretch..."
                        : "December, unsealed, day by day"}
                  </div>
                </>
              )}
            </div>

            <div className="flex-1 min-h-[260px] flex gap-6">
              <div className="flex-1 min-w-0">
                <RevealChart
                  days={data.days}
                  series={series}
                  cursor={cursor}
                  decStartIndex={data.decStartIndex}
                  sealed={stage !== "december"}
                  gains={gains}
                  xStart={zoom * zoomStart}
                />
              </div>
              <aside className="hidden lg:flex flex-col w-64 shrink-0">
                <div className="text-xs uppercase tracking-[0.25em] text-stone-400 mb-2">🥇 Farmer of the month</div>
                <ol className="space-y-1">
                  {months
                    .filter((m) => m.endIndex <= cursor)
                    .map((m) => (
                      <li
                        key={m.month}
                        className="flex items-center gap-2 rounded-md bg-stone-900/80 px-3 py-1.5 text-sm"
                        style={{ animation: "fc-fade 400ms ease-out both" }}
                      >
                        <span className="w-9 text-stone-400">{m.month}</span>
                        {m.winner ? (
                          <>
                            <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: m.winner.color }} />
                            <span className="flex-1 font-bold truncate">{m.winner.name}</span>
                            <span className="tabular-nums text-stone-300">{fmt(m.winner.points)}</span>
                          </>
                        ) : (
                          <span className="flex-1 text-stone-500">nobody farmed</span>
                        )}
                      </li>
                    ))}
                  {stage !== "recap" && (
                    <li className="flex items-center gap-2 rounded-md border border-dashed border-stone-700 px-3 py-1.5 text-sm text-stone-500">
                      <span className="w-9">Dec</span>
                      <span>🔒 see you in court</span>
                    </li>
                  )}
                </ol>
              </aside>
            </div>
          </div>
        )}

        {stage === "champion" && champion && (
          <div className="relative w-full h-full flex flex-col items-center justify-center text-center">
            <Confetti />
            <div className="text-[clamp(4rem,12vw,10rem)] leading-none" style={{ animation: "fc-pop 900ms ease-out both" }}>
              👑
            </div>
            <div className="mt-2 text-stone-300 text-[clamp(1.2rem,2.5vw,2rem)] uppercase tracking-[0.3em]">
              {data.season} Champion
            </div>
            <div
              className="mt-4 text-[clamp(3.5rem,11vw,9rem)] font-black leading-none"
              style={{ color: champion.color, animation: "fc-pop 900ms 300ms ease-out both" }}
            >
              {champion.name}
            </div>
            <div className="mt-6 text-[clamp(1.5rem,3.5vw,3rem)] font-bold tabular-nums">
              {fmt(champion.finalTotal)} SFUs
            </div>
            {runnerUp && (
              <div className="mt-2 text-stone-400 text-[clamp(1rem,2vw,1.6rem)]">
                won by {fmt(champion.finalTotal - runnerUp.finalTotal)} over {runnerUp.name}
              </div>
            )}
            {lastPlace && lastPlace.id !== champion.id && (
              <div
                className="mt-10 rounded-xl border border-stone-700 bg-stone-900/80 px-6 py-4 text-[clamp(1rem,2vw,1.6rem)]"
                style={{ animation: "fc-fade 700ms 1600ms ease-out both" }}
              >
                🎨 By Amendment #21, <b style={{ color: lastPlace.color }}>{lastPlace.name}</b> owes{" "}
                <b style={{ color: champion.color }}>{champion.name}</b> a portrait by the mid-year extravaganza.
              </div>
            )}
          </div>
        )}

        {stage === "court" && (
          <div className="text-center max-w-4xl" style={{ animation: "fc-fade 800ms ease-out both" }}>
            <div className="text-[clamp(4rem,10vw,8rem)] leading-none">⚖️</div>
            <div className="mt-6 text-[clamp(2rem,5vw,4.5rem)] font-black">But first...</div>
            <div className="mt-4 text-[clamp(1.2rem,2.6vw,2.2rem)] text-stone-300">
              the Court has one more matter before it.
            </div>
            <blockquote
              className="mt-10 border-l-4 border-amber-500 pl-6 text-left text-[clamp(1rem,2vw,1.6rem)] italic text-stone-300"
              style={{ animation: "fc-fade 800ms 900ms ease-out both" }}
            >
              Sec. 8008.135(s): The farmer who cultivates their fields the most in the last month of the year
              shall wear farmer shit all day.
            </blockquote>
          </div>
        )}

        {stage === "offender" &&
          (offender ? (
            <div className="text-center max-w-5xl">
              <div className="text-[clamp(2.5rem,6vw,5rem)] leading-none" style={{ animation: "fc-pulse 0.6s ease-in-out infinite" }}>
                🚨🚨🚨
              </div>
              <div className="mt-4 text-[clamp(2rem,5.5vw,5rem)] font-black tracking-tight text-red-300">
                DECEMBER OFFENDER
              </div>
              <div
                className="mt-4 inline-block text-[clamp(3.5rem,11vw,9rem)] font-black leading-none"
                style={{ color: offender.color, animation: "fc-shake 0.9s ease-in-out infinite", textShadow: "0 0 30px rgba(0,0,0,.6)" }}
              >
                {offender.name}
              </div>
              <div className="mt-6 text-[clamp(1.2rem,2.8vw,2.4rem)] font-bold" style={{ animation: "fc-fade 600ms 600ms ease-out both" }}>
                {fmt(offender.december.points)} SFUs of December farming across {offender.december.activityCount}{" "}
                {offender.december.activityCount === 1 ? "activity" : "activities"}
              </div>
              <div className="text-red-200/80 text-[clamp(1rem,2vw,1.6rem)]" style={{ animation: "fc-fade 600ms 900ms ease-out both" }}>
                while the rest of us were resting
              </div>
              {offender.december.exhibitA && (
                <div
                  className="mt-8 mx-auto max-w-2xl rounded-xl border-2 border-dashed border-red-400/60 bg-black/40 px-6 py-4 text-left"
                  style={{ animation: "fc-fade 700ms 1500ms ease-out both" }}
                >
                  <div className="text-xs uppercase tracking-[0.3em] text-red-300">Exhibit A</div>
                  <div className="mt-1 text-[clamp(1.1rem,2.2vw,1.8rem)] font-bold">
                    &ldquo;{offender.december.exhibitA.title}&rdquo;
                  </div>
                  <div className="text-red-100/80">
                    {prettyDate(offender.december.exhibitA.date)} · {fmt(offender.december.exhibitA.points)} SFUs
                  </div>
                </div>
              )}
              {offender.id === data.championId && (
                <div className="mt-6 text-[clamp(1rem,2vw,1.6rem)] text-amber-300" style={{ animation: "fc-fade 700ms 2300ms ease-out both" }}>
                  Yes, the champion. That title was bought in December.
                </div>
              )}
              <div
                className="mt-8 text-[clamp(1.3rem,3vw,2.6rem)] font-black"
                style={{ animation: "fc-fade 700ms 2800ms ease-out both" }}
              >
                🤠 Sentenced to wear farmer shit all day. 👖🐄
              </div>
              <div className="mt-4 text-[clamp(1.2rem,2.6vw,2.2rem)] tracking-[0.4em] text-red-300" style={{ animation: "fc-fade 700ms 3600ms ease-out both" }}>
                🔔 SHAME 🔔 SHAME 🔔
              </div>
            </div>
          ) : (
            <div className="text-center max-w-3xl" style={{ animation: "fc-fade 800ms ease-out both" }}>
              <div className="text-[clamp(4rem,10vw,8rem)] leading-none">🧐</div>
              <div className="mt-6 text-[clamp(2rem,5vw,4rem)] font-black">No December Offender</div>
              <div className="mt-4 text-[clamp(1.2rem,2.6vw,2.2rem)] text-stone-300">
                Nobody farmed in December. The Court finds this deeply suspicious.
              </div>
            </div>
          ))}

        {stage === "end" && (
          <div className="w-full max-w-3xl text-center" style={{ animation: "fc-fade 800ms ease-out both" }}>
            <div className="text-[clamp(2rem,5vw,4rem)] font-black">That&apos;s the {data.season} season 🌾</div>
            <ol className="mt-8 space-y-2 text-left">
              {data.farmers.map((f, i) => (
                <li
                  key={f.id}
                  className="flex items-center gap-4 rounded-lg bg-stone-900/80 px-5 py-3 text-[clamp(1.1rem,2.2vw,1.8rem)]"
                >
                  <span className="w-10 text-stone-400 tabular-nums">{i + 1}.</span>
                  <span className="h-4 w-4 rounded-full shrink-0" style={{ backgroundColor: f.color }} />
                  <span className="flex-1 font-bold">
                    {f.name}
                    {f.id === data.championId && " 👑"}
                    {f.id === data.offenderId && " 🚨"}
                  </span>
                  <span className="tabular-nums">{fmt(f.finalTotal)}</span>
                </li>
              ))}
            </ol>
            <div className="mt-8 flex justify-center gap-3">
              <button onClick={replay} className="rounded-lg border border-stone-600 px-5 py-2 hover:bg-stone-800">
                ↺ Replay
              </button>
              <button onClick={onClose} className="rounded-lg bg-amber-500 px-5 py-2 font-bold text-stone-950 hover:bg-amber-400">
                Back to the farm
              </button>
            </div>
          </div>
        )}
      </div>

      {stage !== "end" && (
        <div className="flex items-center justify-end gap-4 px-6 py-4">
          <span className="text-xs text-stone-500 hidden sm:inline">Space / → to continue</span>
          <button
            onClick={next}
            disabled={!canAdvance}
            className="rounded-lg bg-amber-500 px-6 py-3 text-lg font-bold text-stone-950 hover:bg-amber-400 disabled:opacity-30"
          >
            {stage === "recap" ? "Skip ⏩" : stage === "frozen" ? "▶ Unseal December" : "Next →"}
          </button>
        </div>
      )}
    </div>
  );
}

/** Deterministic 0..1 "random" so rendering stays pure. */
const scatter = (i: number, salt: number) => {
  const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

const CONFETTI = Array.from({ length: 48 }, (_, i) => ({
  emoji: ["🌾", "🏆", "🚜", "🌽", "✨", "🎉"][i % 6],
  left: scatter(i, 1) * 100,
  delay: scatter(i, 2) * 2.5,
  duration: 3 + scatter(i, 3) * 3,
  size: 1.2 + scatter(i, 4) * 1.8,
}));

function Confetti() {
  const pieces = CONFETTI;
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {pieces.map((p, i) => (
        <span
          key={i}
          className="absolute top-0"
          style={{
            left: `${p.left}%`,
            fontSize: `${p.size}rem`,
            animation: `fc-fall ${p.duration}s ${p.delay}s linear infinite both`,
          }}
        >
          {p.emoji}
        </span>
      ))}
    </div>
  );
}
