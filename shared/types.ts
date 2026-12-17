/**
 * Единый предметный контракт данных КАМАЗ / In.Plan.
 *
 * Ни один UI-компонент не работает с таблицами PostgreSQL/ClickHouse напрямую:
 * адаптер приводит источник к этим типам, далее работает только доменная модель.
 *
 * Сущности и их происхождение описаны в docs/data-model.md.
 */

// ── Идентификаторы и происхождение ─────────────────────────────────────────

export type DataSourceKind = 'mock' | 'postgres' | 'clickhouse';

export type RunStatus =
  | 'success'
  | 'partial'
  | 'running'
  | 'failed'
  | 'no_data'
  | 'unknown';

/** Составной ключ запуска: одного runid может быть недостаточно. */
export interface RunKey {
  scenarioId: number;
  datasetId: string;
  runId: string;
  mapperRunId?: string;
}

export interface PlanningScenario {
  id: number;
  code: string;
  name: string;
  status: string;
  horizonStart: string; // ISO date
  horizonEnd: string; // ISO date
  processProfileId?: number;
  processProfileName?: string;
  source: DataSourceKind;
}

export interface CalculationRun {
  key: RunKey;
  scenarioId: number;
  status: RunStatus;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  ordersIn: number | null;
  ordersOut: number | null;
  requirementRows: number | null;
  errorCount: number | null;
  calendarCode: string | null;
  portfolioId: string | null;
  airflowRunId?: string | null;
  note?: string;
  /** true — это демонстрационный (mock) результат, а не фактический результат In.Plan. */
  demo: boolean;
}

export interface TestPortfolio {
  id: string;
  name: string;
  orderCount: number;
  description: string;
  /** Варианты состава изделия, участвующие в портфеле. */
  variants: string[];
  source: DataSourceKind;
}

// ── Справочники ─────────────────────────────────────────────────────────────

export type LocationType = 'plant' | 'shop' | 'warehouse' | 'supplier' | 'customer';

export interface Location {
  code: string;
  name: string;
  type: LocationType;
  parentCode: string | null;
  region: string | null;
  source: DataSourceKind;
}

export type MaterialKind = 'finished' | 'assembly' | 'semifinished' | 'component' | 'raw' | 'phantom';

export interface Material {
  code: string;
  name: string;
  kind: MaterialKind;
  uom: string; // шт, кг, м, л ...
  phantom: boolean;
  purchase: boolean;
  source: DataSourceKind;
}

// ── Спрос и спецификации ────────────────────────────────────────────────────

export interface CustomerOrder {
  id: string;
  orderId: string;
  scenarioId: number;
  portfolioId: string;
  productCode: string;
  productName: string;
  quantity: number;
  uom: string;
  releaseDate: string; // YYYY-MM-DD
  releaseTime: string; // HH:mm
  releaseWeek: number;
  plantCode: string;
  shipToCode: string | null;
  priority: number;
  status: string;
  source: DataSourceKind;
}

export interface OrderLine {
  id: string;
  orderId: string;
  lineId: string;
  productCode: string;
  productName: string;
  quantity: number;
  uom: string;
  releaseDate: string;
  releaseTime: string;
  releaseWeek: number;
}

export interface BomComponent {
  parentCode: string;
  componentCode: string;
  componentName: string;
  qtyPer: number;
  uom: string;
  phantom: boolean;
  operationCode: string | null;
  operationName: string | null;
  offsetMin: number;
  alternativeGroup: string | null;
  source: DataSourceKind;
}

export interface BomVariant {
  productCode: string;
  productName: string;
  variantCode: string;
  components: BomComponent[];
  source: DataSourceKind;
}

/** Узел раскрытия BOM для конкретного заказа/позиции/ветви. */
export interface BomExplosionNode {
  id: string;
  orderId: string;
  lineId: string;
  path: string[]; // коды от корня до узла
  level: number;
  parentCode: string | null;
  code: string;
  name: string;
  kind: MaterialKind;
  qty: number;
  uom: string;
  phantom: boolean;
  operationCode: string | null;
  operationName: string | null;
  offsetMin: number;
  source: DataSourceKind;
}

// ── Потребности ─────────────────────────────────────────────────────────────

export interface ProductionRequirement {
  id: string;
  scenarioId: number;
  datasetId: string;
  runId: string;
  planOrderId: string;
  customerOrderId: string;
  orderLineId: string;
  materialCode: string;
  materialName: string;
  plantCode: string;
  warehouseCode: string | null;
  quantity: number;
  uom: string;
  needDate: string;
  needTime: string;
  receiverCode: string | null;
  senderCode: string | null;
  bomPath: string[];
  level: number;
  phantom: boolean;
  source: DataSourceKind;
}

/** Плечо сети: отправитель → получатель. */
export interface TransportLane {
  id: string;
  fromCode: string;
  toCode: string;
  materialCode: string | null;
  quantity: number | null;
  uom: string | null;
  durationMin: number | null;
  mode: string | null;
  confirmed: boolean;
  source: DataSourceKind;
}

export interface NetworkNode {
  code: string;
  name: string;
  type: LocationType | 'product' | 'operation';
  orderCount: number;
  materialCount: number;
  dataConfirmed: boolean;
  source: DataSourceKind;
}

// ── Календарь и время ───────────────────────────────────────────────────────

export type CalendarCode = 'W8' | 'D5' | 'TAT';

export interface CalendarDay {
  date: string;
  working: boolean;
  weight: number;
}

export interface PlanningCalendar {
  code: CalendarCode;
  name: string;
  days: CalendarDay[];
  /** Граница производственных суток: 07:00–06:59. */
  dayStartMinute: number; // 420
  confirmed: boolean;
  note: string | null;
}

// ── Качество и производительность ───────────────────────────────────────────

export type Severity = 'error' | 'warning' | 'info';

export interface CalculationValidation {
  code: string;
  severity: Severity;
  message: string;
  count: number;
  example: string | null;
  source: DataSourceKind;
}

export interface PerformanceMetric {
  portfolioId: string;
  runId: string;
  scenarioId: number;
  status: RunStatus;
  ordersIn: number;
  ordersOut: number;
  requirementRows: number;
  durationMs: number | null;
  errorCount: number;
  ordersPerSecond: number | null;
  rowsPerSecond: number | null;
  startedAt: string | null;
  finishedAt?: string | null;
  calendarCode?: string | null;
  demo: boolean;
  note: string | null;
}

export interface DataLineage {
  field: string;
  label: string;
  source: DataSourceKind;
  table: string | null;
  column: string | null;
  note: string | null;
}

// ── Агрегаты для экранов ────────────────────────────────────────────────────

export interface OverviewKpi {
  /** Целевой тестовый портфель (12 000 заказов). */
  targetOrders: number;
  /** Фактически загруженные в расчёт заказы. */
  loadedOrders: number;
  /** Заказанные автомобили (сумма количеств по позициям). */
  vehiclesOrdered: number;
  /** Сформированные индивидуальные плановые заказы. */
  planOrders: number;
  ordersInPortfolio: number;
  ordersConfirmed: number;
  /** Применённые сквозные спецификации. */
  specCount: number;
  /** Уникальные материалы в потребности. */
  uniqueMaterials: number;
  requirementRows: number;
  maxBomDepth: number;
  /** Задействованные подразделения. */
  divisionsCount: number;
  /** Доля строк с подтверждённой позаказной прослеживаемостью, %. */
  traceabilityPct: number;
  issues: number;
  definitions: Record<string, string>;
}

export interface FlowStage {
  key: string;
  label: string;
  objectCount: number;
  rowCount: number;
  volume: number | null;
  uom: string | null;
  color: string;
}

export interface WeeklyBucket {
  week: number;
  label: string;
  orders: number;
  planOrders: number;
  requirements: number;
}

export interface DivisionBucket {
  code: string;
  name: string;
  requirements: number;
  volume: number | null;
  share: number;
}

export interface OverviewPayload {
  kpi: OverviewKpi;
  flow: FlowStage[];
  links: { from: string; to: string; value: number; label?: string }[];
  weekly: WeeklyBucket[];
  divisions: DivisionBucket[];
  orders: CustomerOrder[];
  source: DataSourceKind;
  demo: boolean;
}

export interface OrderDetailPayload {
  order: CustomerOrder;
  lines: OrderLine[];
  bom: BomExplosionNode[];
  requirements: ProductionRequirement[];
  maxDepth: number;
  issueCount: number;
  source: DataSourceKind;
  demo: boolean;
}

/** Обратная прослеживаемость: какие автомобили и заказы зависят от материала. */
export interface RequirementDependant {
  planOrderId: string;
  customerOrderId: string;
  orderLineId: string;
  materialCode: string;
  quantity: number;
  uom: string;
  needDate: string;
  receiverCode: string | null;
}

export interface RequirementTrace {
  requirement: ProductionRequirement;
  chain: { code: string; name: string; qty: number; offsetMin: number; role: string }[];
  /** Ограниченная выборка зависимостей (демо). */
  dependants: RequirementDependant[];
  dependantsTruncated: boolean;
  explanation: {
    customerOrder: string;
    parentNode: string;
    consumptionRate: number | null;
    sourceQty: number;
    computedNeed: number;
    dateOffsetMin: number;
    sender: string | null;
    receiver: string | null;
    rateKnown: boolean;
  };
}

export interface NetworkPayload {
  nodes: NetworkNode[];
  edges: TransportLane[];
  warnings: CalculationValidation[];
  mode: 'org' | 'tech' | 'order';
  source: DataSourceKind;
  demo: boolean;
}

export interface ScheduleLane {
  id: string;
  label: string;
  group: string;
  start: string; // ISO
  end: string;
  kind: 'order' | 'production' | 'movement' | 'receipt';
  confirmed: boolean;
}

export interface SchedulePayload {
  lanes: ScheduleLane[];
  milestones: {
    code: string;
    label: string;
    at: string;
    kind: 'release' | 'need' | 'ship' | 'receipt' | 'operation';
  }[];
  calendar: PlanningCalendar;
  source: DataSourceKind;
  demo: boolean;
}

export interface ShiftExperiment {
  orderId: string;
  originalReleaseDate: string;
  newReleaseDate: string;
  shiftDays: number;
  changedRequirements: { materialCode: string; materialName: string; from: string; to: string }[];
  earliestAffected: { code: string; at: string } | null;
  criticalLinks: { from: string; to: string; material: string; note: string }[];
  modelOnly: true;
}

/** Блок A. Паспорт расчёта. */
export interface CalculationPassport {
  scenarioId: number;
  scenarioCode: string;
  processProfile: string;
  processProfileId: number;
  portfolioId: string;
  datasetId: string;
  runId: string;
  startedAt: string | null;
  finishedAt: string | null;
  planningPeriod: { from: string; to: string };
  calendarCode: string | null;
  status: RunStatus;
  targetVolume: number;
  processedVolume: number;
  demo: boolean;
}

/** Блок C. Этап выполнения алгоритма. */
export interface CalculationStage {
  key: string;
  label: string;
  startMs: number;
  endMs: number;
  durationMs: number | null;
  status: 'no_data' | 'success' | 'error';
  note: string | null;
}

/** Блок D. Полнота расчёта. */
export interface CalculationCompleteness {
  ordersIn: number;
  ordersInResult: number;
  ordersWithFullNeeds: number;
  ordersPartial: number;
  ordersMissing: number;
  rowsTotal: number;
  rowsWithTrace: number;
  note: string | null;
}

export interface PerformancePayload {
  portfolios: {
    id: string;
    name: string;
    orderCount: number;
    runs: PerformanceMetric[];
    status: RunStatus;
  }[];
  hypothesis: {
    key: string;
    title: string;
    status: 'not_checked' | 'in_progress' | 'confirmed' | 'confirmed_with_limits' | 'not_confirmed' | 'error';
    criteria: string;
    evidence: string | null;
  }[];
  passport: CalculationPassport | null;
  stages: CalculationStage[];
  completeness: CalculationCompleteness | null;
  source: DataSourceKind;
  demo: boolean;
}

export interface DataQualityPayload {
  validations: CalculationValidation[];
  lineage: DataLineage[];
  source: DataSourceKind;
  demo: boolean;
}

export interface Filters {
  scenarioId: number | null;
  runKey: RunKey | null;
  portfolioId: string | null;
  orderId: string | null;
  orderLineId: string | null;
  productCode: string | null;
  materialCode: string | null;
  plantCode: string | null;
  warehouseCode: string | null;
  /** Конфигурация изделия. */
  configuration: string | null;
  /** Плановый заказ (индивидуальный автомобиль). */
  plannedOrderId: string | null;
  /** Подразделение-отправитель. */
  senderCode: string | null;
  /** Подразделение-получатель. */
  receiverCode: string | null;
  level: number | null;
  dateFrom: string | null;
  dateTo: string | null;
  status: string | null;
  /** Статус качества данных. */
  qualityStatus: string | null;
  calendar: CalendarCode;
  search: string;
}

export interface ApiMeta {
  source: DataSourceKind;
  demo: boolean;
  scenarioId: number;
  runKey: RunKey | null;
  portfolioId: string | null;
  generatedAt: string;
  elapsedMs: number;
  warning: string | null;
}
