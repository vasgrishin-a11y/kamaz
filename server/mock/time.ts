/**
 * Календарно-временная модель КАМАЗ.
 *
 * Производственные сутки: 07:00–06:59 следующего календарного дня (день начинается в 07:00).
 * Модель работающих окон — явная, документированная и НЕ является результатом решателя In.Plan.
 * Реальный расчёт In.Plan показывается как есть (см. docs/business-rules.md, раздел про календарь).
 */

import type { CalendarCode, CalendarDay, PlanningCalendar } from '../../shared/types.js';

export const DAY_START_MINUTE = 7 * 60; // 07:00
export const DAY_END_MINUTE = 24 * 60 - 1; // 06:59 следующих суток = 1439 мин от начала суток
export const MINUTES_PER_DAY = 24 * 60;

export interface WorkingWindow {
  start: Date;
  end: Date;
}

export function isoDate(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseISO(s: string): Date {
  return new Date(s + 'T00:00:00Z');
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d.getTime());
  x.setUTCDate(x.getUTCDate() + n);
  return x;
}

/** Календарный день сутки: от 07:00 дня до 06:59 следующего дня. */
export function productionDayWindow(date: string): { start: Date; end: Date } {
  const s = parseISO(date);
  s.setUTCMinutes(DAY_START_MINUTE, 0, 0);
  const e = addDays(s, 1);
  e.setUTCHours(6, 59, 0, 0); // 06:59 следующего календарного дня
  return { start: s, end: e };
}

function weekday(d: Date): number {
  return d.getUTCDay(); // 0=Вс, 1=Пн ... 6=Сб
}

export function buildCalendarDays(
  code: CalendarCode,
  start: string,
  end: string,
  holidays: Set<string>,
): CalendarDay[] {
  const days: CalendarDay[] = [];
  let d = parseISO(start);
  const last = parseISO(end);
  while (d <= last) {
    const ds = isoDate(d);
    const wd = weekday(d);
    let working: boolean;
    if (code === 'W8') working = true;
    else if (code === 'D5') working = wd >= 1 && wd <= 5;
    else working = wd >= 1 && wd <= 5 && !holidays.has(ds);
    days.push({ date: ds, working, weight: working ? 1 : 0 });
    d = addDays(d, 1);
  }
  return days;
}

/**
 * Открытые рабочие окна календаря в виде непрерывных интервалов.
 * W8 — непрерывно; D5/TAT — блоки с понедельника 07:00 до субботы 07:00,
 * с разрывами на выходные и (для TAT) на праздники.
 */
export function workingWindows(
  calendar: PlanningCalendar,
  rangeStart: Date,
  rangeEnd: Date,
): WorkingWindow[] {
  const windows: WorkingWindow[] = [];
  if (calendar.code === 'W8') {
    const s = new Date(rangeStart.getTime());
    s.setUTCMinutes(DAY_START_MINUTE, 0, 0);
    const e = new Date(rangeEnd.getTime());
    e.setUTCMinutes(DAY_START_MINUTE, 0, 0);
    windows.push({ start: s, end: e });
    return windows;
  }
  let cursor = new Date(rangeStart.getTime());
  cursor.setUTCMinutes(0, 0, 0);
  let open: Date | null = null;
  while (cursor <= rangeEnd) {
    const day = calendar.days.find((d) => d.date === isoDate(cursor));
    const working = !!day?.working;
    if (working && !open) {
      const s = new Date(cursor.getTime());
      s.setUTCMinutes(DAY_START_MINUTE, 0, 0);
      open = s;
    } else if (!working && open) {
      // конец окна — 07:00 текущего (нерабочего) дня
      const e = new Date(cursor.getTime());
      e.setUTCMinutes(DAY_START_MINUTE, 0, 0);
      if (e > open) windows.push({ start: open, end: e });
      open = null;
    }
    cursor = addDays(cursor, 1);
  }
  if (open) {
    const e = new Date(rangeEnd.getTime());
    e.setUTCMinutes(DAY_START_MINUTE, 0, 0);
    if (e > open) windows.push({ start: open, end: e });
  }
  return windows;
}

/** Сколько рабочих минут содержится в интервале [from, to]. */
export function workingMinutesBetween(
  from: Date,
  to: Date,
  windows: WorkingWindow[],
): number {
  let total = 0;
  for (const w of windows) {
    const a = from > w.start ? from : w.start;
    const b = to < w.end ? to : w.end;
    if (b > a) total += (b.getTime() - a.getTime()) / 60000;
  }
  return total;
}

/** Сдвинуть момент времени на `minutes` рабочих минут вперёд, пропуская нерабочие окна. */
export function addWorkingMinutes(
  from: Date,
  minutes: number,
  windows: WorkingWindow[],
): Date {
  if (minutes <= 0) return new Date(from.getTime());
  let remaining = minutes;
  // найти окно, содержащее from
  for (const w of windows) {
    const start = from > w.start ? from : w.start;
    if (start >= w.end) continue;
    const avail = (w.end.getTime() - start.getTime()) / 60000;
    if (remaining <= avail) return new Date(start.getTime() + remaining * 60000);
    remaining -= avail;
  }
  // не хватило окон — идти по последнему окну до конца, затем линейно
  const last = windows[windows.length - 1];
  if (last) return new Date(last.end.getTime() + remaining * 60000);
  return new Date(from.getTime() + minutes * 60000);
}

/** Сдвинуть момент времени на `minutes` рабочих минут назад. */
export function subWorkingMinutes(
  from: Date,
  minutes: number,
  windows: WorkingWindow[],
): Date {
  if (minutes <= 0) return new Date(from.getTime());
  let remaining = minutes;
  for (let i = windows.length - 1; i >= 0; i--) {
    const w = windows[i];
    const end = from < w.end ? from : w.end;
    if (end <= w.start) continue;
    const avail = (end.getTime() - w.start.getTime()) / 60000;
    if (remaining <= avail) return new Date(end.getTime() - remaining * 60000);
    remaining -= avail;
  }
  const first = windows[0];
  if (first) return new Date(first.start.getTime() - remaining * 60000);
  return new Date(from.getTime() - minutes * 60000);
}

export function fmtDateTime(d: Date): { date: string; time: string } {
  const date = isoDate(d);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return { date, time: `${hh}:${mm}` };
}

export function combineDateTime(date: string, time: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const x = new Date(Date.UTC(y, m - 1, d, hh, mm, 0, 0));
  return x;
}

export function weekNumber(date: string): number {
  const d = parseISO(date);
  const target = new Date(d.getTime());
  const dayNr = (d.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() - dayNr + 3);
  const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
  const diff = target.getTime() - firstThursday.getTime();
  const week = 1 + Math.round(diff / (7 * 24 * 3600 * 1000));
  return week;
}
