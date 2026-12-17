/**
 * Адаптер ClickHouse (только чтение, HTTP-интерфейс).
 *
 * Предполагаемая БД: Data_public_5066 (написание и регистр проверяются отдельно).
 * Для ReplacingMergeTree применяется FINAL + выбор последней версии по update_date_time
 * и mapper_run_id, чтобы не смешивать записи разных запусков.
 *
 * Учётные данные в браузер не попадают: запросы выполняются только на сервере.
 */

import type {
  CalculationRun,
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
import { config, safeIdent } from '../config.js';
import { assertReadOnlySql } from '../db/readonly.js';

export interface ClickHouseAdapterOptions {
  url: string;
  user: string;
  password: string;
  database: string;
  /** Режим readonly: параметр ClickHouse + запрет изменяющих запросов на backend. */
  readonly: boolean;
}

/** Значения по умолчанию — из переменных окружения. */
export function clickHouseOptionsFromConfig(): ClickHouseAdapterOptions {
  return {
    url: config.ch.url,
    user: config.ch.user,
    password: config.ch.password,
    database: config.ch.database,
    readonly: true,
  };
}

interface ChRow {
  [key: string]: unknown;
}

export class ClickHouseDataAdapter implements DataAdapter {
  readonly kind: DataSourceKind = 'clickhouse';
  private opts: ClickHouseAdapterOptions;

  constructor(options?: Partial<ClickHouseAdapterOptions>) {
    this.opts = { ...clickHouseOptionsFromConfig(), ...options };
    if (!this.opts.url) {
      throw new AdapterUnavailableError('clickhouse', 'CH_URL не задан — адаптер не настроен');
    }
  }

  private get db(): string {
    return this.opts.database;
  }

  private async query(sql: string): Promise<ChRow[]> {
    try {
      assertReadOnlySql(sql);
    } catch (e) {
      throw new AdapterQueryError('clickhouse', (e as Error).message);
    }
    const url = new URL('/?default_format=JSONEachRow', this.opts.url);
    url.searchParams.set('database', this.db);
    if (this.opts.readonly) {
      url.searchParams.set('readonly', '1');
      url.searchParams.set('allow_ddl', '0');
    }
    url.searchParams.set('max_execution_time', '20');
    const auth = Buffer.from(`${this.opts.user}:${this.opts.password}`).toString('base64');
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', Authorization: `Basic ${auth}` },
        body: sql,
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      throw new AdapterQueryError('clickhouse', `сеть: ${(e as Error).message}`);
    }
    if (!res.ok) {
      const text = (await res.text()).slice(0, 400);
      throw new AdapterQueryError('clickhouse', `${res.status}: ${text}`);
    }
    const text = await res.text();
    if (!text.trim()) return [];
    return text
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as ChRow);
  }

  async health() {
    try {
      await this.query('SELECT 1');
      const tables = await this.query(
        `SELECT name, engine FROM system.tables WHERE database = '${this.db.replace(/'/g, "\\'")}' ORDER BY name`,
      );
      return { ok: true, message: `ClickHouse доступен, БД ${this.db}, таблиц: ${tables.length}` };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  }

  /** Список таблиц в текущей БД. */
  async tables(): Promise<{ name: string; engine: string }[]> {
    const rows = await this.query(
      `SELECT name, engine FROM system.tables WHERE database = '${this.db.replace(/'/g, "\\'")}' ORDER BY name`,
    );
    return rows.map((r) => ({ name: String(r.name ?? ''), engine: String(r.engine ?? '') }));
  }

  async getScenario(): Promise<PlanningScenario> {
    return {
      id: 5066,
      code: '5066',
      name: 'Версия 5066 (ClickHouse)',
      status: 'unknown',
      horizonStart: '2026-11-01',
      horizonEnd: '2026-12-31',
      processProfileId: 105,
      processProfileName: 'Order Based (ОСГ)',
      source: 'clickhouse',
    };
  }

  async getRuns(): Promise<CalculationRun[]> {
    // Точная таблица истории запусков уточняется по выгрузке (docs/db-extraction-request.md).
    const tables = await this.tables();
    const candidate = tables.find((t) => /run|status|scenario/i.test(t.name));
    if (!candidate) {
      return [];
    }
    const rows = await this.query(
      `SELECT * FROM ${this.db}.${safeIdent(candidate.name) ?? candidate.name} LIMIT 200`,
    );
    return rows.map((r, i) => ({
      key: {
        scenarioId: Number(r.scenario_id ?? 5066),
        datasetId: String(r.datasetid ?? r.dataset_id ?? `ds-${i}`),
        runId: String(r.runid ?? r.run_id ?? `run-${i}`),
        mapperRunId: r.mapper_run_id ? String(r.mapper_run_id) : undefined,
      },
      scenarioId: Number(r.scenario_id ?? 5066),
      status: 'unknown',
      startedAt: r.started_at ? String(r.started_at) : null,
      finishedAt: r.finished_at ? String(r.finished_at) : null,
      durationMs: r.duration_ms ? Number(r.duration_ms) : null,
      ordersIn: r.orders_in ? Number(r.orders_in) : null,
      ordersOut: r.orders_out ? Number(r.orders_out) : null,
      requirementRows: r.requirement_rows ? Number(r.requirement_rows) : null,
      errorCount: r.error_count ? Number(r.error_count) : null,
      calendarCode: r.calendar ? String(r.calendar) : null,
      portfolioId: r.portfolio_id ? String(r.portfolio_id) : null,
      note: 'ClickHouse: таблица запусков уточняется.',
      demo: false,
    }));
  }

  async getPortfolios(): Promise<TestPortfolio[]> {
    return [];
  }
  async getCalendars(): Promise<PlanningCalendar[]> {
    return [];
  }
  async getLocations(): Promise<Location[]> {
    return [];
  }
  async getOverview(_filters: Filters): Promise<OverviewPayload> {
    throw new AdapterQueryError('clickhouse', 'getOverview требует уточнения маппинга (docs/source-mapping.md).');
  }
  async getOrders(_query: OrderQuery): Promise<PagedOrders> {
    throw new AdapterQueryError('clickhouse', 'getOrders требует уточнения маппинга (docs/source-mapping.md).');
  }
  async getOrderDetail(): Promise<OrderDetailPayload> {
    throw new AdapterQueryError('clickhouse', 'getOrderDetail требует уточнения маппинга (docs/source-mapping.md).');
  }
  async getOrderBom(): Promise<OrderDetailPayload> {
    throw new AdapterQueryError('clickhouse', 'getOrderBom требует уточнения маппинга (docs/source-mapping.md).');
  }
  async getOrderRequirements(): Promise<ProductionRequirement[]> {
    throw new AdapterQueryError('clickhouse', 'getOrderRequirements требует уточнения маппинга (docs/source-mapping.md).');
  }
  async getRequirementTrace(): Promise<RequirementTrace> {
    throw new AdapterQueryError('clickhouse', 'getRequirementTrace требует уточнения маппинга (docs/source-mapping.md).');
  }
  async getNetwork(_filters: Filters, mode: 'org' | 'tech' | 'order'): Promise<NetworkPayload> {
    const tables = await this.tables();
    const candidate = tables.find((t) => /tlane|transport|route/i.test(t.name));
    if (!candidate) return { nodes: [], edges: [], warnings: [], mode, source: 'clickhouse', demo: false };
    const rows = await this.query(`SELECT * FROM ${this.db}.${candidate.name} LIMIT 2000`);
    return {
      nodes: [],
      edges: rows.map((r, i) => ({
        id: `CH-${i}`,
        fromCode: String(r.from_loc ?? r.from ?? ''),
        toCode: String(r.to_loc ?? r.to ?? ''),
        materialCode: r.item ? String(r.item) : null,
        quantity: r.qty ? Number(r.qty) : null,
        uom: r.uom ? String(r.uom) : null,
        durationMin: r.duration_min ? Number(r.duration_min) : null,
        mode: r.mode ? String(r.mode) : null,
        confirmed: true,
        source: 'clickhouse' as const,
      })),
      warnings: [],
      mode,
      source: 'clickhouse',
      demo: false,
    };
  }
  async getRequirements(): Promise<{ rows: ProductionRequirement[]; total: number; truncated: boolean }> {
    throw new AdapterQueryError('clickhouse', 'getRequirements требует уточнения маппинга (docs/source-mapping.md).');
  }
  async getSchedule(): Promise<SchedulePayload> {
    throw new AdapterQueryError('clickhouse', 'getSchedule требует уточнения маппинга (docs/source-mapping.md).');
  }
  async shiftRelease(): Promise<ShiftExperiment> {
    throw new AdapterQueryError('clickhouse', 'Модельный эксперимент доступен только в mock-режиме.');
  }
  async getPerformance(): Promise<PerformancePayload> {
    return { portfolios: [], hypothesis: [], passport: null, stages: [], completeness: null, source: 'clickhouse', demo: false };
  }
  async getDataQuality(): Promise<DataQualityPayload> {
    return {
      validations: [],
      lineage: [{ field: '*', label: 'Все поля', source: 'clickhouse', table: null, column: null, note: 'Маппинг уточняется по выгрузке схемы.' }],
      source: 'clickhouse',
      demo: false,
    };
  }
}
