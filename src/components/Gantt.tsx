import React, { useMemo } from 'react';
import type { ScheduleLane } from '../../shared/types.js';
import { nf } from '../utils/format.js';

interface Props {
  lanes: ScheduleLane[];
  milestones: { code: string; label: string; at: string; kind: string }[];
}

const KIND_COLORS: Record<string, string> = {
  order: '#4769FF',
  production: '#A5246C',
  movement: '#FF8C00',
  receipt: '#0D9F6E',
};

const MILESTONE_COLORS: Record<string, string> = {
  release: '#1451FF',
  need: '#A5246C',
  ship: '#FF8C00',
  receipt: '#0D9F6E',
  operation: '#4528C3',
};

const DAY = 86400000;

export function Gantt({ lanes, milestones }: Props) {
  const W = 920;
  const labelW = 230;
  const trackW = W - labelW - 20;
  const rowH = 36;
  const headerH = 34;

  const range = useMemo(() => {
    const times = lanes.flatMap((l) => [new Date(l.start).getTime(), new Date(l.end).getTime()]);
    milestones.forEach((m) => times.push(new Date(m.at).getTime()));
    const min = Math.min(...times);
    const max = Math.max(...times);
    const pad = (max - min) * 0.04 || DAY;
    return { min: min - pad, max: max + pad };
  }, [lanes, milestones]);

  const x = (t: number) => labelW + ((t - range.min) / (range.max - range.min)) * trackW;

  const dayTicks = useMemo(() => {
    const out: number[] = [];
    const d = new Date(range.min);
    d.setUTCHours(0, 0, 0, 0);
    for (let t = d.getTime(); t <= range.max; t += DAY) out.push(t);
    return out;
  }, [range]);

  const H = headerH + lanes.length * rowH + 40;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', display: 'block' }} role="img">
      {dayTicks.map((t) => (
        <g key={t}>
          <line x1={x(t)} x2={x(t)} y1={headerH - 6} y2={H - 24} stroke="var(--line)" />
          <text x={x(t)} y={headerH - 12} textAnchor="middle" className="node-sub">
            {new Date(t).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', timeZone: 'UTC' })}
          </text>
        </g>
      ))}

      {lanes.map((l, i) => {
        const y = headerH + i * rowH;
        const s = new Date(l.start).getTime();
        const e = new Date(l.end).getTime();
        const color = KIND_COLORS[l.kind] ?? 'var(--accent)';
        return (
          <g key={l.id}>
            <text x={labelW - 12} y={y + rowH / 2 + 4} textAnchor="end" className="node-label">
              {l.label}
            </text>
            <rect x={x(s)} y={y + 9} width={Math.max(3, x(e) - x(s))} height={18} rx={5} fill={color} fillOpacity={l.confirmed ? 0.85 : 0.4} stroke={color} strokeDasharray={l.confirmed ? undefined : '4 3'} />
            <text x={x(s) + 6} y={y + 22} className="node-sub" fill="#fff">
              {new Date(l.start).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', timeZone: 'UTC' })} —{' '}
              {new Date(l.end).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', timeZone: 'UTC' })}
            </text>
          </g>
        );
      })}

      {milestones.map((m, i) => {
        const t = new Date(m.at).getTime();
        const y = H - 16;
        const c = MILESTONE_COLORS[m.kind] ?? 'var(--accent)';
        return (
          <g key={`${m.code}-${i}`}>
            <line x1={x(t)} x2={x(t)} y1={headerH} y2={H - 24} stroke={c} strokeWidth={1.4} strokeDasharray="3 3" />
            <rect x={x(t) - 5} y={y - 5} width={10} height={10} fill={c} transform={`rotate(45 ${x(t)} ${y})`} />
            <text x={x(t)} y={H - 2} textAnchor="middle" className="node-sub">
              {m.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export { nf };
