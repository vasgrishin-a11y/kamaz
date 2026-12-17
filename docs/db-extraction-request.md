# Запрос на выгрузку данных по версии In.Plan 5066

> Этот документ — готовый промпт для ДБА/аналитика, у которого есть доступ к In.Plan.
> Нужно выполнить запросы и прислать результат **файлами** (DDL — `.sql`, выборки — `.csv`/`.json`,
> метаданные — `.md`). Промежуточные «не найдено» тоже фиксируются — это важно для реестра
> неопределённостей. Ничего не менять в БД: только `SELECT` и служебные запросы к `information_schema`.

## Контекст, который надо передать вместе с запросом

- Сценарий (версия плана): `scenario_id = 5066`.
- PostgreSQL: БД `pgs_app_data_db`, схема `public_5066` (проверить точное написание и регистр).
- БД метаданных: `pgs_app_metadata_db` (уточнить схему сценария и истории изменений).
- ClickHouse: предполагаемая БД `Data_public_5066` (проверить фактическое написание и регистр).
- Профиль процесса: `Order Based (ОСГ)`, `id = 105`.
- Горизонт: 01.11.2026–31.12.2026, 61 календарный день.
- Тестовые портфели: 120 / 1 200 / 12 000 заказов.
- Нужно **только чтение**. Никаких `INSERT/UPDATE/DELETE/DDL`.

---

## Блок 1. Инвентаризация схемы `public_5066`

### 1.1. Список таблиц и их размер

```sql
SELECT table_name,
       pg_size_pretty(pg_total_relation_size(('public_5066.' || quote_ident(table_name))::regclass)) AS total_size,
       (SELECT count(*) FROM information_schema.columns c
         WHERE c.table_schema = 'public_5066' AND c.table_name = t.table_name) AS col_cnt
FROM information_schema.tables t
WHERE table_schema = 'public_5066' AND table_type = 'BASE TABLE'
ORDER BY table_name;
```

### 1.2. DDL ключевых таблиц

Сгенерировать DDL через `pg_dump --schema-only --schema=public_5066` (только для БД `pgs_app_data_db`)
и прислать файлом. Если `pg_dump` недоступен — прислать результат:

```sql
SELECT table_name, ordinal_position, column_name, data_type, character_maximum_length,
       numeric_precision, numeric_scale, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public_5066'
ORDER BY table_name, ordinal_position;
```

### 1.3. Первичные ключи и индексы

```sql
SELECT t.relname AS table_name, i.relname AS index_name, a.amname AS index_type,
       pg_get_indexdef(i.oid) AS definition
FROM pg_class t
JOIN pg_index ix ON t.oid = ix.indrelid
JOIN pg_class i ON i.oid = ix.indexrelid
JOIN pg_am a ON a.oid = i.relam
JOIN pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = 'public_5066' AND t.relkind = 'r'
ORDER BY t.relname, i.relname;
```

### 1.4. Ограничения (PK/FK/UNIQUE/CHECK)

```sql
SELECT conrelid::regclass AS table_name, conname, contype, pg_get_constraintdef(oid) AS def
FROM pg_constraint c
JOIN pg_namespace n ON n.oid = c.connamespace
WHERE n.nspname = 'public_5066'
ORDER BY conrelid::regclass::text, contype;
```

### 1.5. Справочники и кандидаты на таблицы результатов

Проверить фактическое наличие и число строк (подставить имена из списка; отсутствующие — зафиксировать):

```sql
SELECT 'item' AS t, count(*) FROM public_5066.item
UNION ALL SELECT 'loc', count(*) FROM public_5066.loc
UNION ALL SELECT 'sku', count(*) FROM public_5066.sku
UNION ALL SELECT 'res', count(*) FROM public_5066.res
UNION ALL SELECT 'calendar', count(*) FROM public_5066.calendar
UNION ALL SELECT 'time_profile', count(*) FROM public_5066.time_profile
UNION ALL SELECT 'independent_demand', count(*) FROM public_5066.independent_demand
UNION ALL SELECT 'bom', count(*) FROM public_5066.bom
UNION ALL SELECT 'optimizer_bom', count(*) FROM public_5066.optimizer_bom
UNION ALL SELECT 'tlane_mot', count(*) FROM public_5066.tlane_mot
UNION ALL SELECT 'tlane_prod_mot', count(*) FROM public_5066.tlane_prod_mot
UNION ALL SELECT 'sp_heuristic_in_demand', count(*) FROM public_5066.sp_heuristic_in_demand
UNION ALL SELECT 'sp_heuristic_in_production', count(*) FROM public_5066.sp_heuristic_in_production
UNION ALL SELECT 'sp_heuristic_in_stock', count(*) FROM public_5066.sp_heuristic_in_stock
UNION ALL SELECT 'sp_heuristic_in_transport', count(*) FROM public_5066.sp_heuristic_in_transport
UNION ALL SELECT 'sp_heuristic_in_purchase', count(*) FROM public_5066.sp_heuristic_in_purchase
UNION ALL SELECT 'sp_heuristic_out_demand', count(*) FROM public_5066.sp_heuristic_out_demand
UNION ALL SELECT 'sp_heuristic_out_production', count(*) FROM public_5066.sp_heuristic_out_production
UNION ALL SELECT 'sp_heuristic_out_stock', count(*) FROM public_5066.sp_heuristic_out_stock
UNION ALL SELECT 'sp_heuristic_out_transport', count(*) FROM public_5066.sp_heuristic_out_transport
UNION ALL SELECT 'sp_heuristic_out_purchase', count(*) FROM public_5066.sp_heuristic_out_purchase
UNION ALL SELECT 'sp_heuristic_periods', count(*) FROM public_5066.sp_heuristic_periods
UNION ALL SELECT 'sp_heuristic_status', count(*) FROM public_5066.sp_heuristic_status
UNION ALL SELECT 'marking_demand', count(*) FROM public_5066.marking_demand
UNION ALL SELECT 'demand_coverage', count(*) FROM public_5066.demand_coverage
UNION ALL SELECT 'plords_h', count(*) FROM public_5066.plords_h
UNION ALL SELECT 'plords_o', count(*) FROM public_5066.plords_o
UNION ALL SELECT 'plords_p', count(*) FROM public_5066.plords_p;
```

---

## Блок 2. Метаданные сценария и история запусков

### 2.1. Сценарий 5066

```sql
-- схема уточняется по information_schema: найти таблицы вида scenario*, process*, profile*
SELECT * FROM pgs_app_metadata_db.public.scenario WHERE id = 5066;      -- уточнить схему/имя
SELECT * FROM pgs_app_metadata_db.public.scenario_changes
WHERE scenario_id = 5066 ORDER BY changed_at DESC LIMIT 100;
```

### 2.2. История запусков / datasetid / runid

Найти таблицы, где есть `datasetid`, `runid`, `mapper_run_id`, `airflow`, `dag`, `process`, `profile_id`.
Прислать: `scenario_id`, `datasetid`, `runid`, `mapper_run_id`, `process_profile_id`, статус,
время старта/финиша, длительность, автор, комментарий. Ограничить последними 50 записями по 5066.

```sql
-- пример, уточнить имена по факту
SELECT * FROM <meta>.calculation_run WHERE scenario_id = 5066 ORDER BY started_at DESC LIMIT 50;
```

---

## Блок 3. Справочники (мастер-данные) для КАМАЗ

Прислать **полные** выгрузки небольших справочников в CSV:

- `item` (код, наименование, тип, единица измерения, флаг фантома, признак покупного/производимого);
- `loc` (код, наименование, тип: завод/цех/склад, родитель, признак Татарстан);
- `sku`, `res` (код, наименование, нормативная длительность, календар/профиль времени);
- `calendar`, `time_profile` + веса (`weight1`) по дням горизонта 01.11.2026–31.12.2026;
- связи завод–склад–цех (организационная иерархия).

Прислать по каждой таблице: первые 20 строк + общее число строк + список колонок.

---

## Блок 4. Спрос и спецификации

### 4.1. `independent_demand` / `marking_demand`

```sql
SELECT * FROM public_5066.independent_demand LIMIT 50;   -- + count(*)
SELECT * FROM public_5066.marking_demand LIMIT 50;
```

Нужны колонки: заказ, позиция заказа, продукт, количество, единица, дата/неделя выпуска,
растение/получатель, приоритет, `demandtype`. Прислать агрегат: число заказов, число позиций,
разбивка по продуктам и по неделям.

### 4.2. BOM

```sql
SELECT * FROM public_5066.bom LIMIT 100;
SELECT * FROM public_5066.optimizer_bom LIMIT 100;
```

Нужны: родитель, компонент, количество на единицу, единица, операция/передел, флаг фантома,
признак альтернативы, версия/дата вступления в силу. Прислать агрегат: число уровней,
число уникальных компонентов, число вариантов состава.

### 4.3. Перемещения и маршруты

```sql
SELECT * FROM public_5066.tlane_mot LIMIT 50;
SELECT * FROM public_5066.tlane_prod_mot LIMIT 50;
```

Нужны: отправитель, получатель, материал/продукт, длительность (мин), вид транспорта,
тип связи (подтверждённая/предполагаемая).

---

## Блок 5. Результаты эвристики / планирования

По каждой таблице `sp_heuristic_out_*`, `plords_*`, `demand_coverage`, `sp_heuristic_status`:

```sql
SELECT * FROM public_5066.sp_heuristic_out_demand LIMIT 100;
SELECT * FROM public_5066.sp_heuristic_out_production LIMIT 100;
SELECT * FROM public_5066.sp_heuristic_out_stock LIMIT 100;
SELECT * FROM public_5066.sp_heuristic_out_transport LIMIT 100;
SELECT * FROM public_5066.sp_heuristic_out_purchase LIMIT 100;
SELECT * FROM public_5066.sp_heuristic_periods LIMIT 100;
SELECT * FROM public_5066.sp_heuristic_status LIMIT 100;
SELECT * FROM public_5066.plords_h LIMIT 100;
SELECT * FROM public_5066.plords_o LIMIT 100;
SELECT * FROM public_5066.plords_p LIMIT 100;
```

Прислать по каждой: DDL, первые 100 строк, общее число строк, разбивку по `datasetid`/`runid`/статусу.

**Особенно важно:** подтвердить, какие таблицы действительно заполнены для 5066 и для каких
`datasetid`/`runid`. Если расчёт не выполнялся — так и написать.

---

## Блок 6. ClickHouse

```sql
SELECT database, name, engine, total_rows, total_bytes
FROM system.tables WHERE database LIKE 'Data_public%' OR database LIKE '%5066%';

SHOW TABLES FROM Data_public_5066;         -- уточнить фактическое имя БД
```

Для каждой таблицы результата: `DESCRIBE TABLE`, число строк, пример 10 строк с
`FINAL`-логикой (`UPDATE_DATE_TIME`, `MAPPER_RUN_ID`). Зафиксировать точное написание
базы/таблиц и регистр.

---

## Блок 7. Что прислать в итоге (структура файлов)

```
inplan-5066-dump/
  01-schema/
    tables.csv            # блок 1.1
    columns.csv           # блок 1.2
    indexes.sql           # блок 1.3
    constraints.sql       # блок 1.4
    row_counts.csv        # блок 1.5
  02-metadata/
    scenario.json         # блок 2.1
    runs.csv              # блок 2.2
  03-master/
    item.csv  loc.csv  sku.csv  res.csv  calendar.csv  time_profile.csv
  04-demand-bom/
    independent_demand_sample.csv  bom_sample.csv  optimizer_bom_sample.csv
    tlane_mot_sample.csv  tlane_prod_mot_sample.csv
    bom_stats.json
  05-results/
    <table_name>.sql      # DDL
    <table_name>_sample.csv
    <table_name>_counts.json
  06-clickhouse/
    tables.csv  describe_<t>.sql  samples/
  07-notes.md             # что не найдено, что непонятно, догадки НЕ писать
```

## Блок 8. Открытые вопросы, на которые нужен ответ текстом

1. Какая БД/схема содержит фактические результаты позаказного планирования для 5066?
2. Существует ли составной идентификатор запуска (`datasetid` + `runid` + `mapper_run_id`)?
   Как он связан с портфелем заказов?
3. Есть ли в выходных таблицах `order_id` / позиция заказа? Если нет — какая связь до заказа возможна?
4. Как хранится путь раскрытия BOM (ветвь) и уровень?
5. Какие таблицы содержат производственные заказы (`plords_*`) и как они связаны с клиентскими заказами?
6. Фактически ли заполнены результаты для 120 / 1 200 / 12 000 заказов? Какими `runid`?
7. Какой календарь/профиль времени использовался в расчёте 5066? Значения `weight1` по дням.
8. Есть ли нормативы длительности перемещений и откуда они берутся (по умолчанию 1440 мин)?
9. Где хранится история запусков Airflow DAG и как связать её с `runid`?
10. Есть ли реестр проблем/нарушений качества данных и его структура?
```

<!-- Далее: приложить к запросу файлы постановки КАМАЗ и In.Plan Data model.xlsx, если они есть. -->
