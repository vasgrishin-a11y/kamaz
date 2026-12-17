import { describe, it, expect } from 'vitest';
import {
  DAY_START_MINUTE,
  addWorkingMinutes,
  combineDateTime,
  fmtDateTime,
  isoDate,
  parseISO,
  productionDayWindow,
  subWorkingMinutes,
  workingMinutesBetween,
  workingWindows,
} from '../server/mock/time.js';
import { getMaster } from '../server/mock/master.js';

describe('календарная модель (производственные сутки 07:00–06:59)', () => {
  it('граница производственных суток — 07:00 и 06:59 следующего дня', () => {
    const w = productionDayWindow('2026-11-10');
    expect(fmtDateTime(w.start).time).toBe('07:00');
    expect(fmtDateTime(w.end).time).toBe('06:59');
    expect(isoDate(w.end)).toBe('2026-11-11');
    expect(DAY_START_MINUTE).toBe(420);
  });

  it('W8: рабочие окна непрерывны, 1440 минут = сутки', () => {
    const cal = getMaster().calendars.find((c) => c.code === 'W8')!;
    const windows = workingWindows(cal, parseISO('2026-11-01'), parseISO('2026-12-31'));
    expect(windows.length).toBe(1);
    const from = combineDateTime('2026-11-10', '07:00');
    const to = addWorkingMinutes(from, 1440, windows);
    expect(fmtDateTime(to).date).toBe('2026-11-11');
    expect(fmtDateTime(to).time).toBe('07:00');
  });

  it('D5: сдвиг на 1440 мин из пятницы 07:00 упирается в границу окна (суббота 07:00)', () => {
    const cal = getMaster().calendars.find((c) => c.code === 'D5')!;
    const windows = workingWindows(cal, parseISO('2026-11-01'), parseISO('2026-12-31'));
    // 2026-11-13 — пятница; окно завершается в субботу 07:00
    const from = combineDateTime('2026-11-13', '07:00');
    const to = addWorkingMinutes(from, 1440, windows);
    expect(isoDate(to)).toBe('2026-11-14');
    expect(fmtDateTime(to).time).toBe('07:00');
  });

  it('D5: сдвиг из пятницы 15:00 пропускает выходные и попадает на понедельник 15:00', () => {
    const cal = getMaster().calendars.find((c) => c.code === 'D5')!;
    const windows = workingWindows(cal, parseISO('2026-11-01'), parseISO('2026-12-31'));
    const from = combineDateTime('2026-11-13', '15:00');
    const to = addWorkingMinutes(from, 1440, windows);
    expect(isoDate(to)).toBe('2026-11-16');
    expect(fmtDateTime(to).time).toBe('15:00');
  });

  it('D5: рабочие минуты между субботой и понедельником равны 0', () => {
    const cal = getMaster().calendars.find((c) => c.code === 'D5')!;
    const windows = workingWindows(cal, parseISO('2026-11-01'), parseISO('2026-12-31'));
    const sat = combineDateTime('2026-11-14', '08:00');
    const mon = combineDateTime('2026-11-16', '06:00');
    expect(workingMinutesBetween(sat, mon, windows)).toBe(0);
  });

  it('обратный сдвиг от даты выпуска даёт более раннюю дату потребности', () => {
    const cal = getMaster().calendars.find((c) => c.code === 'W8')!;
    const windows = workingWindows(cal, parseISO('2026-10-01'), parseISO('2027-01-31'));
    const release = combineDateTime('2026-11-20', '09:00');
    const need = subWorkingMinutes(release, 1440, windows);
    expect(need.getTime()).toBeLessThan(release.getTime());
    expect(fmtDateTime(need).date).toBe('2026-11-19');
  });

  it('календарь Татарстана не подтверждён без загруженных праздников', () => {
    const cal = getMaster().calendars.find((c) => c.code === 'TAT')!;
    expect(cal.confirmed).toBe(false);
    expect(cal.note).toContain('не загружен');
  });
});
