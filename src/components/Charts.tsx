import React, { useMemo, useState } from 'react';
import { nf } from '../utils/format.js';

export interface BarItem {
  label: string;
  value: number;
  value2?: number;
  color?: string;
}

/** Вертикальные столбики с подписями и значениями. */
export function Bars({
  data,
  height = 190,
  color = 'var(--accent)',
  color2 = 'var(--magenta)',
  showValues = true,
}: {
  data: BarItem[];
  height?: number;
  color?: string;
  color2?: string;
  showValues?: boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => Math.max(d.value, d.value2 ?? 0)));
  const W = 520;
  const H = height;
  const padB = 26;
  const padT = 18;
  const bw = W / Math.max(1, data.length);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height, display: 'block' }} role="img">
      {[0.25, 0.5, 0.75, 1].map((k) => (
        <line
          key={k}
          x1={0}
          x2={W}
          y1={padT + (H - padB - padT) * (1 - k)}
          y2={padT + (H - padB - padT) * (1 - k)}
          stroke="var(--line)"
          strokeWidth={1}
        />
      ))}
      {data.map((d, i) => {
        const h = (H - padB - padT) * (d.value / max);
        const h2 = d.value2 != null ? (H - padB - padT) * (d.value2 / max) : 0;
        const x = i * bw + bw * 0.18;
        const w = bw * 0.34;
        return (
          <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <rect x={i * bw} y={0} width={bw} height={H} fill="transparent" />
            <rect x={x} y={H - padB - h} width={w} height={h} rx={3} fill={d.color ?? color} opacity={hover == null || hover === i ? 1 : 0.45} />
            {d.value2 != null && (
              <rect x={x + w + 2} y={H - padB - h2} width={w} height={h2} rx={3} fill={color2} opacity={hover == null || hover === i ? 1 : 0.45} />
            )}
            {showValues && (
              <text x={x + w / 2} y={H - padB - h - 5} textAnchor="middle" className="node-sub">
                {nf(d.value)}
              </text>
            )}
            <text x={i * bw + bw / 2} y={H - 8} textAnchor="middle" className="node-sub">
              {d.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** Горизонтальные полосы с долей. */
export function HBars({
  data,
  color = 'var(--accent)',
  format = (v: number) => nf(v),
}: {
  data: BarItem[];
  color?: string;
  format?: (v: number) => string;
}) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div style={{ display: 'grid', gap: 9 }}>
      {data.map((d, i) => (
        <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(90px,180px) 1fr auto', gap: 8, alignItems: 'center' }}>
          <div className="small" style={{ color: 'var(--text-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={d.label}>
            {d.label}
          </div>
          <div style={{ height: 9, borderRadius: 5, background: 'var(--surface-3)', overflow: 'hidden' }}>
            <div style={{ width: `${(d.value / max) * 100}%`, height: '100%', background: d.color ?? color, borderRadius: 5 }} />
          </div>
          <div className="small mono" style={{ color: 'var(--text-2)' }}>
            {format(d.value)}
          </div>
        </div>
      ))}
    </div>
  );
}

export function Donut({
  data,
  size = 150,
  thickness = 22,
  centerLabel,
  centerValue,
}: {
  data: { label: string; value: number; color?: string }[];
  size?: number;
  thickness?: number;
  centerLabel?: string;
  centerValue?: string;
}) {
  const total = data.reduce((a, b) => a + b.value, 0) || 1;
  const r = size / 2;
  const inner = r - thickness;
  const colors = ['var(--accent)', 'var(--magenta)', 'var(--warn)', 'var(--ok)', 'var(--dat-3)', 'var(--dat-5)'];
  let acc = 0;
  const arcs = data.map((d, i) => {
    const a0 = (acc / total) * Math.PI * 2 - Math.PI / 2;
    acc += d.value;
    const a1 = (acc / total) * Math.PI * 2 - Math.PI / 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const p0 = `${r + inner * Math.cos(a0)},${r + inner * Math.sin(a0)}`;
    const p1 = `${r + inner * Math.cos(a1)},${r + inner * Math.sin(a1)}`;
    const p2 = `${r + r * Math.cos(a1)},${r + r * Math.sin(a1)}`;
    const p3 = `${r + r * Math.cos(a0)},${r + r * Math.sin(a0)}`;
    return <path key={i} d={`M ${p0} A ${inner} ${inner} 0 ${large} 1 ${p1} L ${p2} A ${r} ${r} 0 ${large} 0 ${p3} Z`} fill={d.color ?? colors[i % colors.length]} />;
  });
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ flex: '0 0 auto' }}>
        {arcs}
        {centerValue && (
          <text x={r} y={r - 1} textAnchor="middle" style={{ font: '800 18px Manrope', fill: 'var(--text)' }}>
            {centerValue}
          </text>
        )}
        {centerLabel && (
          <text x={r} y={r + 15} textAnchor="middle" className="node-sub">
            {centerLabel}
          </text>
        )}
      </svg>
      <div style={{ display: 'grid', gap: 6 }}>
        {data.map((d, i) => (
          <div key={i} className="small" style={{ display: 'flex', gap: 7, alignItems: 'center' }}>
            <span className="sw" style={{ width: 9, height: 9, borderRadius: 3, background: d.color ?? colors[i % colors.length] }} />
            <span style={{ color: 'var(--text-2)' }}>{d.label}</span>
            <span className="mono" style={{ marginLeft: 'auto' }}>
              {nf(d.value)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Линейный график (время расчёта / производительность). */
export function LineChart({
  series,
  height = 220,
  yLabel,
  formatY = (v: number) => nf(v, 1),
}: {
  series: { name: string; color: string; points: { x: number; y: number }[]; dashed?: boolean }[];
  height?: number;
  yLabel?: string;
  formatY?: (v: number) => string;
}) {
  const W = 560;
  const H = height;
  const padL = 52;
  const padR = 16;
  const padT = 14;
  const padB = 30;
  const all = series.flatMap((s) => s.points);
  const maxX = Math.max(1, ...all.map((p) => p.x));
  const maxY = Math.max(1, ...all.map((p) => p.y));
  const x = (v: number) => padL + ((W - padL - padR) * v) / maxX;
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / maxY);
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const paths = useMemo(
    () =>
      series.map((s) => {
        const pts = s.points.slice().sort((a, b) => a.x - b.x);
        return pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${x(p.x).toFixed(1)} ${y(p.y).toFixed(1)}`).join(' ');
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [series, maxX, maxY],
  );
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height, display: 'block' }} role="img">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={W - padR} y1={y(maxY * t)} y2={y(maxY * t)} stroke="var(--line)" />
            <text x={padL - 8} y={y(maxY * t) + 3} textAnchor="end" className="node-sub">
              {formatY(maxY * t)}
            </text>
          </g>
        ))}
        {[120, 1200, 12000].map((v) => (
          <text key={v} x={x(v)} y={H - 8} textAnchor="middle" className="node-sub">
            {nf(v)}
          </text>
        ))}
        {paths.map((d, i) => (
          <path key={i} d={d} fill="none" stroke={series[i].color} strokeWidth={2.4} strokeDasharray={series[i].dashed ? '6 4' : undefined} />
        ))}
        {series.map((s, i) => {
          const pts = s.points.slice().sort((a, b) => a.x - b.x);
          return pts.map((p, j) => <circle key={`${i}-${j}`} cx={x(p.x)} cy={y(p.y)} r={3.6} fill={s.color} />);
        })}
      </svg>
      <div className="legend" style={{ marginTop: 6 }}>
        {series.map((s, i) => (
          <span className="li" key={i}>
            <span className={`sw ${s.dashed ? 'dash' : ''}`} style={{ background: s.color, borderColor: s.color }} />
            {s.name}
          </span>
        ))}
        {yLabel && <span className="li muted">{yLabel}</span>}
      </div>
    </div>
  );
}
