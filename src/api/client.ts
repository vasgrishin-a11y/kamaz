import type {
  CalculationRun,
  CustomerOrder,
  DataQualityPayload,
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
import type { Filters } from '../../shared/types.js';

export interface ApiMeta {
  source: 'mock' | 'postgres' | 'clickhouse';
  demo: boolean;
  scenarioId: number;
  runKey: { scenarioId: number; datasetId: string; runId: string } | null;
  portfolioId: string | null;
  generatedAt: string;
  elapsedMs: number;
  warning: string | null;
}

export interface Envelope<T> {
  data: T;
  meta: ApiMeta;
}

export interface PagedOrders {
  orders: CustomerOrder[];
  total: number;
  page: number;
  pageSize: number;
}

export interface RequirementsPage {
  rows: ProductionRequirement[];
  total: number;
  truncated: boolean;
}

const BASE = '/api/v1';

/**
 * Выбор источника данных на клиенте. Значение передаётся параметром `source`
 * в каждом запросе; сервер переключает адаптер без перезапуска и без изменения UI.
 */
let sourceOverride: string | undefined;
export function setSource(s: string | undefined): void {
  sourceOverride = s;
}

/**
 * Идентификатор сессии подключения хранится только в памяти страницы.
 * Пароль — никогда: он уходит в POST /connections/connect и остаётся в RAM сервера.
 */
let sessionId: string | null = null;
export function setSessionId(id: string | null): void {
  sessionId = id;
}
export function getSessionId(): string | null {
  return sessionId;
}

async function request<T>(path: string, init?: RequestInit): Promise<Envelope<T>> {
  const res = await fetch(`${BASE}${path}`, {
    headers: {
      Accept: 'application/json',
      ...(sessionId ? { 'x-db-session': sessionId } : {}),
    },
    ...init,
  });
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error?.message) message = body.error.message;
    } catch {
      /* игнорируем */
    }
    throw new Error(message);
  }
  return (await res.json()) as Envelope<T>;
}

function qs(params: Record<string, unknown>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v == null || v === '') continue;
    sp.set(k, String(v));
  }
  if (sourceOverride) sp.set('source', sourceOverride);
  const s = sp.toString();
  return s ? `?${s}` : '';
}

function filterParams(f: Filters): Record<string, unknown> {
  return {
    scenarioId: f.scenarioId,
    portfolioId: f.portfolioId,
    orderId: f.orderId,
    orderLineId: f.orderLineId,
    productCode: f.productCode,
    materialCode: f.materialCode,
    plantCode: f.plantCode,
    warehouseCode: f.warehouseCode,
    configuration: f.configuration,
    plannedOrderId: f.plannedOrderId,
    senderCode: f.senderCode,
    receiverCode: f.receiverCode,
    level: f.level,
    dateFrom: f.dateFrom,
    dateTo: f.dateTo,
    status: f.status,
    qualityStatus: f.qualityStatus,
    calendar: f.calendar,
    search: f.search,
    runId: f.runKey?.runId,
    datasetId: f.runKey?.datasetId,
  };
}

export const api = {
  health: () => request<{ status: string; adapter: string; health: { ok: boolean; message: string }; demo: boolean }>('/health'),
  connections: () =>
    request<{
      source: string;
      demo: boolean;
      available: boolean;
      message: string;
      warning: string | null;
      config: Record<string, string>;
    }>('/connections/status'),

  // ── Окно настроек подключения: параметры вводятся в UI, пароль — только в RAM сервера ──
  connectionDefaults: () =>
    request<{
      scenarioId: number;
      pg: {
        host: string;
        port: number;
        database: string;
        schema: string;
        user: string;
        metaDatabase: string;
        processingDatabase: string;
        ssl: 'auto' | 'off' | 'insecure' | 'strict';
        passwordSet: boolean;
      };
      ch: {
        url: string;
        user: string;
        database: string;
        readonly: boolean;
        passwordSet: boolean;
      };
    }>('/connections/defaults'),
  connect: (payload: {
    pg?: Record<string, unknown>;
    ch?: Record<string, unknown>;
    scenarioId?: number;
  }) =>
    request<{
      ok: boolean;
      sessionId: string;
      pg: { ok: boolean | null; message: string };
      ch: { ok: boolean | null; message: string };
      session: {
        id: string;
        scenarioId: number;
        pg: Record<string, unknown>;
        ch: Record<string, unknown>;
      };
    }>('/connections/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  disconnect: () =>
    request<{ ok: boolean; session: null }>('/connections/disconnect', { method: 'POST' }),
  versions: () =>
    request<{
      ok: boolean;
      defaultScenarioId: number;
      defaultScenario: string;
      scenarios: { id: number; name: string }[];
      schema: string | null;
      schemaExists: boolean;
      schemas: string[];
      message: string;
    }>('/connections/versions'),
  diagnostics: () =>
    request<{
      generatedAt: string;
      postgres: Record<string, unknown>;
      clickhouse: Record<string, unknown>;
    }>('/connections/diagnostics'),

  scenarios: () => request<PlanningScenario[]>('/scenarios'),
  runs: (scenarioId: number) => request<CalculationRun[]>(`/scenarios/${scenarioId}/runs`),
  portfolios: () => request<TestPortfolio[]>('/portfolios'),
  calendars: () => request<PlanningCalendar[]>('/calendars'),
  locations: () => request<Location[]>('/locations'),

  overview: (f: Filters) => request<OverviewPayload>(`/overview${qs(filterParams(f))}`),
  orders: (f: Filters, page: number, pageSize: number, sortField: string, sortDir: 'asc' | 'desc') =>
    request<PagedOrders>(`/orders${qs({ ...filterParams(f), page, pageSize, sortField, sortDir })}`),
  orderDetail: (orderId: string, lineId: string | null, f: Filters) =>
    request<OrderDetailPayload>(`/orders/${encodeURIComponent(orderId)}${qs({ ...filterParams(f), lineId })}`),
  orderBom: (orderId: string, lineId: string | null, f: Filters) =>
    request<OrderDetailPayload>(`/orders/${encodeURIComponent(orderId)}/bom${qs({ ...filterParams(f), lineId })}`),
  orderRequirements: (orderId: string, lineId: string | null, f: Filters) =>
    request<ProductionRequirement[]>(`/orders/${encodeURIComponent(orderId)}/requirements${qs({ ...filterParams(f), lineId })}`),
  trace: (orderId: string, materialCode: string, f: Filters) =>
    request<RequirementTrace>(`/orders/${encodeURIComponent(orderId)}/trace${qs({ ...filterParams(f), materialCode })}`),

  network: (f: Filters, mode: 'org' | 'tech' | 'order') =>
    request<NetworkPayload>(`/network${qs({ ...filterParams(f), mode })}`),
  requirements: (f: Filters, limit: number) =>
    request<RequirementsPage>(`/requirements${qs({ ...filterParams(f), limit })}`),
  schedule: (
    orderId: string,
    lineId: string | null,
    calendar: string,
    f: Filters,
    opts?: { mode?: 'order' | 'material' | 'division' | 'portfolio'; materialCode?: string | null; receiverCode?: string | null },
  ) =>
    request<SchedulePayload>(
      `/schedule${qs({ ...filterParams(f), orderId, lineId, calendar, mode: opts?.mode ?? 'order', materialCode: opts?.materialCode, receiverCode: opts?.receiverCode })}`,
    ),
  shiftRelease: (orderId: string, lineId: string | null, newDate: string, calendar: string, f: Filters) =>
    request<ShiftExperiment>(`/schedule/shift${qs({ ...filterParams(f), orderId, lineId, calendar, newDate })}`),

  performance: () => request<PerformancePayload>('/performance'),
  dataQuality: (f: Filters) => request<DataQualityPayload>(`/data-quality${qs(filterParams(f))}`),
  validation: (f: Filters) => request<DataQualityPayload>(`/validation${qs(filterParams(f))}`),

  // ── Диагностика подключений (только чтение, учётных данных в ответе нет) ──
  postgresInfo: (schema?: string) =>
    request<{
      ok: boolean;
      message: string;
      serverVersion?: string;
      schema?: string | null;
      schemaCandidates?: string[];
      requestedSchema?: string;
      tables?: string[];
      dataTablesPresent?: string[];
      config: { host: string; port: number; database: string; user: string; schema: string; metaDatabase: string; passwordSet: boolean };
    }>(`/connections/postgres${qs({ schema })}`),
  postgresColumns: (schema: string, table: string) =>
    request<{ schema: string; table: string; columns: { name: string; dataType: string; isNullable: string }[] }>(
      `/connections/postgres/columns${qs({ schema, table })}`,
    ),
  clickhouseInfo: (database?: string) =>
    request<{
      ok: boolean;
      message: string;
      version?: string;
      database?: string | null;
      databases?: string[];
      tables?: string[];
      config: { url: string; user: string; database: string; passwordSet: boolean };
    }>(`/connections/clickhouse${qs({ database })}`),
  clickhouseColumns: (database: string, table: string) =>
    request<{ database: string; table: string; columns: { name: string; type: string }[] }>(
      `/connections/clickhouse/columns${qs({ database, table })}`,
    ),
  testConnection: (source: string, database?: string) =>
    request<{ source: string; ok: boolean; message: string; error?: string }>(
      `/connections/test${qs({ source, database })}`,
    ),

  /** Обязательный формат экспорта КАМАЗ (11 полей), серверный CSV. */
  exportRequirementsUrl: (f: Filters, limit = 20000) =>
    `${BASE}/exports/requirements${qs({ ...filterParams(f), limit })}`,
};
