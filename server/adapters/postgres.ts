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
import { pgListColumns, pgResolveSchema, pgPresentDataTables } from '../db/postgres.js';
import { assertReadOnlySql } from '../db/readonly.js';
import type { SslMode } from '../db/session.js';

export interface PostgresAdapterOptions {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  schema: string;
  ssl: SslMode;
  metaDatabase: string;
  processingDatabase: string;
}

/** Значения по умолчанию — из переменных окружения. */
export function postgresOptionsFromConfig(): PostgresAdapterOptions {
  return {
    host: config.pg.host,
    port: config.pg.port,
    database: config.pg.database,
    user: config.pg.user,
    password: config.pg.password,
    schema: config.pg.schema,
    ssl: config.pg.ssl,
    metaDatabase: config.pg.metaDatabase,
    processingDatabase: config.pg.processingDatabase,
  };
}

export class PostgresDataAdapter implements DataAdapter {
  readonly kind: DataSourceKind = 'postgres';
  private pool: Pool | null = null;
  private metaPool: Pool | null = null;
  private schema: string | null = null;
  private schemaResolved = false;
  private columnCache = new Map<string, Set<string>>();

  private opts: PostgresAdapterOptions;

  constructor(options?: Partial<PostgresAdapterOptions>) {
    this.opts = { ...postgresOptionsFromConfig(), ...options };
    const schema = safeSchema(this.opts.schema);
    if (!schema) throw new AdapterUnavailableError('postgres', `Недопустимое имя схемы: ${this.opts.schema}`);
    if (!this.opts.user) {
      throw new AdapterUnavailableError('postgres', 'PGUSER не задан — адаптер не настроен');
    }
    this.pool = new Pool({
      host: this.opts.host,
      port: this.opts.port,
      user: this.opts.user,
      password: this.opts.password,
      database: this.opts.database,
      max: 4,
      statement_timeout: 20_000,
      query_timeout: 20_000,
      connectionTimeoutMillis: 15_000,
      idleTimeoutMillis: 30_000,
      application_name: 'kamaz-dashboard-readonly',
    });
    // Гарантия режима только чтение на уровне сессии PostgreSQL.
    this.pool.on('connect', (client) => {
      client
        .query('SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY')
        .then(() => client.query('SET statement_timeout = 20000'))
        .catch(() => undefined);
    });
    this.pool.on('error', () => undefined);
  }

  /** Фактическая схема: PGSCHEMA, либо первая public_NNNN с independent_demand. */
  private async resolveSchema(): Promise<string | null> {
    if (!this.schemaResolved) {
      this.schemaResolved = true;
      try {
        const r = await pgResolveSchema(this.pool!, this.opts.schema);
        this.schema = r.schema;
      } catch {
        this.schema = safeSchema(this.opts.schema);
      }
    }
    return this.schema;
  }

  /** Колонки таблицы (для адаптации к фактической схеме). */
  private async columns(table: string): Promise<Set<string>> {
    const key = `${this.schema}.${table}`;
    const cached = this.columnCache.get(key);
    if (cached) return cached;
    const cols = new Set<string>();
    try {
      const list = await pgListColumns(this.pool!, this.schema ?? '', table);
      for (const c of list) cols.add(c.name);
    } catch {
      /* таблица может отсутствовать */
    }
    this.columnCache.set(key, cols);
    return cols;
  }

  /** Подбор значения по списку возможных имён колонок. */
  private pick(row: Record<string, unknown>, names: string[], cols?: Set<string>): unknown {
    for (const n of names) {
      if (cols && !cols.has(n)) continue;
      if (row[n] != null) return row[n];
    }
    return undefined;
  }

  /** Пул к базе метаданных (pgs_app_metadata_db), если она отличается. */
  private async meta(): Promise<Pool | null> {
    if (!this.opts.metaDatabase || this.opts.metaDatabase === this.opts.database) return this.pool;
    if (!this.metaPool) {
      this.metaPool = new Pool({
        host: this.opts.host,
        port: this.opts.port,
        user: this.opts.user,
        password: this.opts.password,
        database: this.opts.metaDatabase,
        max: 2,
        statement_timeout: 15_000,
        query_timeout: 15_000,
        application_name: 'kamaz-dashboard-readonly-meta',
      });
      this.metaPool.on('connect', (client) => {
        client.query('SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY').catch(() => undefined);
      });
    }
    return this.metaPool;
  }

  private async q(sql: string, params: unknown[] = []) {
    if (!this.pool) throw new AdapterUnavailableError('postgres', 'Пул подключения не создан');
    try {
      assertReadOnlySql(sql);
    } catch (e) {
      throw new AdapterQueryError('postgres', (e as Error).message);
    }
    try {
      return await this.pool.query(sql, params);
    } catch (e) {
      throw new AdapterQueryError('postgres', (e as Error).message);
    }
  }

  async health() {
    try {
      await this.q('SELECT 1');
      const schema = await this.resolveSchema();
      const t = schema ? await this.tableExists('independent_demand') : false;
      return {
        ok: true,
        message: `PostgreSQL доступен, схема ${schema ?? '—'} (independent_demand: ${t ? 'есть' : 'нет'})`,
      };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  }

  /** Диагностические сведения о схеме (для экрана подключения). */
  async describe(): Promise<{ schema: string | null; tables: string[]; dataTablesPresent: string[] }> {
    const schema = await this.resolveSchema();
    if (!schema) return { schema: null, tables: [], dataTablesPresent: [] };
    return {
      schema,
      tables: await this.allTables(),
      dataTablesPresent: await pgPresentDataTables(this.pool!, schema),
    };
  }

  /** Все таблицы выбранной схемы. */
  private async allTables(): Promise<string[]> {
    const schema = await this.resolveSchema();
    if (!schema) return [];
    const r = await this.q(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = $1 AND table_type = 'BASE TABLE' ORDER BY table_name`,
      [schema],
    );
    return r.rows.map((x: { table_name: string }) => x.table_name);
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
    const pool = await this.meta().catch(() => null);
    let r: { rows: Record<string, unknown>[] } | null = null;
    if (pool) {
      r = await pool
        .query(
          `SELECT id, name, status FROM ${safeIdent(this.opts.metaDatabase) ?? 'public'}.scenario WHERE id = $1 LIMIT 1`,
          [5066],
        )
        .catch(() => null);
    }
    return {
      id: 5066,
      code: '5066',
      name: r?.rows?.[0]?.name != null ? String(r.rows[0].name) : 'Версия 5066',
      status: r?.rows?.[0]?.status != null ? String(r.rows[0].status) : 'unknown',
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
    const schema = await this.resolveSchema();
    if (!schema) throw new AdapterQueryError('postgres', 'Схема public_NNNN не найдена');
    const cols = await this.columns('sp_heuristic_status');
    const r = await this.q(`SELECT * FROM ${schema}.sp_heuristic_status LIMIT 200`);
    return r.rows.map((row: Record<string, unknown>) => ({
      key: {
        scenarioId: Number(this.pick(row, ['scenario_id', 'scenarioid'], cols) ?? 5066),
        datasetId: String(this.pick(row, ['datasetid', 'dataset_id'], cols) ?? '—'),
        runId: String(this.pick(row, ['runid', 'run_id'], cols) ?? '—'),
        mapperRunId: this.pick(row, ['mapper_run_id'], cols)
          ? String(this.pick(row, ['mapper_run_id'], cols))
          : undefined,
      },
      scenarioId: Number(this.pick(row, ['scenario_id', 'scenarioid'], cols) ?? 5066),
      status: mapStatus(this.pick(row, ['status', 'state'], cols)),
      startedAt: this.pick(row, ['started_at', 'start_time'], cols)
        ? String(this.pick(row, ['started_at', 'start_time'], cols))
        : null,
      finishedAt: this.pick(row, ['finished_at', 'end_time'], cols)
        ? String(this.pick(row, ['finished_at', 'end_time'], cols))
        : null,
      durationMs: this.pick(row, ['duration_ms', 'duration'], cols)
        ? Number(this.pick(row, ['duration_ms', 'duration'], cols))
        : null,
      ordersIn: this.pick(row, ['orders_in', 'ordersin'], cols)
        ? Number(this.pick(row, ['orders_in', 'ordersin'], cols))
        : null,
      ordersOut: this.pick(row, ['orders_out', 'ordersout'], cols)
        ? Number(this.pick(row, ['orders_out', 'ordersout'], cols))
        : null,
      requirementRows: this.pick(row, ['requirement_rows', 'rows_out'], cols)
        ? Number(this.pick(row, ['requirement_rows', 'rows_out'], cols))
        : null,
      errorCount: this.pick(row, ['error_count', 'errors'], cols)
        ? Number(this.pick(row, ['error_count', 'errors'], cols))
        : null,
      calendarCode: this.pick(row, ['calendar', 'calendar_code'], cols)
        ? String(this.pick(row, ['calendar', 'calendar_code'], cols))
        : null,
      portfolioId: this.pick(row, ['portfolio_id', 'portfolio'], cols)
        ? String(this.pick(row, ['portfolio_id', 'portfolio'], cols))
        : null,
      note: `Фактические данные PostgreSQL (схема ${schema}).`,
      demo: false,
    }));
  }

  async getPortfolios(): Promise<TestPortfolio[]> {
    const schema = await this.resolveSchema();
    if (!schema) return [];
    const hasDemand = await this.tableExists('independent_demand');
    if (!hasDemand) return [];
    const cols = await this.columns('independent_demand');
    const scenarioCol = [...cols].find((c) => c === 'scenario_id' || c === 'scenarioid') ?? null;
    const rows = await this.q(
      `SELECT ${scenarioCol ? scenarioCol : 'NULL AS scenario_id'}, COUNT(*)::int AS cnt
         FROM ${schema}.independent_demand
        ${scenarioCol ? 'GROUP BY 1' : ''}
        ORDER BY 1`,
    );
    return rows.rows.map((r: Record<string, unknown>) => {
      const scenarioId = Number(r.scenario_id ?? 5066);
      const id = `p${scenarioId}`;
      return {
        id,
        name: `Портфель ${scenarioId} — фактические данные PostgreSQL`,
        orderCount: Number(r.cnt ?? 0),
        description: `Схема ${schema}, таблица independent_demand. Заказы считаются по документам сбыта.`,
        variants: [],
        source: 'postgres' as const,
      };
    });
  }

  async getCalendars(): Promise<PlanningCalendar[]> {
    const schema = await this.resolveSchema();
    if (!schema || !(await this.tableExists('calendar'))) {
      return [];
    }
    const r = await this.q(`SELECT * FROM ${schema}.calendar LIMIT 100`);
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
    const schema = await this.resolveSchema();
    if (!schema || !(await this.tableExists('loc'))) return [];
    const r = await this.q(`SELECT * FROM ${schema}.loc LIMIT 500`);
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
    const schema = await this.resolveSchema();
    if (!schema) throw new AdapterQueryError('postgres', 'Схема public_NNNN не найдена');
    if (!(await this.tableExists('independent_demand'))) {
      throw new AdapterQueryError('postgres', 'Таблица independent_demand не найдена');
    }
    const cols = await this.columns('independent_demand');
    const offset = (query.page - 1) * query.pageSize;
    const totalRow = await this.q(`SELECT COUNT(*)::int AS cnt FROM ${schema}.independent_demand`);
    const r = await this.q(
      `SELECT * FROM ${schema}.independent_demand
        ORDER BY 1
        LIMIT $1 OFFSET $2`,
      [query.pageSize, offset],
    );
    const orders: CustomerOrder[] = r.rows.map((row: Record<string, unknown>) => ({
      id: String(this.pick(row, ['order_id', 'demand_id', 'id'], cols) ?? ''),
      orderId: String(this.pick(row, ['order_id', 'demand_id', 'id'], cols) ?? ''),
      scenarioId: Number(this.pick(row, ['scenario_id', 'scenarioid'], cols) ?? 5066),
      portfolioId: String(this.pick(row, ['portfolio_id', 'portfolio'], cols) ?? ''),
      productCode: String(this.pick(row, ['item', 'product', 'sku'], cols) ?? ''),
      productName: String(this.pick(row, ['item_name', 'product_name', 'name'], cols) ?? ''),
      quantity: Number(this.pick(row, ['qty', 'quantity', 'demand_qty'], cols) ?? 0),
      uom: String(this.pick(row, ['uom', 'unit'], cols) ?? 'шт'),
      releaseDate: String(this.pick(row, ['period', 'date', 'need_date'], cols) ?? ''),
      releaseTime: '07:00',
      releaseWeek: 0,
      plantCode: String(this.pick(row, ['loc', 'plant', 'location'], cols) ?? ''),
      shipToCode: null,
      priority: Number(this.pick(row, ['priority'], cols) ?? 0),
      status: 'unknown',
      source: 'postgres' as const,
    }));
    return {
      orders,
      total: Number(totalRow.rows?.[0]?.cnt ?? orders.length),
      page: query.page,
      pageSize: query.pageSize,
    };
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
    const schema = await this.resolveSchema();
    if (!schema || !(await this.tableExists('tlane_mot'))) {
      throw new AdapterQueryError('postgres', 'Таблица tlane_mot не найдена');
    }
    const r = await this.q(`SELECT * FROM ${schema}.tlane_mot LIMIT 2000`);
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
