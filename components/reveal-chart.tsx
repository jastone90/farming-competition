"use client";

/**
 * Cumulative points chart for the reveal show, drawn as plain SVG so it can
 * grow smoothly frame by frame. `cursor` is a (fractional) day index: lines are
 * drawn up to it, and the y-axis grows with the current leader so the final
 * total isn't given away early.
 */
import { useEffect, useId, useRef, useState } from "react";

export interface ChartSeries {
  id: number;
  name: string;
  color: string;
  /** Running total per day */
  values: number[];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A round gridline spacing (1, 2, 2.5, or 5 times a power of ten) giving about `count` lines. */
function niceStep(max: number, count = 4) {
  const raw = max / count;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) return m * p;
  return 10 * p;
}

interface ChartProps {
  days: string[];
  series: ChartSeries[];
  cursor: number;
  decStartIndex: number;
  /** Shade December as sealed (before the December replay starts) */
  sealed: boolean;
  /** Points gained on the current day, shown as "+X" by each line */
  gains?: Map<number, number>;
  /** First day index on the x-axis (0 = Jan 1). Raise it to zoom in on the end of the year. */
  xStart?: number;
}

/** Fills its container; redraws when the container is resized. */
export function RevealChart(props: ChartProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) =>
      setSize({ w: entry.contentRect.width, h: entry.contentRect.height })
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={ref} className="relative w-full h-full">
      {size.w > 0 && <ChartSvg {...props} w={size.w} h={size.h} />}
    </div>
  );
}

/** The drawing itself, at a fixed pixel size. */
export function ChartSvg({
  days,
  series,
  cursor,
  decStartIndex,
  sealed,
  gains,
  xStart = 0,
  w,
  h,
}: ChartProps & { w: number; h: number }) {
  const clipId = useId();
  const n = days.length;
  const fs = Math.max(12, Math.min(22, w / 55)); // label font size
  const pad = { l: fs * 3.2, r: Math.max(fs * 9.5, w * 0.18), t: fs * 2, b: fs * 2.2 };
  const pw = Math.max(1, w - pad.l - pad.r);
  const ph = Math.max(1, h - pad.t - pad.b);

  const c = Math.max(0, Math.min(cursor, n - 1));
  const whole = Math.floor(c);
  const frac = c - whole;
  const valueAt = (s: ChartSeries) =>
    whole + 1 < n ? s.values[whole] + (s.values[whole + 1] - s.values[whole]) * frac : s.values[whole];

  const heads = series.map((s) => ({ s, v: valueAt(s) }));
  // Grows smoothly with the leader (a steady zoom-out) instead of jumping between round numbers
  const yMax = Math.max(10, ...heads.map((hd) => hd.v)) * 1.15;
  const step = niceStep(yMax);
  const gridValues = Array.from({ length: Math.floor(yMax / step) }, (_, i) => (i + 1) * step);
  const x = (i: number) => pad.l + ((i - xStart) / (n - 1 - xStart)) * pw;
  // Weekly date ticks only once the zoom is (nearly) done, otherwise the axis gets crowded
  const zoomed = n - 1 - xStart < 90;
  const y = (v: number) => pad.t + ph - (v / yMax) * ph;

  // Labels next to each line head, nudged apart so they don't overlap
  const labels = heads
    .map((hd) => ({ ...hd, hy: y(hd.v), ly: y(hd.v) }))
    .sort((a, b) => a.hy - b.hy);
  const gap = fs * 1.5;
  for (let i = 1; i < labels.length; i++) {
    if (labels[i].ly - labels[i - 1].ly < gap) labels[i].ly = labels[i - 1].ly + gap;
  }
  const overflow = labels.length ? labels[labels.length - 1].ly - (pad.t + ph) : 0;
  if (overflow > 0) labels.forEach((l) => (l.ly -= overflow));

  const hx = x(c);
  const decX = x(decStartIndex);

  return (
    <svg width={w} height={h} className="block">
      {/* December */}
      <rect
        x={decX}
        y={pad.t}
        width={pad.l + pw - decX}
        height={ph}
        fill={sealed ? "rgba(255,255,255,0.07)" : "rgba(251,191,36,0.06)"}
        stroke={sealed ? "rgba(255,255,255,0.25)" : "rgba(251,191,36,0.25)"}
        strokeDasharray="6 4"
      />
      <text
        x={decX + (pad.l + pw - decX) / 2}
        y={pad.t + fs * 1.3}
        textAnchor="middle"
        fill={sealed ? "#a8a29e" : "#fbbf24"}
        fontSize={fs * 0.8}
        fontWeight={700}
      >
        {sealed ? "🔒 SEALED" : "DECEMBER"}
      </text>

      {/* Gridlines */}
      {gridValues.map((v) => (
        <g key={v}>
          <line x1={pad.l} x2={pad.l + pw} y1={y(v)} y2={y(v)} stroke="rgba(255,255,255,0.08)" />
          <text x={pad.l - fs * 0.5} y={y(v) + fs * 0.35} textAnchor="end" fill="#78716c" fontSize={fs * 0.75}>
            {v.toLocaleString()}
          </text>
        </g>
      ))}
      <line x1={pad.l} x2={pad.l + pw} y1={pad.t + ph} y2={pad.t + ph} stroke="rgba(255,255,255,0.2)" />

      {/* Months (plus weekly dates once zoomed in) */}
      {days.map((d, i) => {
        const dd = d.slice(8);
        const showMonth = dd === "01";
        const showWeek = zoomed && (dd === "08" || dd === "15" || dd === "22");
        if (i < xStart - 0.5 || (!showMonth && !showWeek)) return null;
        return (
          <text
            key={d}
            x={x(i)}
            y={pad.t + ph + fs * 1.4}
            fill={showMonth ? "#a8a29e" : "#57534e"}
            fontSize={fs * 0.75}
            textAnchor={showMonth ? "start" : "middle"}
          >
            {showMonth ? MONTHS[parseInt(d.slice(5, 7), 10) - 1] : parseInt(dd, 10)}
          </text>
        );
      })}

      <clipPath id={clipId}>
        <rect x={pad.l} y={0} width={pw + 2} height={pad.t + ph + 2} />
      </clipPath>

      {/* Lines (clipped to the plot, so the zoom can push the early year off the left edge) */}
      {heads.map(({ s, v }) => {
        const from = Math.max(0, Math.floor(xStart) - 1);
        let d = `M ${x(from)} ${y(s.values[from])}`;
        for (let i = from + 1; i <= whole; i++) d += ` L ${x(i)} ${y(s.values[i])}`;
        d += ` L ${hx} ${y(v)}`;
        return (
          <path
            key={s.id}
            d={d}
            fill="none"
            stroke={s.color}
            strokeWidth={Math.max(2.5, fs / 5)}
            strokeLinejoin="round"
            strokeLinecap="round"
            clipPath={`url(#${clipId})`}
            style={{ filter: `drop-shadow(0 0 6px ${s.color}aa)` }}
          />
        );
      })}

      {/* Heads and labels */}
      {labels.map(({ s, v, hy, ly }) => {
        const gain = gains?.get(s.id) ?? 0;
        return (
          <g key={s.id}>
            <circle cx={hx} cy={hy} r={fs * 0.35} fill={s.color} stroke="#0c0a09" strokeWidth={2} />
            <line x1={hx} y1={hy} x2={hx + fs * 0.6} y2={ly} stroke={s.color} strokeOpacity={0.5} />
            <text x={hx + fs * 0.8} y={ly + fs * 0.35} fontSize={fs} fontWeight={800} fill={s.color}>
              {s.name}
              <tspan fill="#fafaf9" fontWeight={700} dx={fs * 0.3}>
                {` ${v.toFixed(1)}`}
              </tspan>
            </text>
            {gain > 0 && (
              <text
                key={`${s.id}-${whole}`}
                // Same line as the label, just after it (bold text is roughly 0.6em per character)
                x={hx + fs * 0.8 + `${s.name} ${v.toFixed(1)}`.length * fs * 0.6 + fs * 0.4}
                y={ly + fs * 0.3}
                fontSize={fs * 0.8}
                fontWeight={800}
                fill="#6ee7b7"
                style={{ animation: "fc-gain 1.2s ease-out both" }}
              >
                +{gain.toFixed(1)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
