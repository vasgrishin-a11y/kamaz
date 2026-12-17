/** Русское форматирование чисел, дат и длительностей. */

export const nf = (v: number | null | undefined, d = 0): string => {
  const n = typeof v === 'number' && isFinite(v) ? v : 0;
  return n.toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d });
};

export const plural = (n: number, forms: [string, string, string]): string => {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b > 1 && b < 5) return forms[1];
  if (b === 1) return forms[0];
  return forms[2];
};

export const fmtDate = (iso: string | null | undefined): string => {
  if (!iso) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return `${m[3]}.${m[2]}.${m[1]}`;
};

export const fmtDateTime = (iso: string | null | undefined): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  return `${dd}.${mm}.${d.getUTCFullYear()} ${hh}:${mi}`;
};

export const fmtMs = (ms: number | null | undefined): string => {
  if (ms == null) return '—';
  if (ms < 1000) return `${nf(ms)} мс`;
  const s = ms / 1000;
  if (s < 60) return `${nf(s, 1)} с`;
  const m = Math.floor(s / 60);
  const sec = Math.round(s % 60);
  return `${m} мин ${sec} с`;
};

export const fmtSpeed = (v: number | null | undefined): string => (v == null ? '—' : `${nf(v, 1)} /с`);

export const pct = (v: number): string => `${nf(v * 100, 1)}%`;

export const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

export function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const CSV_SEP = ';';

export function toCsv(headers: string[], rows: (string | number | null | undefined)[][]): string {
  const esc = (v: string | number | null | undefined): string => {
    const s = v == null ? '' : String(v);
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.map(esc).join(CSV_SEP)];
  for (const r of rows) lines.push(r.map(esc).join(CSV_SEP));
  return '﻿' + lines.join('\r\n');
}
