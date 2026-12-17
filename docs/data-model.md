# Модель данных

Единый контракт — `shared/types.ts`. Ниже — сущности, ключи и происхождение.

## Идентификация и прослеживаемость

Сквозной путь, который нельзя терять:

```
сценарий → запуск → клиентский заказ → позиция → ветвь BOM → компонент → плановая потребность
```

Составной идентификатор строки потребности (mock):

```
datasetId : runId : orderLineId : bomPath(‘>’)
```

Обязательные поля происхождения: `scenarioId`, `datasetId`, `runId`, `order_id`, `order_line_id`,
код продукта, путь раскрытия BOM, код материала, завод, склад, время потребности, источник записи.

**Правило:** если исходная таблица не содержит `order_id`, псевдосвязь по продукту и дате не строится;
показывается статус «Прослеживаемость не подтверждена».

## Сущности

| Сущность | Ключ | Основные атрибуты | Источник |
|---|---|---|---|
| `PlanningScenario` | `id` (5066) | code, name, horizon, processProfileId | метаданные / mock |
| `CalculationRun` | `RunKey{scenarioId, datasetId, runId, mapperRunId}` | status, startedAt, durationMs, ordersIn/Out, requirementRows, calendarCode | журнал запусков |
| `TestPortfolio` | `id` (p12000) | orderCount, variants | договорённость / запуски |
| `CustomerOrder` | `orderId` | productCode, quantity, releaseDate/Time, plant, status, priority | independent_demand |
| `OrderLine` | `orderId + lineId` | productCode, quantity, releaseDate/Time, releaseWeek | independent_demand |
| `Product` / `Material` | `code` | name, kind, uom, phantom, purchase | item, sku, bom |
| `Location` | `code` | name, type (plant/shop/warehouse), parent | loc |
| `BomVariant` / `BomComponent` | product + parent + component | qtyPer, uom, phantom, operation, offsetMin | bom / optimizer_bom |
| `BomExplosionNode` | `lineId + path` | level, qty, uom, phantom, offsetMin | вычисляется |
| `ProductionRequirement` | `datasetId:runId:lineId:path` | planOrderId, orderId, lineId, material, plant, warehouse, qty, uom, needDate/Time, sender, receiver | sp_heuristic_out_* |
| `TransportLane` | `id` | from, to, material, qty, durationMin, confirmed | tlane_mot, tlane_prod_mot |
| `PlanningCalendar` | `code` (W8/D5/TAT) | days[], dayStartMinute | calendar, time_profile |
| `CalculationValidation` | `code` | severity, message, count | проверки |
| `PerformanceMetric` | portfolioId + runId | durationMs, ordersPerSecond, rowsPerSecond | журнал запусков |
| `CalculationPassport` | scenarioId + datasetId + runId | профиль процесса, период, календарь, целевой/фактический объём | журнал запусков |
| `CalculationStage` | runId + key | startMs, endMs, durationMs, status | журнал процессов |
| `CalculationCompleteness` | runId | ordersIn/Result/Full/Partial/Missing, rowsWithTrace | проверки |
| `DataLineage` | field | table, column, note | маппинг |

## Составной ключ запуска

Одного `runid` может быть недостаточно: используется `datasetId + runId` и, при наличии,
`mapper_run_id`. Записи разных запусков не смешиваются (в ClickHouse — `FINAL` + выбор последней
версии по `update_date_time`/`mapper_run_id`).

## Единицы измерения

Единицы не смешиваются без конверсии: у каждой строки потребности есть `uom`. В демо-модели сырьё — `кг`,
остальное — `шт`. Конверсии в демо нет; при загрузке реальных данных нужна проверка конверсий.
