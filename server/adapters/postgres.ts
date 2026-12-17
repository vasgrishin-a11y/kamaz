/**
 * Адаптер PostgreSQL (только чтение).
 *
 * БД: pgs_app_data_db, схема public_NNNN. Все запросы параметризованы;
 * имя схемы проходит строгую валидацию (см. config.safeSchema).
 * Никаких INSERT/UPDATE/DELETE/DDL — только SELECT.
 *
 * Реальное подключение проверяется отдельно (см. docs/README «Подключение к In.Plan»).
 */

import { Pool } from 'pg';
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
import { AdapterQueryError, AdapterUnavailableError } from './errors.js';
import { config, safeSchema, safeIdent } from '../config.js';

export class PostgresDataAdapter implements DataAdapter {
  readonly kind: DataSourceKind = 'postgres';
  private pool: Pool | null = null;
  private schema: string;

  constructor() {
    const schema = safeSchema(config.pg.schema);
    if (!schema) throw new AdapterUnavailableError('postgres', `Недопустимое имя схемы: ${config.pg.schema}`);
    this.schema = schema;
    if (!config.pg.user) {
      throw new AdapterUnavailableError('postgres', 'PGUSER не задан — адаптер не настроен');
    }
    this.pool = new Pool({
      host: config.pg.host,
      port: config.pg.port,
      user: config.pg.user,
      password: config.pg.password,
      database: config.pg.database,
      max: 4,
      statement_timeout: 20_000,
      query_timeout: 20_000,
    });
  }

  private async q(sql: string, params: unknown[] = []) {
    if (!this.pool) throw new AdapterUnavailableError('postgres', 'Пул подключения не создан');
    try {
      return await this.pool.query(sql, params);
    } catch (e) {
      throw new AdapterQueryError('postgres', (e as Error).message);
    }
  }

  async health() {
    try {
      await this.q('SELECT 1');
      const t = await this.tableExists('independent_demand');
      return {
        ok: true,
        message: `PostgreSQL доступен, схема ${this.schema} (independent_demand: ${t ? 'есть' : 'нет'})`,
      };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  }

  /** Проверка наличия таблицы в схеме. Используется вместо слепой интерполяции имён. */
  async tableExists(table: string): Promise<boolean> {
    const name = safeIdent(table);
    if (!name) return false;
    const r = await this.q(
      `SELECT 1 FROM information_schema.tables WHERE table_schema = $1 AND table_name = $2 LIMIT 1`,
      [this.schema, name],
    );
    return (r.rowCount ?? 0) > 0;
  }

  async getScenario(): Promise<PlanningScenario> {
    const meta = config.pg.metaDatabase;
    const r = await this.q(
      `SELECT id, name, status FROM ${safeIdent(meta) ?? 'public'}.scenario WHERE id = $1 LIMIT 1`,
      [5066],
    ).catch(() => null);
    return {
      id: 5066,
      code: '5066',
      name: r?.rows?.[0]?.name ?? 'Версия 5066',
      status: r?.rows?.[0]?.status ?? 'unknown',
      horizonStart: '2026-11-01',
      horizonEnd: '2026-12-31',
      processProfileId: 105,
      processProfileName: 'Order Based (ОСГ)',
      source: 'postgres',
    };
  }

  async getRuns(): Promise<CalculationRun[]> {
    // Таблица истории запусков уточняется по выгрузке (см. docs/db-extraction-request.md, блок 2).
    // Пока используем фактически заполненную таблицу статуса эвристики.
    if (!(await this.tableExists('sp_heuristic_status'))) {
      throw new AdapterQueryError('postgres', 'Таблица sp_heuristic_status не найдена в схеме');
    }
    const r = await this.q(`SELECT * FROM ${this.schema}.sp_heuristic_status LIMIT 200`);
    return r.rows.map((row: Record<string, unknown>) => ({
      key: {
        scenarioId: Number(row.scenario_id ?? 5066),
        datasetId: String(row.datasetid ?? row.dataset_id ?? '—'),
        runId: String(row.runid ?? row.run_id ?? '—'),
        mapperRunId: row.mapper_run_id ? String(row.mapper_run_id) : undefined,
      },
      scenarioId: Number(row.scenario_id ?? 5066),
      status: mapStatus(row.status),
      startedAt: row.started_at ? String(row.started_at) : null,
      finishedAt: row.finished_at ? String(row.finished_at) : null,
      durationMs: row.duration_ms ? Number(row.duration_ms) : null,
      ordersIn: row.orders_in ? Number(row.orders_in) : null,
      ordersOut: row.orders_out ? Number(row.orders_out) : null,
      requirementRows: row.requirement_rows ? Number(row.requirement_rows) : null,
      errorCount: row.error_count ? Number(row.error_count) : null,
      calendarCode: row.calendar ? String(row.calendar) : null,
      portfolioId: row.portfolio_id ? String(row.portfolio_id) : null,
      note: 'Фактические данные PostgreSQL (схема public_5066).',
      demo: false,
    }));
  }

  async getPortfolios(): Promise<TestPortfolio[]> {
    const runs = await this.getRuns();
    const map = new Map<string, number>();
    for (const r of runs) {
      if (r.portfolioId) map.set(r.portfolioId, (map.get(r.portfolioId) ?? 0) + 1);
    }
    return [...map.entries()].map(([id, cnt]) => ({
      id,
      name: `Портфель ${id} (${cnt} запусков)`,
      orderCount: 0,
      description: 'Портфель определён по фактическим запускам в PostgreSQL.',
      variants: [],
      source: 'postgres',
    }));
  }

  async getCalendars(): Promise<PlanningCalendar[]> {
    if (!(await this.tableExists('calendar'))) {
      return [];
    }
    const r = await this.q(`SELECT * FROM ${this.schema}.calendar LIMIT 100`);
    // детали дней — из time_profile; здесь только заголовки
    return r.rows.map((row: Record<string, unknown>) => ({
      code: String(row.code ?? 'W8') as PlanningCalendar['code'],
      name: String(row.name ?? String(row.code ?? 'Календарь')),
      days: [],
      dayStartMinute: 420,
      confirmed: true,
      note: null,
    }));
  }

  async getLocations(): Promise<Location[]> {
    if (!(await this.tableExists('loc'))) return [];
    const r = await this.q(`SELECT * FROM ${this.schema}.loc LIMIT 500`);
    return r.rows.map((row: Record<string, unknown>) => ({
      code: String(row.code ?? row.loc ?? ''),
      name: String(row.name ?? row.description ?? String(row.code ?? '')),
      type: 'plant',
      parentCode: null,
      region: null,
      source: 'postgres' as const,
    }));
  }

  async getOverview(_filters: Filters): Promise<OverviewPayload> {
    throw new AdapterQueryError(
      'postgres',
      'getOverview требует уточнения маппинга таблиц (см. docs/source-mapping.md). Используйте mock-режим или предоставьте выгрузку схемы.',
    );
  }

  async getOrders(query: OrderQuery): Promise<PagedOrders> {
    if (!(await this.tableExists('independent_demand'))) {
      throw new AdapterQueryError('postgres', 'Таблица independent_demand не найдена');
    }
    const offset = (query.page - 1) * query.pageSize;
    const r = await this.q(
      `SELECT * FROM ${this.schema}.independent_demand
        ORDER BY 1
        LIMIT $${1} OFFSET $${2}`,
      [query.pageSize, offset],
    );
    const orders: CustomerOrder[] = r.rows.map((row: Record<string, unknown>) => ({
      id: String(row.order_id ?? row.demand_id ?? ''),
      orderId: String(row.order_id ?? row.demand_id ?? ''),
      scenarioId: Number(row.scenario_id ?? 5066),
      portfolioId: String(row.portfolio_id ?? ''),
      productCode: String(row.item ?? row.product ?? ''),
      productName: String(row.item_name ?? row.product ?? ''),
      quantity: Number(row.qty ?? row.quantity ?? 0),
      uom: String(row.uom ?? 'шт'),
      releaseDate: String(row.period ?? row.date ?? ''),
      releaseTime: '07:00',
      releaseWeek: 0,
      plantCode: String(row.loc ?? ''),
      shipToCode: null,
      priority: Number(row.priority ?? 0),
      status: 'unknown',
      source: 'postgres',
    }));
    return { orders, total: orders.length, page: query.page, pageSize: query.pageSize };
  }

  async getOrderDetail(): Promise<OrderDetailPayload> {
    throw new AdapterQueryError('postgres', 'Позаказная детализация требует уточнения маппинга (docs/source-mapping.md).');
  }

  async getOrderBom(): Promise<OrderDetailPayload> {
    throw new AdapterQueryError('postgres', 'getOrderBom требует уточнения маппинга (docs/source-mapping.md).');
  }

  async getOrderRequirements(): Promise<ProductionRequirement[]> {
    throw new AdapterQueryError('postgres', 'getOrderRequirements требует уточнения маппинга (docs/source-mapping.md).');
  }

  async getRequirementTrace(): Promise<RequirementTrace> {
    throw new AdapterQueryError('postgres', 'getRequirementTrace требует уточнения маппинга (docs/source-mapping.md).');
  }

  async getNetwork(_filters: Filters, _mode: 'org' | 'tech' | 'order'): Promise<NetworkPayload> {
    if (!(await this.tableExists('tlane_mot'))) {
      throw new AdapterQueryError('postgres', 'Таблица tlane_mot не найдена');
    }
    const r = await this.q(`SELECT * FROM ${this.schema}.tlane_mot LIMIT 2000`);
    return {
      nodes: [],
      edges: r.rows.map((row: Record<string, unknown>, i: number) => ({
        id: `LN-${i}`,
        fromCode: String(row.from_loc ?? ''),
        toCode: String(row.to_loc ?? ''),
        materialCode: row.item ? String(row.item) : null,
        quantity: row.qty ? Number(row.qty) : null,
        uom: row.uom ? String(row.uom) : null,
        durationMin: row.duration_min ? Number(row.duration_min) : null,
        mode: row.mode ? String(row.mode) : null,
        confirmed: true,
        source: 'postgres' as const,
      })),
      warnings: [],
      mode: _mode,
      source: 'postgres',
      demo: false,
    };
  }

  async getRequirements(): Promise<{ rows: ProductionRequirement[]; total: number; truncated: boolean }> {
    throw new AdapterQueryError('postgres', 'getRequirements требует уточнения маппинга (docs/source-mapping.md).');
  }

  async getSchedule(): Promise<SchedulePayload> {
    throw new AdapterQueryError('postgres', 'getSchedule требует уточнения маппинга (docs/source-mapping.md).');
  }

  async shiftRelease(): Promise<ShiftExperiment> {
    throw new AdapterQueryError(
      'postgres',
      'Модельный эксперимент «сдвинуть срок выпуска» не выполняется на реальных данных: он не должен влиять на результаты In.Plan. Доступен в mock-режиме.',
    );
  }

  async getPerformance(): Promise<PerformancePayload> {
    const runs = await this.getRuns();
    return {
      portfolios: [],
      hypothesis: [],
      passport: null,
      stages: [],
      completeness: null,
      source: 'postgres',
      demo: false,
      ...({ runs } as object),
    } as unknown as PerformancePayload;
  }

  async getDataQuality(_filters: Filters): Promise<DataQualityPayload> {
    return {
      validations: [],
      lineage: [
        { field: '*', label: 'Все поля', source: 'postgres', table: null, column: null, note: 'Маппинг уточняется по выгрузке схемы.' },
      ],
      source: 'postgres',
      demo: false,
    };
  }
}

function mapStatus(v: unknown): CalculationRun['status'] {
  const s = String(v ?? '').toLowerCase();
  if (s.includes('success') || s.includes('done') || s.includes('ok')) return 'success';
  if (s.includes('run') || s.includes('progress')) return 'running';
  if (s.includes('fail') || s.includes('error')) return 'failed';
  if (s.includes('partial')) return 'partial';
  if (s.includes('empty') || s.includes('none') || s === '') return 'no_data';
  return 'unknown';
}
