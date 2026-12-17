# Архитектура

## Слои

```
PostgreSQL / ClickHouse / Mock
        ↓
Data adapters        (server/adapters/*) — единая реализация интерфейса DataAdapter
        ↓
Domain model         (shared/types.ts) — типизированные предметные сущности
        ↓
Business metrics     (server/mock/generator.ts, server/routes/api.ts)
        ↓
REST API v1          (/api/v1/*, конверт { data, meta })
        ↓
Five dashboard tabs  (src/tabs/*)
```

Ни один UI-компонент не обращается к PostgreSQL/ClickHouse и не знает имён таблиц. Источник данных
отражается только в `meta.source` и в таблице происхождения полей.

## Адаптеры

| Адаптер | Файл | Назначение |
|---|---|---|
| `MockDataAdapter` | `server/adapters/mock.ts` | Полностью автономные демо-данные |
| `PostgresDataAdapter` | `server/adapters/postgres.ts` | Чтение `pgs_app_data_db`, схема `public_NNNN` через `pg` |
| `ClickHouseDataAdapter` | `server/adapters/clickhouse.ts` | Чтение через HTTP-интерфейс ClickHouse |

Общие методы: `getScenario`, `getRuns`, `getPortfolios`, `getOverview`, `getOrders`, `getOrderDetail`,
`getOrderBom`, `getOrderRequirements`, `getRequirementTrace`, `getNetwork`, `getRequirements`,
`getSchedule`, `shiftRelease`, `getPerformance`, `getDataQuality`.

Переключение источника — параметр `source` в запросе; адаптеры кэшируются (`resolveAdapter`).
При недоступности — явный fallback на mock с `meta.warning`.

## API v1

Единый конверт:

```json
{ "data": { ... }, "meta": { "source": "mock", "demo": true, "scenarioId": 5066, "runKey": null,
  "portfolioId": "p12000", "generatedAt": "...", "elapsedMs": 12, "warning": null } }
```

Эндпоинты: `health`, `connections/status`, `scenarios`, `scenarios/:id/runs`, `portfolios`,
`calendars`, `locations`, `overview`, `orders`, `orders/:id`, `orders/:id/bom`,
`orders/:id/requirements`, `orders/:id/trace`, `network`, `requirements`, `schedule`,
`schedule/shift`, `performance`, `data-quality`, `validation` (псевдоним проверок качества),
`exports/requirements` (CSV в обязательном формате КАМАЗ, 11 полей).

Поддержаны: пагинация, фильтрация, сортировка, ограничение размера ответа, отмена устаревших запросов
на клиенте (`AbortController`), health-check, явные ошибки адаптеров.

## Производительность

- Раскрытие BOM — ленивое, только для выбранного заказа (по требованию).
- Для портфеля 12 000 заказов хранятся заказы и предрасчитанные агрегаты; полное раскрытие не материализуется.
- Обзор отдаёт не более 200 заказов для таблицы; полная выборка — через `/orders` с пагинацией.
- Таблица потребностей виртуализирована (рендерятся только видимые строки).
- Кэш адаптеров и портфелей на сервере.

Измеренные ориентиры (mock, один процесс Node, песочница):

| Операция | Время |
|---|---|
| `GET /overview?portfolioId=p12000` (первый вызов с генерацией) | ~0,1–0,3 с |
| Повторный вызов (кэш портфеля) | < 0,1 с |
| Раскрытие BOM одного заказа | < 0,05 с |
| Дымовой рендер frontend | < 0,05 с |

## Безопасность

- Только `SELECT`; нет INSERT/UPDATE/DELETE/DDL.
- Имя схемы — строгая валидация `^public_\d{1,6}$`; идентификаторы таблиц — `^[A-Za-z_][A-Za-z0-9_]{0,62}$`.
- Учётные данные БД — только в переменных окружения сервера, в браузер не попадают.
- Нет секретов в репозитории (см. `.env.example` — без значений).
