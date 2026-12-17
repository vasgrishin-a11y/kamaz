/**
 * Контракт адаптера источника данных.
 *
 * Все адаптеры (mock / postgres / clickhouse) отдают одни и те же типизированные
 * предметные сущности. UI не знает, откуда пришли данные, — только `meta.source`.
 */

import type {
  CalculationRun,
  DataQualityPayload,
  DataSourceKind,
  NetworkPayload,
  OrderDetailPayload,
  OverviewPayload,
  PerformancePayload,
  PlanningScenario,
  PlanningCalendar,
  ProductionRequirement,
  SchedulePayload,
  ShiftExperiment,
  TestPortfolio,
  Location,
  CustomerOrder,
} from '../../shared/types.js';
import type { Filters } from '../../shared/types.js';

export interface OrderQuery {
  filters: Filters;
  page: number;
  pageSize: number;
  sort: { field: string; dir: 'asc' | 'desc' };
}

export interface PagedOrders {
  orders: CustomerOrder[];
  total: number;
  page: number;
  pageSize: number;
}

export type ScheduleMode = 'order' | 'material' | 'division' | 'portfolio';

export interface ScheduleModeOptions {
  mode?: ScheduleMode;
  materialCode?: string | null;
  receiverCode?: string | null;
}

export interface DataAdapter {
  readonly kind: DataSourceKind;
  health(): Promise<{ ok: boolean; message: string }>;

  getScenario(): Promise<PlanningScenario>;
  getRuns(scenarioId: number): Promise<CalculationRun[]>;
  getPortfolios(): Promise<TestPortfolio[]>;
  getCalendars(): Promise<PlanningCalendar[]>;
  getLocations(): Promise<Location[]>;

  getOverview(filters: Filters): Promise<OverviewPayload>;
  getOrders(query: OrderQuery): Promise<PagedOrders>;
  getOrderDetail(orderId: string, lineId: string | null, filters: Filters): Promise<OrderDetailPayload>;
  getOrderBom(orderId: string, lineId: string | null, filters: Filters): Promise<OrderDetailPayload>;
  getOrderRequirements(orderId: string, lineId: string | null, filters: Filters): Promise<ProductionRequirement[]>;
  getRequirementTrace(orderId: string, materialCode: string, filters: Filters): Promise<import('../../shared/types.js').RequirementTrace>;

  getNetwork(filters: Filters, mode: 'org' | 'tech' | 'order'): Promise<NetworkPayload>;
  getRequirements(filters: Filters, limit: number): Promise<{ rows: ProductionRequirement[]; total: number; truncated: boolean }>;
  getSchedule(
    orderId: string,
    lineId: string | null,
    calendar: string,
    opts?: ScheduleModeOptions,
  ): Promise<SchedulePayload>;
  shiftRelease(orderId: string, lineId: string | null, newDate: string, calendar: string): Promise<ShiftExperiment>;

  getPerformance(): Promise<PerformancePayload>;
  getDataQuality(filters: Filters): Promise<DataQualityPayload>;
}
