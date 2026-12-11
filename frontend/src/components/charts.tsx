import { useState } from "react";

/** A path for a bar with 4px-rounded top corners, anchored square on the baseline. */
function roundedTopBar(x: number, y: number, w: number, h: number, r = 4): string {
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + w - rr} Q${x + w},${y} ${x + w},${y + rr} V${y + h} Z`;
}

/** A small trend line for a stat tile: 2px line, faint area, a dot on the latest value. */
export function Sparkline({ values, color = "var(--series-1)", label }: { values: number[]; color?: string; label: string }) {
  const w = 96;
  const h = 28;
  if (values.length < 2) return <span className="h-7 w-24" aria-hidden />;
  const max = Math.max(1, ...values);
  const step = values.length > 1 ? w / (values.length - 1) : w;
  const pts = values.map((v, i) => [i * step, h - 3 - (v / max) * (h - 6)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-7 w-24 overflow-visible" role="img" aria-label={label}>
      <path d={`${line} L${w},${h} L0,${h} Z`} fill={color} opacity={0.12} />
      <path d={line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      {last && <circle cx={last[0]} cy={last[1]} r={2.5} fill={color} stroke="var(--chart-gap)" strokeWidth={1.5} />}
    </svg>
  );
}

export interface StackSeries {
  key: string;
  label: string;
  color: string;
}

/**
 * Stacked daily bars with a hover tooltip per day, a legend carrying each
 * series' total (so identity never rests on colour alone), recessive grid.
 */
const valueOf = (d: object, key: string) => Number((d as Record<string, unknown>)[key] ?? 0);

export function StackedBars<T extends { date: string }>({
  data,
  series,
  height = 180,
}: {
  data: T[];
  series: StackSeries[];
  height?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const width = 640;
  const pad = { top: 8, right: 4, bottom: 22, left: 28 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const totals = data.map((d) => series.reduce((n, s) => n + valueOf(d, s.key), 0));
  const rawMax = Math.max(1, ...totals);
  const niceMax = rawMax <= 5 ? 5 : Math.ceil(rawMax / Math.pow(10, Math.floor(Math.log10(rawMax)))) * Math.pow(10, Math.floor(Math.log10(rawMax)));
  const slot = plotW / data.length;
  const barW = Math.max(3, Math.min(16, slot * 0.62));
  const y = (v: number) => pad.top + plotH - (v / niceMax) * plotH;
  const fmtDay = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const tickIdx = [0, Math.floor((data.length - 1) / 2), data.length - 1];
  const seriesTotals = series.map((s) => data.reduce((n, d) => n + valueOf(d, s.key), 0));
  const hovered = hover !== null ? data[hover] : null;

  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
        {series.map((s, i) => (
          <span key={s.key} className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />
            {s.label} <span className="font-semibold text-slate-900 dark:text-slate-100">{seriesTotals[i]}</span>
          </span>
        ))}
      </div>
      <div className="relative">
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img" aria-label={`Items added per day, last ${data.length} days`}>
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line x1={pad.left} x2={width - pad.right} y1={y(niceMax * f)} y2={y(niceMax * f)} stroke="var(--chart-grid)" />
              <text x={pad.left - 6} y={y(niceMax * f) + 3} textAnchor="end" className="fill-slate-400 text-[10px]">
                {Math.round(niceMax * f)}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const x = pad.left + i * slot + (slot - barW) / 2;
            let acc = 0;
            const segs = series
              .map((s) => ({ s, v: valueOf(d, s.key) }))
              .filter((seg) => seg.v > 0);
            return (
              <g key={d.date} opacity={hover === null || hover === i ? 1 : 0.45}>
                {segs.map(({ s, v }, j) => {
                  // Each segment above the first leaves a 2px surface gap at its bottom.
                  const top = y(acc + v);
                  const bottom = y(acc) - (j > 0 ? 2 : 0);
                  const h = Math.max(1, bottom - top);
                  acc += v;
                  return j === segs.length - 1 ? (
                    <path key={s.key} d={roundedTopBar(x, top, barW, h)} fill={s.color} />
                  ) : (
                    <rect key={s.key} x={x} y={top} width={barW} height={h} fill={s.color} />
                  );
                })}
              </g>
            );
          })}
          {tickIdx.map((i) => (
            <text
              key={i}
              x={pad.left + i * slot + slot / 2}
              y={height - 6}
              textAnchor={i === 0 ? "start" : i === data.length - 1 ? "end" : "middle"}
              className="fill-slate-400 text-[10px]"
            >
              {data[i] && fmtDay(data[i].date)}
            </text>
          ))}
          {data.map((d, i) => (
            <rect
              key={`hit-${d.date}`}
              x={pad.left + i * slot}
              y={pad.top}
              width={slot}
              height={plotH}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
            />
          ))}
        </svg>
        {hovered && hover !== null && (
          <div
            role="tooltip"
            className="glass pointer-events-none absolute top-0 z-10 min-w-[9rem] rounded-md px-2.5 py-1.5 text-xs"
            style={{
              left: `${((pad.left + hover * slot + slot / 2) / width) * 100}%`,
              transform: hover > data.length / 2 ? "translate(-105%, 0)" : "translate(5%, 0)",
            }}
          >
            <div className="mb-1 font-medium">{fmtDay(hovered.date)}</div>
            {series.map((s) => (
              <div key={s.key} className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-1.5">
                  <span className="inline-block h-2 w-2 rounded-sm" style={{ background: s.color }} />
                  {s.label}
                </span>
                <span className="font-semibold">{valueOf(hovered, s.key)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** A donut of parts of a whole; hovering a slice (or its legend row) shows it in the centre. */
export function Donut({
  parts,
  centerLabel,
}: {
  parts: { key: string; label: string; value: number; color: string; href?: string }[];
  centerLabel: string;
}) {
  const [active, setActive] = useState<string | null>(null);
  const total = parts.reduce((n, p) => n + p.value, 0);
  const r = 42;
  const c = 2 * Math.PI * r;
  const gap = parts.filter((p) => p.value > 0).length > 1 ? 2 : 0;
  let offset = 0;
  const shown = parts.find((p) => p.key === active);

  return (
    <div className="flex flex-wrap items-center gap-4">
      <svg viewBox="0 0 120 120" className="h-36 w-36 shrink-0 -rotate-90" role="img" aria-label={centerLabel}>
        <circle cx={60} cy={60} r={r} fill="none" stroke="var(--chart-track)" strokeWidth={14} />
        {total > 0 &&
          parts.map((p) => {
            const len = (p.value / total) * c;
            const dash = Math.max(0, len - gap);
            const el = (
              <circle
                key={p.key}
                cx={60}
                cy={60}
                r={r}
                fill="none"
                stroke={p.color}
                strokeWidth={active === p.key ? 18 : 14}
                strokeDasharray={`${dash} ${c - dash}`}
                strokeDashoffset={-offset}
                className="transition-[stroke-width]"
                onMouseEnter={() => setActive(p.key)}
                onMouseLeave={() => setActive(null)}
              />
            );
            offset += len;
            return el;
          })}
        <g className="rotate-90" style={{ transformOrigin: "60px 60px" }}>
          <text x={60} y={58} textAnchor="middle" className="fill-slate-900 text-[20px] font-semibold dark:fill-slate-100">
            {shown ? shown.value : total}
          </text>
          <text x={60} y={74} textAnchor="middle" className="fill-slate-500 text-[9px]">
            {shown ? (shown.label.length > 18 ? `${shown.label.slice(0, 17)}…` : shown.label) : centerLabel}
          </text>
        </g>
      </svg>
      <ul className="min-w-0 flex-1 space-y-1 text-xs">
        {parts.map((p) => (
          <li
            key={p.key}
            onMouseEnter={() => setActive(p.key)}
            onMouseLeave={() => setActive(null)}
            className={`flex items-center justify-between gap-2 rounded px-1 ${active === p.key ? "bg-slate-100 dark:bg-slate-800" : ""}`}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: p.color }} />
              {p.href ? (
                <a href={p.href} className="truncate hover:underline">
                  {p.label}
                </a>
              ) : (
                <span className="truncate">{p.label}</span>
              )}
            </span>
            <span className="shrink-0 font-semibold">{p.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A percentage ring with its value in the middle and a label under it. */
export function ProgressRing({ value, label, detail, color = "var(--series-1)" }: { value: number; label: string; detail: string; color?: string }) {
  const pct = Math.max(0, Math.min(100, value));
  const r = 26;
  const c = 2 * Math.PI * r;
  return (
    <div className="flex flex-col items-center text-center" title={detail}>
      <svg viewBox="0 0 64 64" className="h-16 w-16 -rotate-90" role="img" aria-label={`${label}: ${Math.round(pct)}%`}>
        <circle cx={32} cy={32} r={r} fill="none" stroke="var(--chart-track)" strokeWidth={6} />
        <circle
          cx={32}
          cy={32}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={6}
          strokeLinecap="round"
          strokeDasharray={`${(pct / 100) * c} ${c}`}
          className="transition-[stroke-dasharray] duration-700"
        />
        <text x={32} y={36} textAnchor="middle" className="rotate-90 fill-slate-900 text-[13px] font-semibold dark:fill-slate-100" style={{ transformOrigin: "32px 32px" }}>
          {Math.round(pct)}%
        </text>
      </svg>
      <div className="mt-1 text-xs font-medium">{label}</div>
      <div className="text-[11px] text-slate-500">{detail}</div>
    </div>
  );
}

/** A half-circle gauge of how full a volume is; turns to the critical colour (with a label) when nearly full. */
export function Gauge({ usedPct, label, detail, critical }: { usedPct: number; label: string; detail: string; critical: boolean }) {
  const pct = Math.max(0, Math.min(100, usedPct));
  const r = 40;
  const half = Math.PI * r;
  return (
    <div className="flex flex-col items-center text-center">
      <svg viewBox="0 0 100 58" className="h-16 w-28" role="img" aria-label={`${label}: ${Math.round(pct)}% used`}>
        <path d="M10,50 A40,40 0 0 1 90,50" fill="none" stroke="var(--chart-track)" strokeWidth={9} strokeLinecap="round" />
        <path
          d="M10,50 A40,40 0 0 1 90,50"
          fill="none"
          stroke={critical ? "#dc2626" : "var(--series-1)"}
          strokeWidth={9}
          strokeLinecap="round"
          strokeDasharray={`${(pct / 100) * half} ${half}`}
        />
        <text x={50} y={48} textAnchor="middle" className="fill-slate-900 text-[15px] font-semibold dark:fill-slate-100">
          {Math.round(pct)}%
        </text>
      </svg>
      <div className="text-xs font-medium">{label}</div>
      <div className={`text-[11px] ${critical ? "font-medium text-red-600 dark:text-red-400" : "text-slate-500"}`}>{detail}</div>
    </div>
  );
}
