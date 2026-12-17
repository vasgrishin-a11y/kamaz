import React from 'react';
import { nf } from '../utils/format.js';
import type { RunStatus } from '../../shared/types.js';

export function Card({
  title,
  sub,
  children,
  actions,
  className,
  style,
}: {
  title?: React.ReactNode;
  sub?: React.ReactNode;
  children: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <section className={`card ${className ?? ''}`} style={style}>
      {(title || actions) && (
        <div className="card-head">
          {title && <h3>{title}</h3>}
          {actions}
          <span style={{ flex: 1 }} />
          {sub ? null : null}
        </div>
      )}
      {sub && <p className="card-sub">{sub}</p>}
      {children}
    </section>
  );
}

const KPI_TONES: Record<string, string> = {
  accent: 'var(--accent)',
  blue: 'var(--dat-1)',
  magenta: 'var(--magenta)',
  orange: 'var(--warn)',
  green: 'var(--ok)',
  red: 'var(--err)',
};

export function Kpi({
  label,
  value,
  sub,
  tone = 'accent',
  info,
  id,
}: {
  label: string;
  value: number | string;
  sub?: string;
  tone?: keyof typeof KPI_TONES;
  info?: string;
  id?: string;
}) {
  return (
    <div className="kpi" id={id} style={{ ['--kc' as string]: KPI_TONES[tone] }}>
      <div className="k-label">
        {label}
        {info && (
          <span className="info" data-tip={info}>
            ?
          </span>
        )}
      </div>
      <div className="k-value">{typeof value === 'number' ? nf(value) : value}</div>
      {sub && <div className="k-sub">{sub}</div>}
    </div>
  );
}

const BADGE_TONES: Record<string, string> = {
  ok: 'ok',
  warn: 'warn',
  err: 'err',
  info: 'info',
  phantom: 'phantom',
  neutral: '',
};

export function Badge({ tone = 'neutral', children }: { tone?: keyof typeof BADGE_TONES; children: React.ReactNode }) {
  return <span className={`badge ${BADGE_TONES[tone]}`}>{children}</span>;
}

export function StatusBadge({ status }: { status: RunStatus | string }) {
  const map: Record<string, { tone: keyof typeof BADGE_TONES; label: string }> = {
    success: { tone: 'ok', label: 'Подтверждён' },
    partial: { tone: 'warn', label: 'Частично' },
    running: { tone: 'info', label: 'Выполняется' },
    failed: { tone: 'err', label: 'Ошибка' },
    no_data: { tone: 'neutral', label: 'Данные отсутствуют' },
    unknown: { tone: 'neutral', label: 'Неизвестно' },
    confirmed: { tone: 'ok', label: 'Подтверждён' },
    in_progress: { tone: 'info', label: 'В работе' },
    issue: { tone: 'err', label: 'Есть замечания' },
  };
  const m = map[status] ?? { tone: 'neutral' as const, label: status };
  return <Badge tone={m.tone}>{m.label}</Badge>;
}

export function Loading({ label = 'Загрузка данных…' }: { label?: string }) {
  return (
    <div className="loading">
      <div className="spinner" />
      <div className="small muted">{label}</div>
    </div>
  );
}

export function EmptyState({ title, text, icon = '▤' }: { title: string; text?: string; icon?: string }) {
  return (
    <div className="empty">
      <div className="ico">{icon}</div>
      <h4>{title}</h4>
      {text && <p>{text}</p>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="empty">
      <div className="ico">⚠</div>
      <h4>Не удалось получить данные</h4>
      <p>{message}</p>
      {onRetry && (
        <button className="btn" onClick={onRetry}>
          Повторить
        </button>
      )}
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color?: string; dash?: boolean }[] }) {
  return (
    <div className="legend">
      {items.map((it, i) => (
        <span className="li" key={i}>
          <span className={`sw ${it.dash ? 'dash' : ''}`} style={it.color ? { background: it.color, borderColor: it.color } : undefined} />
          {it.label}
        </span>
      ))}
    </div>
  );
}

export function Banner({
  tone,
  title,
  children,
}: {
  tone: 'warn' | 'info' | 'err';
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={`banner banner-${tone}`}>
      <span>ℹ</span>
      <div>
        <div className="b-title">{title}</div>
        {children && <div>{children}</div>}
      </div>
    </div>
  );
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return <div className="section-title">{children}</div>;
}

export function ProgressBar({ value, tone = 'var(--accent)' }: { value: number; tone?: string }) {
  const w = Math.max(0, Math.min(100, value * 100));
  return (
    <div style={{ height: 6, borderRadius: 3, background: 'var(--surface-3)', overflow: 'hidden' }}>
      <div style={{ width: `${w}%`, height: '100%', background: tone, borderRadius: 3, transition: 'width .3s' }} />
    </div>
  );
}
