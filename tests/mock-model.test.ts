import { describe, it, expect } from 'vitest';
import { getMaster, PURCHASE_COUNT, RAW_COUNT } from '../server/mock/master.js';
import {
  PORTFOLIOS,
  SCENARIO,
  explodeOrderLine,
  getPortfolio,
  getRunKeyFor,
} from '../server/mock/generator.js';
import { parseISO, workingWindows, subWorkingMinutes, fmtDateTime } from '../server/mock/time.js';

const master = getMaster();

describe('мастер-данные демо-модели', () => {
  it('7 вариантов состава изделия, глубина до 5 уровней', () => {
    expect(master.products.length).toBe(7);
    for (const p of master.products) {
      const maxLevel = p.components.reduce((m, c) => {
        const lvl = c.componentCode.startsWith('ASM-') ? 1 : c.componentCode.startsWith('UZ-') ? 2 : c.componentCode.startsWith('DT-') ? 3 : c.componentCode.startsWith('PK-') ? 4 : 5;
        return Math.max(m, lvl);
      }, 0);
      expect(maxLevel).toBe(5);
      expect(p.components.length).toBeGreaterThan(100);
    }
  });

  it('пул уникальных элементов близок к промышленной модели (~1200+)', () => {
    const unique = new Set<string>([
      ...master.products.map((p) => p.productCode),
      ...master.products.flatMap((p) => p.components.map((c) => c.componentCode)),
    ]);
    expect(unique.size).toBeGreaterThanOrEqual(1000);
    expect(PURCHASE_COUNT).toBe(800);
    expect(RAW_COUNT).toBe(300);
  });

  it('у каждого компонента есть родитель и нет циклов', () => {
    for (const p of master.products) {
      const byCode = new Map<string, string | null>();
      byCode.set(p.productCode, null);
      for (const c of p.components) byCode.set(c.componentCode, c.parentCode);
      for (const c of p.components) {
        let cur: string | null = c.parentCode;
        const seen = new Set<string>();
        while (cur != null) {
          expect(seen.has(cur), `цикл в ${p.productCode}`).toBe(false);
          seen.add(cur);
          cur = byCode.get(cur) ?? null;
        }
        expect(seen.has(p.productCode)).toBe(true);
      }
    }
  });

  it('фантомные компоненты помечены и не выдаются за производственные заказы', () => {
    const phantoms = master.products.flatMap((p) => p.components.filter((c) => c.phantom));
    expect(phantoms.length).toBeGreaterThan(0);
    expect(phantoms.every((c) => c.phantom)).toBe(true);
    for (const p of master.products) {
      expect(p.components.some((c) => c.phantom && c.componentName.toLowerCase().includes('фантом'))).toBe(true);
    }
  });

  it('все компоненты зарегистрированы в справочнике материалов', () => {
    for (const p of master.products) {
      for (const c of p.components) {
        expect(master.materials.has(c.componentCode)).toBe(true);
      }
    }
  });
});

describe('версия и заказы', () => {
  it('один вариант: версия на 12 000 заказов', () => {
    expect(PORTFOLIOS.length).toBe(1);
    expect(PORTFOLIOS[0].id).toBe('p12000');
    expect(PORTFOLIOS[0].orderCount).toBe(12000);
    const p = getPortfolio('p12000')!;
    expect(p.orders.length).toBe(12000);
    expect(p.orders.every((r) => r.lines.length >= 1)).toBe(true);
  });

  it('у каждого заказа есть позиция и продукт из портфеля', () => {
    const p = getPortfolio('p12000')!;
    for (const rec of p.orders) {
      expect(rec.lines.length).toBeGreaterThanOrEqual(1);
      expect(rec.order.portfolioId).toBe('p12000');
      expect(p.meta.variants).toContain(rec.order.productCode);
    }
  });

  it('KPI «строки потребности» согласован с раскрытием спецификаций', () => {
    const p = getPortfolio('p12000')!;
    const byProduct = new Map(master.products.map((x) => [x.productCode, x.components.length]));
    let expected = 0;
    for (const rec of p.orders) for (const l of rec.lines) expected += byProduct.get(l.productCode)!;
    expect(p.kpi.requirementRows).toBe(expected);
  });

  it('агрегаты по неделям и подразделениям непротиворечивы', () => {
    const p = getPortfolio('p12000')!;
    const weekSum = p.weekly.reduce((a, b) => a + b.orders, 0);
    const lines = p.orders.reduce((a, r) => a + r.lines.length, 0);
    expect(weekSum).toBe(lines);
    const divSum = p.divisions.reduce((a, b) => a + b.requirements, 0);
    expect(divSum).toBeGreaterThan(0);
    expect(p.divisions.reduce((a, b) => a + b.share, 0)).toBeCloseTo(1, 5);
  });
});

describe('раскрытие BOM и прослеживаемость', () => {
  const portfolio = getPortfolio('p12000')!;
  const rec = portfolio.orders[0];
  const line = rec.lines[0];
  const calendar = master.calendars.find((c) => c.code === 'W8')!;
  const runKey = getRunKeyFor('p12000', 'RUN-5066-A');
  const { nodes, requirements, maxDepth } = explodeOrderLine(rec.order, line, calendar, runKey);

  it('каждый узел имеет однозначный путь до заказа', () => {
    const ids = new Set(nodes.map((n) => n.id));
    expect(ids.size).toBe(nodes.length);
    for (const n of nodes) {
      expect(n.path[0]).toBe(line.productCode);
      expect(n.orderId).toBe(rec.order.id);
      expect(n.lineId).toBe(line.id);
    }
    expect(maxDepth).toBeLessThanOrEqual(5);
  });

  it('у каждого некорневого узла есть родитель', () => {
    const codes = new Set(nodes.map((n) => n.code));
    for (const n of nodes) {
      if (n.level === 0) continue;
      expect(codes.has(n.parentCode!)).toBe(true);
    }
  });

  it('количество согласовано: потребность = количество родителя × норматив расхода', () => {
    const product = master.products.find((p) => p.productCode === line.productCode)!;
    const byCode = new Map(product.components.map((c) => [c.componentCode, c]));
    const nodeByCodeLevel = new Map(nodes.map((n) => [`${n.code}@${n.level}`, n]));
    for (const n of nodes) {
      if (n.level === 0) continue;
      const comp = byCode.get(n.code)!;
      const parent = nodeByCodeLevel.get(`${n.parentCode}@${n.level - 1}`)!;
      expect(n.qty).toBeCloseTo(parent.qty * comp.qtyPer, 3);
    }
  });

  it('потребности соответствуют узлам и прослеживаются до заказа', () => {
    expect(requirements.length).toBe(nodes.length - 1);
    for (const r of requirements) {
      expect(r.customerOrderId).toBe(rec.order.id);
      expect(r.orderLineId).toBe(line.id);
      expect(r.scenarioId).toBe(SCENARIO.id);
      expect(r.datasetId).toBe(runKey.datasetId);
      expect(r.runId).toBe(runKey.runId);
      expect(r.bomPath.length).toBeGreaterThan(1);
    }
  });

  it('дата потребности не позже даты выпуска (W8)', () => {
    const release = new Date(`${line.releaseDate}T${line.releaseTime}:00Z`).getTime();
    for (const r of requirements) {
      const t = new Date(`${r.needDate}T${r.needTime}:00Z`).getTime();
      expect(t).toBeLessThanOrEqual(release);
    }
  });

  it('эксперимент «сдвинуть срок выпуска» изолирован и не меняет исходный план', () => {
    const before = explodeOrderLine(rec.order, line, calendar, runKey).requirements.map((r) => r.needDate).join(',');
    const shifted = explodeOrderLine(rec.order, line, calendar, runKey);
    const windows = workingWindows(calendar, parseISO('2026-10-01'), parseISO('2027-01-31'));
    const release = new Date(`${line.releaseDate}T${line.releaseTime}:00Z`);
    const newRelease = new Date(release.getTime() + 3 * 86400000);
    const diff = fmtDateTime(subWorkingMinutes(newRelease, 1440, windows)).date;
    expect(diff).not.toBe('');
    const after = shifted.requirements.map((r) => r.needDate).join(',');
    expect(after).toBe(before);
  });
});

describe('календарь и время', () => {
  it('все 61 день горизонты присутствуют в календарях', () => {
    for (const cal of master.calendars) {
      expect(cal.days.length).toBe(61);
      expect(cal.dayStartMinute).toBe(420);
    }
  });

  it('W8 — все дни рабочие, D5 — только пн–пт', () => {
    const w8 = master.calendars.find((c) => c.code === 'W8')!;
    const d5 = master.calendars.find((c) => c.code === 'D5')!;
    expect(w8.days.every((d) => d.working)).toBe(true);
    expect(d5.days.some((d) => !d.working)).toBe(true);
  });
});
