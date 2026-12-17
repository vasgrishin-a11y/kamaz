/**
 * Генератор согласованных демонстрационных данных КАМАЗ.
 *
 * Порядок генерации (важно для согласованности вкладок):
 *   1) мастер-данные (изделия, BOM, локации, маршруты, календари);
 *   2) клиентские заказы и позиции;
 *   3) раскрытие спецификаций (лениво, по заказу);
 *   4) потребности и временные смещения;
 *   5) агрегаты для графиков.
 *
 * Для портфеля 12 000 заказов раскрытие BOM НЕ materialзуется целиком: хранятся заказы,
 * а раскрытие выполняется по требованию для конкретного заказа (см. explodeOrder).
 */

import type {
  BomExplosionNode,
  CalculationRun,
  CalculationValidation,
  CustomerOrder,
  DivisionBucket,
  FlowStage,
  Location,
  OrderLine,
  PerformanceMetric,
  PlanningScenario,
  ProductionRequirement,
  RunKey,
  TestPortfolio,
  TransportLane,
  WeeklyBucket,
} from '../../shared/types.js';
import { getMaster, HORIZON_START, HORIZON_END, type MasterData } from './master.js';
import { makeRng, hash32 } from './prng.js';
import {
  addDays,
  combineDateTime,
  fmtDateTime,
  isoDate,
  parseISO,
  subWorkingMinutes,
  weekNumber,
  workingWindows,
} from './time.js';
import type { PlanningCalendar } from '../../shared/types.js';

export const SCENARIO: PlanningScenario = {
  id: 5066,
  code: '5066',
  name: 'КАМАЗ — версия 5066 (профиль Order Based, ОСГ)',
  status: 'active',
  horizonStart: HORIZON_START,
  horizonEnd: HORIZON_END,
  processProfileId: 105,
  processProfileName: 'Order Based (ОСГ)',
  source: 'mock',
};

export const PORTFOLIOS: TestPortfolio[] = [
  {
    id: 'p120',
    name: '120 заказов',
    orderCount: 120,
    description: 'Минимальный тестовый портфель: проверка логики и прослеживаемости.',
    variants: ['54901', '6565', '4350'],
    source: 'mock',
  },
  {
    id: 'p1200',
    name: '1 200 заказов',
    orderCount: 1200,
    description: 'Промежуточный портфель: проверка агрегаций и отзывчивости интерфейса.',
    variants: ['54901', '5490NE', '6565', '65206', '4350'],
    source: 'mock',
  },
  {
    id: 'p12000',
    name: '12 000 заказов',
    orderCount: 12000,
    description: 'Целевой портфель: проверка масштабируемости на горизонте 01.11–31.12.2026.',
    variants: ['54901', '5490NE', '6565', '65206', '4350', '6560', '54905'],
    source: 'mock',
  },
];

const DIVISION_MAP: Record<string, string> = {
  assembly: 'KAMZ-S',
  semifinished: 'KAMZ-M',
  component: 'KAMZ-M',
  raw: 'KAMZ-M',
  phantom: 'KAMZ-S',
};

interface OrderRecord {
  order: CustomerOrder;
  lines: OrderLine[];
}

export interface PortfolioData {
  meta: TestPortfolio;
  orders: OrderRecord[];
  runs: CalculationRun[];
  weekly: WeeklyBucket[];
  divisions: DivisionBucket[];
  flow: FlowStage[];
  links: { from: string; to: string; value: number; label?: string }[];
  kpi: {
    ordersInPortfolio: number;
    ordersConfirmed: number;
    planOrders: number;
    requirementRows: number;
    maxBomDepth: number;
    issues: number;
  };
  validations: CalculationValidation[];
  performance: PerformanceMetric[];
  maxDepth: number;
}

const portfolioCache = new Map<string, PortfolioData>();

export function getPortfolioMeta(id: string): TestPortfolio | undefined {
  return PORTFOLIOS.find((p) => p.id === id);
}

export function getRunKeyFor(portfolioId: string, runId: string): RunKey {
  return {
    scenarioId: SCENARIO.id,
    datasetId: `DS-5066-${portfolioId.toUpperCase()}`,
    runId,
  };
}

function buildRuns(portfolioId: string, meta: TestPortfolio, requirementRows: number, lines: number): CalculationRun[] {
  const key = (runId: string) => getRunKeyFor(portfolioId, runId);
  const base: CalculationRun[] = [
    {
      key: key('RUN-5066-A'),
      scenarioId: SCENARIO.id,
      status: 'success',
      startedAt: '2026-10-28T07:00:00Z',
      finishedAt: '2026-10-28T07:06:40Z',
      durationMs: 400_000,
      ordersIn: meta.orderCount,
      ordersOut: lines,
      requirementRows,
      errorCount: 0,
      calendarCode: 'W8',
      portfolioId,
      note: 'Демонстрационный прогон на модели In.Plan (не фактический запуск).',
      demo: true,
    },
    {
      key: key('RUN-5066-B'),
      scenarioId: SCENARIO.id,
      status: 'success',
      startedAt: '2026-10-29T07:00:00Z',
      finishedAt: '2026-10-29T07:08:30Z',
      durationMs: 510_000,
      ordersIn: meta.orderCount,
      ordersOut: lines,
      requirementRows,
      errorCount: 0,
      calendarCode: 'D5',
      portfolioId,
      note: 'Демонстрационный прогон на модели In.Plan (не фактический запуск).',
      demo: true,
    },
  ];
  if (portfolioId === 'p12000') {
    return [
      {
        key: key('RUN-5066-A'),
        scenarioId: SCENARIO.id,
        status: 'no_data',
        startedAt: null,
        finishedAt: null,
        durationMs: null,
        ordersIn: null,
        ordersOut: null,
        requirementRows: null,
        errorCount: null,
        calendarCode: null,
        portfolioId,
        note: 'Фактический расчёт портфеля 12 000 заказов не подтверждён: данные отсутствуют.',
        demo: false,
      },
    ];
  }
  return base;
}

function buildPerformance(portfolioId: string, meta: TestPortfolio, rows: number, lines: number): PerformanceMetric[] {
  if (portfolioId === 'p12000') {
    return [
      {
        portfolioId,
        runId: 'RUN-5066-A',
        scenarioId: SCENARIO.id,
        status: 'no_data',
        ordersIn: meta.orderCount,
        ordersOut: 0,
        requirementRows: 0,
        durationMs: null,
        errorCount: 0,
        ordersPerSecond: null,
        rowsPerSecond: null,
        startedAt: null,
        demo: false,
        note: 'Измерения отсутствуют: расчёт In.Plan для 12 000 заказов не выполнялся.',
      },
    ];
  }
  const durations: Record<string, number[]> = { p120: [400_000, 420_000], p1200: [38_000, 41_000, 39_500] };
  const d = durations[portfolioId] ?? [400_000];
  return d.map((ms, i) => {
    const runId = i === 0 ? 'RUN-5066-A' : `RUN-5066-${String.fromCharCode(66 + i - 1)}`;
    const sec = ms / 1000;
    return {
      portfolioId,
      runId,
      scenarioId: SCENARIO.id,
      status: 'success' as const,
      ordersIn: meta.orderCount,
      ordersOut: lines,
      requirementRows: rows,
      durationMs: ms,
      errorCount: 0,
      ordersPerSecond: meta.orderCount / sec,
      rowsPerSecond: rows / sec,
      startedAt: '2026-10-28T07:00:00Z',
      demo: true,
      note: 'Модельная оценка времени (демо). Не является результатом прогона In.Plan.',
    };
  });
}

function buildValidations(portfolioId: string, scale: number): CalculationValidation[] {
  const mul = portfolioId === 'p120' ? 1 : portfolioId === 'p1200' ? 8 : 40;
  const raw: Omit<CalculationValidation, 'source'>[] = [
    { code: 'NO_SENDER', severity: 'error', message: 'Не найден отправитель для перемещения', count: 3 * mul, example: 'SKL-04 → CEH-06' },
    { code: 'NO_RECEIVER', severity: 'error', message: 'Не найден получатель потребности', count: 2 * mul, example: 'DT-ASM-54901-01-01-02' },
    { code: 'CYCLE', severity: 'error', message: 'Циклическая связь в спецификации', count: 0, example: null },
    { code: 'NO_ROUTE', severity: 'warning', message: 'Отсутствует маршрут перемещения', count: 4 * mul, example: 'KAMZ-R → CEH-09' },
    { code: 'NO_DURATION', severity: 'warning', message: 'Не загружен норматив длительности', count: 2 * mul, example: 'KAMZ-R → CEH-09' },
    { code: 'MISSING_COMPONENT', severity: 'warning', message: 'Не найдена карточка компонента', count: 5 * mul, example: 'PK-0482' },
    { code: 'TRACE_BROKEN', severity: 'error', message: 'Потребность не прослеживается до исходного заказа', count: 1 * mul, example: 'KD-000142 / позиция 2' },
    { code: 'PHANTOM_MISUSE', severity: 'info', message: 'Фантомный компонент требует отдельной интерпретации', count: 6 * mul, example: 'PH-54901-01' },
    { code: 'NO_ORIGIN', severity: 'error', message: 'Отсутствует идентификатор исходного заказа', count: 2 * mul, example: 'plords_o без order_id' },
  ];
  return raw.map((v) => ({ ...v, source: 'mock' as const }));
}

function generateOrders(portfolioId: string, meta: TestPortfolio, master: MasterData): OrderRecord[] {
  const rng = makeRng(hash32(`orders:${portfolioId}`) ^ SEED_X);
  const products = master.products.filter((p) => meta.variants.includes(p.productCode));
  const pool = products.length ? products : master.products;
  const records: OrderRecord[] = [];
  const dayCount = Math.round((parseISO(HORIZON_END).getTime() - parseISO(HORIZON_START).getTime()) / 86400000);

  for (let i = 0; i < meta.orderCount; i++) {
    const orderId = `KD-${String(i + 1).padStart(6, '0')}`;
    const product = pool[rng.int(0, pool.length - 1)];
    const nLines = 1 + (rng.chance(0.2) ? 1 : 0) + (rng.chance(0.05) ? 1 : 0);
    const lines: OrderLine[] = [];
    for (let li = 0; li < nLines; li++) {
      const lineProduct = li === 0 ? product : rng.chance(0.8) ? product : pool[rng.int(0, pool.length - 1)];
      const dayOffset = Math.max(0, Math.min(dayCount, Math.round(rng.normal(dayCount * 0.55, dayCount * 0.22))));
      const releaseDate = isoDate(addDays(parseISO(HORIZON_START), dayOffset));
      const releaseTime = `${String(7 + rng.int(0, 8)).padStart(2, '0')}:${rng.pick(['00', '15', '30', '45'])}`;
      lines.push({
        id: `${orderId}-${li + 1}`,
        orderId,
        lineId: String(li + 1),
        productCode: lineProduct.productCode,
        productName: lineProduct.productName,
        quantity: rng.int(1, 3),
        uom: 'шт',
        releaseDate,
        releaseTime,
        releaseWeek: weekNumber(releaseDate),
      });
    }
    const first = lines[0];
    const statusRoll = rng.next();
    const status = statusRoll < 0.9 ? 'confirmed' : statusRoll < 0.97 ? 'in_progress' : 'issue';
    records.push({
      order: {
        id: orderId,
        orderId,
        scenarioId: SCENARIO.id,
        portfolioId,
        productCode: first.productCode,
        productName: first.productName,
        quantity: first.quantity,
        uom: 'шт',
        releaseDate: first.releaseDate,
        releaseTime: first.releaseTime,
        releaseWeek: first.releaseWeek,
        plantCode: 'KAMZ',
        shipToCode: `CL-${String(rng.int(1, 40)).padStart(3, '0')}`,
        priority: rng.int(1, 5),
        status,
        source: 'mock',
      },
      lines,
    });
  }
  return records;
}

const SEED_X = 0x9e3779b9;

function aggregate(records: OrderRecord[], master: MasterData): Omit<PortfolioData, 'meta' | 'orders' | 'runs' | 'performance' | 'validations'> {
  const byProduct = new Map<string, { rows: number; assemblies: number; subnodes: number; components: number }>();
  for (const p of master.products) {
    let assemblies = 0, subnodes = 0, components = 0;
    for (const c of p.components) {
      if (c.componentCode.startsWith('ASM-')) assemblies++;
      else if (c.componentCode.startsWith('UZ-')) subnodes++;
      else components++;
    }
    byProduct.set(p.productCode, { rows: p.components.length, assemblies, subnodes, components });
  }

  const weeklyMap = new Map<number, WeeklyBucket>();
  const divMap = new Map<string, number>();
  let requirementRows = 0, nodes = 0, components = 0, lines = 0, confirmed = 0;

  for (const rec of records) {
    lines += rec.lines.length;
    const allConfirmed = rec.order.status === 'confirmed';
    if (allConfirmed) confirmed++;
    for (const line of rec.lines) {
      const agg = byProduct.get(line.productCode) ?? { rows: 0, assemblies: 0, subnodes: 0, components: 0 };
      requirementRows += agg.rows;
      nodes += agg.assemblies + agg.subnodes;
      components += agg.components;
      const wk = weeklyMap.get(line.releaseWeek) ?? {
        week: line.releaseWeek,
        label: `Неделя ${line.releaseWeek}`,
        orders: 0,
        planOrders: 0,
        requirements: 0,
      };
      wk.orders += 1;
      wk.planOrders += 1;
      wk.requirements += agg.rows;
      weeklyMap.set(line.releaseWeek, wk);
      // распределение по подразделениям по видам компонентов
      const prod = master.products.find((p) => p.productCode === line.productCode);
      if (prod) {
        for (const c of prod.components) {
          const kind = c.componentCode.startsWith('ASM-')
            ? 'assembly'
            : c.componentCode.startsWith('UZ-')
              ? 'semifinished'
              : c.componentCode.startsWith('MT-')
                ? 'raw'
                : c.componentCode.startsWith('PK-')
                  ? 'component'
                  : 'component';
          const div = DIVISION_MAP[kind] ?? 'KAMZ';
          divMap.set(div, (divMap.get(div) ?? 0) + 1);
        }
      }
    }
  }

  const weekly = [...weeklyMap.values()].sort((a, b) => a.week - b.week);
  const totalDiv = [...divMap.values()].reduce((a, b) => a + b, 0) || 1;
  const divNames = new Map(master.locations.map((l) => [l.code, l.name]));
  const divisions: DivisionBucket[] = [...divMap.entries()]
    .map(([code, count]) => ({
      code,
      name: divNames.get(code) ?? code,
      requirements: count,
      volume: count,
      share: count / totalDiv,
    }))
    .sort((a, b) => b.requirements - a.requirements);

  const flow: FlowStage[] = [
    { key: 'orders', label: 'Клиентские заказы', objectCount: records.length, rowCount: records.length, volume: records.length, uom: 'шт', color: '#4769FF' },
    { key: 'vehicles', label: 'Готовые автомобили', objectCount: lines, rowCount: lines, volume: lines, uom: 'шт', color: '#1451FF' },
    { key: 'nodes', label: 'Узлы и агрегаты', objectCount: nodes, rowCount: nodes, volume: nodes, uom: 'шт', color: '#A5246C' },
    { key: 'components', label: 'Компоненты', objectCount: components, rowCount: components, volume: components, uom: 'шт', color: '#FF8C00' },
    { key: 'requirements', label: 'Потребности по подразделениям', objectCount: divisions.length, rowCount: requirementRows, volume: requirementRows, uom: 'строк', color: '#0D9F6E' },
  ];
  const links = [
    { from: 'orders', to: 'vehicles', value: lines },
    { from: 'vehicles', to: 'nodes', value: nodes },
    { from: 'nodes', to: 'components', value: components },
    { from: 'components', to: 'requirements', value: requirementRows },
  ];

  return {
    weekly,
    divisions,
    flow,
    links,
    kpi: {
      ordersInPortfolio: records.length,
      ordersConfirmed: confirmed,
      planOrders: lines,
      requirementRows,
      maxBomDepth: 5,
      issues: 0,
    },
    maxDepth: 5,
  };
}

export function getPortfolio(portfolioId: string): PortfolioData | null {
  const meta = getPortfolioMeta(portfolioId);
  if (!meta) return null;
  const cached = portfolioCache.get(portfolioId);
  if (cached) return cached;
  const master = getMaster();
  const orders = generateOrders(portfolioId, meta, master);
  const agg = aggregate(orders, master);
  const lines = orders.reduce((a, r) => a + r.lines.length, 0);
  const validations = buildValidations(portfolioId, 1);
  const data: PortfolioData = {
    meta,
    orders,
    runs: buildRuns(portfolioId, meta, agg.kpi.requirementRows, lines),
    performance: buildPerformance(portfolioId, meta, agg.kpi.requirementRows, lines),
    validations,
    ...agg,
    kpi: { ...agg.kpi, issues: validations.reduce((a, v) => a + v.count, 0) },
  };
  portfolioCache.set(portfolioId, data);
  return data;
}

// ── Раскрытие BOM по заказу ─────────────────────────────────────────────────

export interface ExplosionResult {
  nodes: BomExplosionNode[];
  requirements: ProductionRequirement[];
  maxDepth: number;
}

const RECEIVER_BY_LEVEL: Record<number, string> = {
  1: 'CEH-01',
  2: 'CEH-02',
  3: 'CEH-06',
  4: 'CEH-06',
  5: 'CEH-05',
};
const SENDER_BY_LEVEL: Record<number, string> = {
  1: 'CEH-02',
  2: 'CEH-06',
  3: 'CEH-04',
  4: 'SKL-04',
  5: 'SKL-06',
};

export function explodeOrderLine(
  order: CustomerOrder,
  line: OrderLine,
  calendar: PlanningCalendar,
  runKey: RunKey,
): ExplosionResult {
  const master = getMaster();
  const product = master.products.find((p) => p.productCode === line.productCode) ?? master.products[0];
  const windows = workingWindows(calendar, addDays(parseISO(HORIZON_START), -90), addDays(parseISO(HORIZON_END), 90));

  const nodes: BomExplosionNode[] = [];
  const requirements: ProductionRequirement[] = [];
  let maxDepth = 0;

  const rootId = `${line.id}:ROOT`;
  nodes.push({
    id: rootId,
    orderId: order.id,
    lineId: line.id,
    path: [product.productCode],
    level: 0,
    parentCode: null,
    code: product.productCode,
    name: product.productName,
    kind: 'finished',
    qty: line.quantity,
    uom: 'шт',
    phantom: false,
    operationCode: null,
    operationName: 'Готовый автомобиль',
    offsetMin: 0,
    source: 'mock',
  });

  const queue: { parentCode: string; parentQty: number; path: string[]; level: number; parentNodeId: string }[] = [
    { parentCode: product.productCode, parentQty: line.quantity, path: [product.productCode], level: 0, parentNodeId: rootId },
  ];

  while (queue.length) {
    const item = queue.shift()!;
    const children = product.components.filter((c) => c.parentCode === item.parentCode);
    for (const c of children) {
      const level = item.level + 1;
      const path = [...item.path, c.componentCode];
      const qty = +(item.parentQty * c.qtyPer).toFixed(4);
      const nodeId = `${line.id}:${path.join('>')}`;
      maxDepth = Math.max(maxDepth, level);
      nodes.push({
        id: nodeId,
        orderId: order.id,
        lineId: line.id,
        path,
        level,
        parentCode: item.parentCode,
        code: c.componentCode,
        name: c.componentName,
        kind: c.phantom ? 'phantom' : c.componentCode.startsWith('ASM-') ? 'assembly' : c.componentCode.startsWith('UZ-') ? 'semifinished' : c.componentCode.startsWith('MT-') ? 'raw' : 'component',
        qty,
        uom: c.uom,
        phantom: c.phantom,
        operationCode: c.operationCode,
        operationName: c.operationName,
        offsetMin: c.offsetMin,
        source: 'mock',
      });

      const release = combineDateTime(line.releaseDate, line.releaseTime);
      const needDt = subWorkingMinutes(release, c.offsetMin, windows);
      const { date, time } = fmtDateTime(needDt);
      const receiver = c.phantom ? 'CEH-01' : RECEIVER_BY_LEVEL[level] ?? 'KAMZ';
      const sender = c.phantom ? 'CEH-09' : SENDER_BY_LEVEL[level] ?? 'SKL-04';
      requirements.push({
        id: `${runKey.datasetId}:${runKey.runId}:${line.id}:${path.join('>')}`,
        scenarioId: runKey.scenarioId,
        datasetId: runKey.datasetId,
        runId: runKey.runId,
        planOrderId: `PZ-${line.id}`,
        customerOrderId: order.id,
        orderLineId: line.id,
        materialCode: c.componentCode,
        materialName: c.componentName,
        plantCode: receiver.startsWith('CEH') ? 'KAMZ' : 'KAMZ',
        warehouseCode: receiver.startsWith('SKL') ? receiver : null,
        quantity: qty,
        uom: c.uom,
        needDate: date,
        needTime: time,
        receiverCode: receiver,
        senderCode: sender,
        bomPath: path,
        level,
        phantom: c.phantom,
        source: 'mock',
      });

      if (level < 6) {
        queue.push({ parentCode: c.componentCode, parentQty: qty, path, level, parentNodeId: nodeId });
      }
    }
  }

  return { nodes, requirements, maxDepth };
}

// ── Сеть ────────────────────────────────────────────────────────────────────

export function buildNetwork(
  portfolioId: string,
  orderId: string | null,
  master: MasterData,
): { nodes: import('../../shared/types.js').NetworkNode[]; edges: TransportLane[] } {
  const portfolio = getPortfolio(portfolioId);
  if (!portfolio) return { nodes: [], edges: [] };
  const locNames = new Map(master.locations.map((l) => [l.code, l.name]));
  const nodes: import('../../shared/types.js').NetworkNode[] = [];
  const edges: TransportLane[] = [];

  if (orderId) {
    const rec = portfolio.orders.find((r) => r.order.id === orderId) ?? portfolio.orders[0];
    const codes = new Set<string>(['KAMZ', 'KAMZ-S', 'CEH-01', 'CEH-02', 'CEH-06', 'CEH-05', 'SKL-04', 'SKL-06', 'CEH-09']);
    for (const code of codes) {
      nodes.push({
        code,
        name: locNames.get(code) ?? code,
        type: master.locations.find((l) => l.code === code)?.type ?? 'plant',
        orderCount: 1,
        materialCount: rec.lines.length,
        dataConfirmed: true,
        source: 'mock',
      });
    }
    edges.push(
      ...master.lanes.filter((l) => codes.has(l.fromCode) && codes.has(l.toCode)),
    );
    return { nodes, edges };
  }

  // _org-network: заводы и склады
  const used = new Set<string>();
  for (const l of master.lanes) {
    used.add(l.fromCode);
    used.add(l.toCode);
  }
  for (const code of used) {
    const loc = master.locations.find((l) => l.code === code);
    if (!loc) continue;
    const out = master.lanes.filter((l) => l.fromCode === code).length;
    const inN = master.lanes.filter((l) => l.toCode === code).length;
    nodes.push({
      code,
      name: loc.name,
      type: loc.type,
      orderCount: out + inN,
      materialCount: out + inN,
      dataConfirmed: loc.type !== 'supplier',
      source: 'mock',
    });
  }
  edges.push(...master.lanes);
  return { nodes, edges };
}

// ── Расписание ──────────────────────────────────────────────────────────────

export interface ScheduleResult {
  lanes: import('../../shared/types.js').ScheduleLane[];
  milestones: import('../../shared/types.js').SchedulePayload['milestones'];
}

export function buildSchedule(
  order: CustomerOrder,
  line: OrderLine,
  calendar: PlanningCalendar,
): ScheduleResult {
  const master = getMaster();
  const windows = workingWindows(calendar, addDays(parseISO(HORIZON_START), -90), addDays(parseISO(HORIZON_END), 90));
  const release = combineDateTime(line.releaseDate, line.releaseTime);
  const lanes: import('../../shared/types.js').ScheduleLane[] = [];
  const milestones: import('../../shared/types.js').SchedulePayload['milestones'] = [];

  const iso = (d: Date) => d.toISOString();
  lanes.push({
    id: 'order',
    label: `Заказ ${order.id} / поз. ${line.lineId}`,
    group: 'order',
    start: iso(subWorkingMinutes(release, 2 * 1440, windows)),
    end: iso(release),
    kind: 'order',
    confirmed: true,
  });
  milestones.push({ code: 'release', label: 'Выпуск автомобиля', at: iso(release), kind: 'release' });

  const product = master.products.find((p) => p.productCode === line.productCode) ?? master.products[0];
  const byLevel = new Map<number, typeof product.components>();
  for (const c of product.components) {
    const lvl = c.componentCode.startsWith('ASM-') ? 1 : c.componentCode.startsWith('UZ-') ? 2 : c.componentCode.startsWith('DT-') ? 3 : c.componentCode.startsWith('PK-') ? 4 : 5;
    const arr = byLevel.get(lvl) ?? [];
    arr.push(c);
    byLevel.set(lvl, arr);
  }
  for (const [lvl, comps] of [...byLevel.entries()].sort((a, b) => b[0] - a[0])) {
    const maxOffset = Math.max(...comps.map((c) => c.offsetMin));
    const start = subWorkingMinutes(release, maxOffset + 1440, windows);
    const end = subWorkingMinutes(release, maxOffset, windows);
    lanes.push({
      id: `prod-${lvl}`,
      label: lvl === 1 ? 'Производство агрегатов' : lvl === 2 ? 'Производство узлов' : lvl === 3 ? 'Производство деталей' : lvl === 4 ? 'Поступление покупной комплектации' : 'Заготовка сырья',
      group: 'production',
      start: iso(start),
      end: iso(end),
      kind: 'production',
      confirmed: true,
    });
  }
  // перемещение и поступление
  const needDt = subWorkingMinutes(release, 1440, windows);
  const shipDt = subWorkingMinutes(needDt, 1440, windows);
  lanes.push({
    id: 'move',
    label: 'Перемещение между сегментами (норматив 1440 мин)',
    group: 'movement',
    start: iso(shipDt),
    end: iso(needDt),
    kind: 'movement',
    confirmed: true,
  });
  milestones.push({ code: 'need', label: 'Возникновение потребности', at: iso(needDt), kind: 'need' });
  milestones.push({ code: 'ship', label: 'Необходимая отправка', at: iso(shipDt), kind: 'ship' });
  return { lanes, milestones };
}

// ── Эксперимент «сдвинуть срок выпуска» ─────────────────────────────────────

export function shiftReleaseExperiment(
  order: CustomerOrder,
  line: OrderLine,
  newReleaseDate: string,
  calendar: PlanningCalendar,
) {
  const master = getMaster();
  const windows = workingWindows(calendar, addDays(parseISO(HORIZON_START), -90), addDays(parseISO(HORIZON_END), 90));
  const product = master.products.find((p) => p.productCode === line.productCode) ?? master.products[0];
  const baseRelease = combineDateTime(line.releaseDate, line.releaseTime);
  const newRelease = combineDateTime(newReleaseDate, line.releaseTime);
  const shiftMs = newRelease.getTime() - baseRelease.getTime();
  const shiftDays = Math.round(shiftMs / 86400000);

  const changed: { materialCode: string; materialName: string; from: string; to: string }[] = [];
  for (const c of product.components) {
    const fromDt = subWorkingMinutes(baseRelease, c.offsetMin, windows);
    const toDt = subWorkingMinutes(newRelease, c.offsetMin, windows);
    if (fromDt.getTime() !== toDt.getTime()) {
      changed.push({
        materialCode: c.componentCode,
        materialName: c.componentName,
        from: fmtDateTime(fromDt).date,
        to: fmtDateTime(toDt).date,
      });
    }
  }
  changed.sort((a, b) => a.materialCode.localeCompare(b.materialCode));
  const earliest = changed.length
    ? { code: changed[0].materialCode, at: changed[0].to }
    : null;
  const criticalLinks = product.components
    .filter((c) => c.offsetMin >= 4 * 1440)
    .slice(0, 8)
    .map((c) => ({
      from: SENDER_BY_LEVEL[c.componentCode.startsWith('ASM-') ? 1 : 2] ?? 'KAMZ',
      to: RECEIVER_BY_LEVEL[1] ?? 'CEH-01',
      material: c.componentName,
      note: `Смещение ${c.offsetMin} мин, критично при сдвиге на ${shiftDays} дн.`,
    }));
  return {
    orderId: order.id,
    originalReleaseDate: line.releaseDate,
    newReleaseDate,
    shiftDays,
    changedRequirements: changed.slice(0, 200),
    earliestAffected: earliest,
    criticalLinks,
    modelOnly: true as const,
  };
}

export function locationName(code: string): string | null {
  const master = getMaster();
  return master.locations.find((l) => l.code === code)?.name ?? null;
}

export function allLocations(): Location[] {
  return getMaster().locations;
}
