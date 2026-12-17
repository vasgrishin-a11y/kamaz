# Подключение к БД In.Plan (PostgreSQL и ClickHouse)

Дашборд работает без БД на демонстрационных данных. Для реальных данных подключение настраивается
переменными окружения на **сервере**; браузер к БД не обращается и учётных данных не получает.

## 1. Что нужно от администратора БД

- PostgreSQL: отдельная **read-only** роль на базу `pgs_app_data_db`, схема `public_5066`
  (выдаются `USAGE` на схему и `SELECT` на таблицы).
- PostgreSQL метаданные: роль на `pgs_app_metadata_db` (справочник сценариев) — если база есть.
- ClickHouse: пользователь с правом `SELECT` на базу `Data_public_5066` (HTTP-интерфейс 8123).
- Схема таблиц и колонок: выгрузка по `docs/db-extraction-request.md`.

Никаких `INSERT/UPDATE/DELETE/DDL` дашборд не выполняет: адаптеры содержат только `SELECT`,
а имена схем и таблиц проходят строгую валидацию (`public_NNNN`, идентификаторы).

## 2. Переменные окружения

Файл `.env` в корне (создаётся по образцу `.env.example`, в Git не попадает):

```bash
# mock | postgres | clickhouse | auto
DATA_SOURCE=postgres

# PostgreSQL
PGHOST=10.0.0.10
PGPORT=5432
PGUSER=readonly_user
PGPASSWORD=...
PGDATABASE=pgs_app_data_db
PGSCHEMA=public_5066
PGMETADATABASE=pgs_app_metadata_db

# ClickHouse
CH_URL=http://10.0.0.20:8123
CH_USER=default
CH_PASSWORD=...
CH_DATABASE=Data_public_5066

PORT=3001
```

Пароль — только в `.env` на сервере. В репозитории и в ответах API его нет:
`/api/v1/connections/status` возвращает лишь признак `passwordSet`.

## 3. Проверка подключения

### Из интерфейса

Шапка → ⚙ «Настройки подключения» → «Проверить PostgreSQL» / «Проверить ClickHouse».
Показываются: версия сервера, выбранная схема/база, список кандидатов `public_NNNN`,
число таблиц и какие именно таблицы In.Plan нашлись.

### Из командной строки

```bash
npx tsx scripts/db-probe.ts
```

Выводит статус, версию, схему, таблицы и колонки первой таблицы с данными.

### API

```
GET /api/v1/connections/status                 — статус текущего источника
GET /api/v1/connections/test?source=postgres
GET /api/v1/connections/test?source=clickhouse
GET /api/v1/connections/postgres               — схема, таблицы, кандидаты
GET /api/v1/connections/postgres/columns?schema=public_5066&table=independent_demand
GET /api/v1/connections/clickhouse             — базы, таблицы
GET /api/v1/connections/clickhouse/columns?database=Data_public_5066&table=independent_demand
```

## 4. Локальная песочница (без обращения к рабочей БД)

```bash
docker compose up -d          # PostgreSQL 16 + ClickHouse 24.8 на 5432 / 8123
cp .env.example .env          # при необходимости поправить пароли
npx tsx scripts/db-probe.ts   # проверить, что обе БД отвечают
npx tsx scripts/seed-demo.ts  # загрузить демо-модель (12 000 заказов)
npx tsx scripts/db-probe.ts   # увидеть таблицы и колонки
```

После этого переключите источник в шапке на **PostgreSQL** (или `DATA_SOURCE=postgres`)
и откройте вкладки: заказы, справочники, сеть и запуски считаются по фактическим таблицам.

Важно: `scripts/seed-demo.ts` пишет данные и предназначен только для отдельной тестовой БД.
Против рабочих баз In.Plan запускать его нельзя.

## 5. Как выбирается схема

1. Берётся `PGSCHEMA` (обязательно вида `public_NNNN`, иначе адаптер не стартует).
2. Если схема не существует или в ней нет таблиц, перебираются все `public_NNNN` из
   `information_schema` и выбирается первая, где есть `independent_demand`.
3. Фактическая схема показывается в диагностике (`connections/postgres`).

## 6. Текущая готовность адаптеров

| Метод | PostgreSQL | ClickHouse |
|---|---|---|
| health / диагностика | есть | есть |
| scenario, runs, portfolios | есть | частично (таблица запусков уточняется) |
| calendars, locations | есть | заглушки |
| orders (список, пагинация) | есть | требует маппинга |
| network (tlane_mot) | есть | частично |
| overview, order detail, bom, requirements, schedule | требуют уточнения маппинга | требуют уточнения маппинга |
| performance | по фактическим запускам | заглушка |

Методы, помеченные «требуют маппинга», намеренно возвращают понятную ошибку со ссылкой на
`docs/source-mapping.md`, а не выдуманные данные. Как только придёт выгрузка схемы
(см. `docs/db-extraction-request.md`), маппинг добавляется в адаптер без изменения UI.

## 7. Типичные проблемы

- `PGUSER не задан` — не заполнен `.env`; адаптер не создаётся, включается fallback на mock
  с предупреждением в `meta.warning`.
- `Недопустимое имя схемы` — `PGSCHEMA` должен быть `public_5066`, а не `public_5066.public_5066`.
- `connect ECONNREFUSED` — сеть/фаервол; проверьте `PGHOST/PGPORT` и что роль видит базу.
- `relation "..." does not exist` — в выбранной схеме нет таблицы; проверьте диагностику,
  при необходимости смените схему автопоиском (см. п. 5).
- ClickHouse `UNKNOWN_DATABASE` — проверьте регистр имени базы (`Data_public_5066`).
- Ошибка появилась на вкладке, а остальные работают — это ожидаемо: конкретный метод ещё не
  смаппирован. Сообщение ошибки указывает, какой маппинг нужен.

## 8. Безопасность

- Только чтение: в адаптерах нет `INSERT/UPDATE/DELETE/DDL`.
- Параметризованные запросы; имена схем/таблиц проходят whitelist-проверку.
- `statement_timeout` / `query_timeout` 20 с — запрос не может повесить БД.
- Учётные данные не попадают ни в браузер, ни в ответы API, ни в Git.
- Переключение источника не меняет UI: меняется только адаптер.
