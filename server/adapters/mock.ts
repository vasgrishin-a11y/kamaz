/**
 * Адаптер демонстрационных данных.
 *
 * Полностью автономен: не требует БД и сети. Все пять вкладки читают один и тот же
 * согласованный набор, сгенерированный из фиксированного seed.
 */

import type {
  CalculationRun,
  CustomerOrder,
  DataQualityPayload,
  DataSourceKind,
  Filters,
  Location,
  NetworkPayload,
  OrderDetailPayload,
  OverviewPayload,
  PerformancePayload,
  PlanningCalendar,
  PlanningScenario,
  ProductionRequirement,
  RequirementTrace,
  SchedulePayload,
  ShiftExperiment,
  TestPortfolio,
} from '../../shared/types.js';
import type { DataAdapter, OrderQuery, PagedOrders } from './types.js';
import {
  PORTFOLIOS,
  SCENARIO,
  buildNetwork,
  buildSchedule,
  explodeOrderLine,
  getPortfolio,
  getPortfolioMeta,
  getRunKeyFor,
  shiftReleaseExperiment,
} from '../mock/generator.js';
import { getMaster } from '../mock/master.js';

const EMPTY_FILTERS: Filters = {
  scenarioId: 5066,
  runKey: null,
  portfolioId: null,
  orderId: null,
  orderLineId: null,
  productCode: null,
  materialCode: null,
  plantCode: null,
  warehouseCode: null,
  level: null,
  dateFrom: null,
  dateTo: null,
  status: null,
  calendar: 'W8',
  search: '',
};

export class MockDataAdapter implements DataAdapter {
  readonly kind: DataSourceKind = 'mock';

  async health() {
    return { ok: true, message: 'Демонстрационные данные (mock), БД не требуется' };
  }

  async getScenario(): Promise<PlanningScenario> {
    return SCENARIO;
  }

  async getRuns(): Promise<CalculationRun[]> {
    const runs: CalculationRun[] = [];
    for (const p of PORTFOLIOS) {
      const data = getPortfolio(p.id);
      if (data) runs.push(...data.runs);
    }
    return runs;
  }

  async getPortfolios(): Promise<TestPortfolio[]> {
    return PORTFOLIOS;
  }

  async getCalendars(): Promise<PlanningCalendar[]> {
    return getMaster().calendars;
  }

  async getLocations(): Promise<Location[]> {
    return getMaster().locations;
  }

  async getOverview(filters: Filters): Promise<OverviewPayload> {
    const portfolio = this.resolvePortfolio(filters);
    const orders = this.filterOrders(portfolio.orders.map((r) => r.order), filters).slice(0, 200);
    return {
      kpi: {
        ordersInPortfolio: portfolio.kpi.ordersInPortfolio,
        ordersConfirmed: portfolio.kpi.ordersConfirmed,
        planOrders: portfolio.kpi.planOrders,
        requirementRows: portfolio.kpi.requirementRows,
        maxBomDepth: portfolio.kpi.maxBomDepth,
        issues: portfolio.kpi.issues,
        definitions: {
          ordersInPortfolio: 'Число клиентских заказов в выбранном тестовом портфеле.',
          ordersConfirmed:
            'Заказы, для которых сформирован план и все потребности прослеживаются до заказа. Наличие строки в реестре само по себе не подтверждает заказ.',
          planOrders: 'Сформированные плановые производственные заказы (по позициям клиентских заказов).',
          requirementRows: 'Строки потребности в компонентах после раскрытия многоуровневой спецификации.',
          maxBomDepth: 'Максимальная глубина раскрытия BOM (уровней от готового изделия до сырья).',
          issues: 'Обнаруженные проблемы и нарушения качества данных (см. вкладку «Производительность»).',
        },
      },
      flow: portfolio.flow,
      links: portfolio.links,
      weekly: portfolio.weekly,
      divisions: portfolio.divisions,
      orders,
      source: 'mock',
      demo: true,
    };
  }

  async getOrders(query: OrderQuery): Promise<PagedOrders> {
    const portfolio = this.resolvePortfolio(query.filters);
    const all = this.filterOrders(portfolio.orders.map((r) => r.order), query.filters);
    const sorted = this.sortOrders(all, query.sort);
    const start = (query.page - 1) * query.pageSize;
    return {
      orders: sorted.slice(start, start + query.pageSize),
      total: sorted.length,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async getOrderDetail(orderId: string, lineId: string | null, filters: Filters): Promise<OrderDetailPayload> {
    const portfolio = this.resolvePortfolio(filters);
    const rec = portfolio.orders.find((r) => r.order.id === orderId) ?? portfolio.orders[0];
    const line = rec.lines.find((l) => l.id === lineId || l.lineId === lineId) ?? rec.lines[0];
    const calendar = this.resolveCalendar(filters);
    const runKey = getRunKeyFor(portfolio.meta.id, filters.runKey?.runId ?? 'RUN-5066-A');
    const { nodes, requirements, maxDepth } = explodeOrderLine(rec.order, line, calendar, runKey);
    const issueCount = portfolio.validations.reduce((a, v) => a + v.count, 0);
    return {
      order: rec.order,
      lines: rec.lines,
      bom: nodes,
      requirements,
      maxDepth,
      issueCount,
      source: 'mock',
      demo: true,
    };
  }

  async getOrderBom(orderId: string, lineId: string | null, filters: Filters): Promise<OrderDetailPayload> {
    return this.getOrderDetail(orderId, lineId, filters);
  }

  async getOrderRequirements(orderId: string, lineId: string | null, filters: Filters): Promise<ProductionRequirement[]> {
    const detail = await this.getOrderDetail(orderId, lineId, filters);
    return detail.requirements;
  }

  async getRequirementTrace(orderId: string, materialCode: string, filters: Filters): Promise<RequirementTrace> {
    const portfolio = this.resolvePortfolio(filters);
    const rec = portfolio.orders.find((r) => r.order.id === orderId) ?? portfolio.orders[0];
    const line = rec.lines[0];
    const calendar = this.resolveCalendar(filters);
    const runKey = getRunKeyFor(portfolio.meta.id, filters.runKey?.runId ?? 'RUN-5066-A');
    const { nodes, requirements } = explodeOrderLine(rec.order, line, calendar, runKey);
    const node = nodes.find((n) => n.code === materialCode) ?? nodes[nodes.length - 1];
    const req = requirements.find((r) => r.materialCode === materialCode) ?? requirements[requirements.length - 1];
    const chain = node.path.map((code, i) => {
      const n = nodes.find((x) => x.code === code && x.level === i) ?? nodes[i];
      return { code, name: n?.name ?? code, qty: n?.qty ?? 0, offsetMin: n?.offsetMin ?? 0, role: i === 0 ? 'Заказ' : `Уровень ${i}` };
    });
    const parent = node.parentCode ? nodes.find((n) => n.code === node.parentCode) : null;
    const comp = getMaster().products
      .find((p) => p.productCode === line.productCode)
      ?.components.find((c) => c.componentCode === node.code);
    return {
      requirement: req,
      chain,
      explanation: {
        customerOrder: rec.order.id,
        parentNode: parent?.name ?? '—',
        consumptionRate: comp?.qtyPer ?? null,
        sourceQty: parent?.qty ?? rec.order.quantity,
        computedNeed: node.qty,
        dateOffsetMin: node.offsetMin,
        sender: req.senderCode,
        receiver: req.receiverCode,
        rateKnown: !!comp,
      },
    };
  }

  async getNetwork(filters: Filters, mode: 'org' | 'tech' | 'order'): Promise<NetworkPayload> {
    const portfolio = this.resolvePortfolio(filters);
    const master = getMaster();
    const built = buildNetwork(portfolio.meta.id, mode === 'order' ? (filters.orderId ?? null) : null, master);
    const nodes = built.nodes;
    const edges = mode === 'tech' ? built.edges.filter((e) => e.fromCode.startsWith('CEH') || e.toCode.startsWith('CEH')) : built.edges;
    return {
      nodes,
      edges,
      warnings: portfolio.validations,
      mode,
      source: 'mock',
      demo: true,
    };
  }

  async getRequirements(filters: Filters, limit: number): Promise<{ rows: ProductionRequirement[]; total: number; truncated: boolean }> {
    const portfolio = this.resolvePortfolio(filters);
    const calendar = this.resolveCalendar(filters);
    const runKey = getRunKeyFor(portfolio.meta.id, filters.runKey?.runId ?? 'RUN-5066-A');
    const rows: ProductionRequirement[] = [];
    const sampleOrders = portfolio.orders.slice(0, 40);
    for (const rec of sampleOrders) {
      for (const line of rec.lines) {
        const { requirements } = explodeOrderLine(rec.order, line, calendar, runKey);
        rows.push(...requirements);
        if (rows.length >= limit) break;
      }
      if (rows.length >= limit) break;
    }
    const filtered = this.filterRequirements(rows, filters);
    return {
      rows: filtered.slice(0, limit),
      total: portfolio.kpi.requirementRows,
      truncated: portfolio.kpi.requirementRows > limit,
    };
  }

  async getSchedule(orderId: string, lineId: string | null, calendarCode: string): Promise<SchedulePayload> {
    const master = getMaster();
    const portfolio = this.resolvePortfolio({ ...EMPTY_FILTERS, portfolioId: null });
    const rec = portfolio.orders.find((r) => r.order.id === orderId) ?? portfolio.orders[0];
    const line = rec.lines.find((l) => l.id === lineId || l.lineId === lineId) ?? rec.lines[0];
    const calendar = master.calendars.find((c) => c.code === calendarCode) ?? master.calendars[0];
    const { lanes, milestones } = buildSchedule(rec.order, line, calendar);
    return { lanes, milestones, calendar, source: 'mock', demo: true };
  }

  async shiftRelease(orderId: string, lineId: string | null, newDate: string, calendarCode: string): Promise<ShiftExperiment> {
    const master = getMaster();
    const portfolio = this.resolvePortfolio({ ...EMPTY_FILTERS, portfolioId: null });
    const rec = portfolio.orders.find((r) => r.order.id === orderId) ?? portfolio.orders[0];
    const line = rec.lines.find((l) => l.id === lineId || l.lineId === lineId) ?? rec.lines[0];
    const calendar = master.calendars.find((c) => c.code === calendarCode) ?? master.calendars[0];
    return shiftReleaseExperiment(rec.order, line, newDate, calendar);
  }

  async getPerformance(): Promise<PerformancePayload> {
    const portfolios = PORTFOLIOS.map((p) => {
      const data = getPortfolio(p.id)!;
      return {
        id: p.id,
        name: p.name,
        orderCount: p.orderCount,
        runs: data.performance,
        status: data.performance.some((r) => r.status === 'no_data') ? ('no_data' as const) : ('success' as const),
      };
    });
    return {
      portfolios,
      hypothesis: [
        {
          key: 'end_to_end',
          title: 'Сквозной расчёт многоуровневой потребности технически возможен',
          status: 'in_progress',
          criteria: 'Потребность каждой строки прослеживается до клиентского заказа и позиции SD на всех уровнях BOM.',
          evidence: 'В демо-модели прослеживаемость подтверждена; для реального запуска 5066 — не проверено.',
        },
        {
          key: 'complex_bom',
          title: 'Сложные спецификации корректно раскрываются',
          status: 'in_progress',
          criteria: 'Глубина ≥ 5 уровней, фантомные компоненты не превращаются в производственные заказы, циклов нет.',
          evidence: 'Демо-модель: до 5 уровней, фантомы помечены. Фактический состав КАМАЗ не загружен.',
        },
        {
          key: 'volume_12000',
          title: 'Целевой объём заказов обрабатывается за приемлемое время',
          status: 'not_checked',
          criteria: 'Портфель 12 000 заказов рассчитан In.Plan, результаты заполнены, время расчёта зафиксировано.',
          evidence: null,
        },
      ],
      source: 'mock',
      demo: true,
    };
  }

  async getDataQuality(filters: Filters): Promise<DataQualityPayload> {
    const portfolio = this.resolvePortfolio(filters);
    return {
      validations: portfolio.validations,
      lineage: [
        { field: 'scenario_id', label: 'Версия плана', source: 'mock', table: 'scenario', column: 'id', note: 'В реальном режиме — БД метаданных.' },
        { field: 'datasetId/runId', label: 'Запуск расчёта', source: 'mock', table: 'calculation_run', column: 'datasetid, runid', note: 'Составной ключ запуска.' },
        { field: 'order_id / order_line_id', label: 'Клиентский заказ и позиция', source: 'mock', table: 'independent_demand', column: 'order_id, line_id', note: 'При отсутствии — «Прослеживаемость не подтверждена».' },
        { field: 'bom_path', label: 'Путь раскрытия BOM', source: 'mock', table: 'bom', column: 'parent, component', note: 'Позиция строки в ветви спецификации.' },
        { field: 'need_date/need_time', label: 'Дата и время потребности', source: 'mock', table: 'sp_heuristic_out_production', column: 'period, time', note: 'Точность до минуты, граница суток 07:00.' },
      ],
      source: 'mock',
      demo: true,
    };
  }

  // ── Внутренние помощники ──────────────────────────────────────────────────

  private resolvePortfolio(filters: Filters) {
    const id = filters.portfolioId ?? 'p12000';
    return getPortfolio(id) ?? getPortfolio('p12000')!;
  }

  private resolveCalendar(filters: Filters) {
    const master = getMaster();
    return master.calendars.find((c) => c.code === filters.calendar) ?? master.calendars[0];
  }

  private filterOrders(orders: CustomerOrder[], filters: Filters): CustomerOrder[] {
    const s = filters.search.trim().toLowerCase();
    return orders.filter((o) => {
      if (filters.portfolioId && o.portfolioId !== filters.portfolioId) return false;
      if (filters.plantCode && o.plantCode !== filters.plantCode) return false;
      if (filters.status && o.status !== filters.status) return false;
      if (filters.productCode && o.productCode !== filters.productCode) return false;
      if (filters.dateFrom && o.releaseDate < filters.dateFrom) return false;
      if (filters.dateTo && o.releaseDate > filters.dateTo) return false;
      if (s) {
        const hay = `${o.orderId} ${o.productName} ${o.productCode} ${o.shipToCode ?? ''}`.toLowerCase();
        if (!hay.includes(s)) return false;
      }
      return true;
    });
  }

  private sortOrders(orders: CustomerOrder[], sort: { field: string; dir: 'asc' | 'desc' }): CustomerOrder[] {
    const dir = sort.dir === 'desc' ? -1 : 1;
    const key = sort.field;
    return orders.slice().sort((a, b) => {
      const av = (a as unknown as Record<string, unknown>)[key];
      const bv = (b as unknown as Record<string, unknown>)[key];
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
      return String(av ?? '').localeCompare(String(bv ?? ''), 'ru') * dir;
    });
  }

  private filterRequirements(rows: ProductionRequirement[], filters: Filters): ProductionRequirement[] {
    return rows.filter((r) => {
      if (filters.plantCode && r.plantCode !== filters.plantCode) return false;
      if (filters.materialCode && r.materialCode !== filters.materialCode) return false;
      if (filters.dateFrom && r.needDate < filters.dateFrom) return false;
      if (filters.dateTo && r.needDate > filters.dateTo) return false;
      if (filters.level != null && r.level !== filters.level) return false;
      return true;
    });
  }
}

export function portfolioName(id: string): string {
  return getPortfolioMeta(id)?.name ?? id;
}
