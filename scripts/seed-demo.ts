/**
 * Загрузка демонстрационной модели в ЛОКАЛЬНУЮ песочницу БД (docker compose).
 *
 * ВНИМАНИЕ: это запись. Запускайте только против отдельной тестовой БД, никогда —
 * против рабочих баз In.Plan. Адаптеры дашборда при этом остаются read-only.
 *
 * Запуск:
 *   npx tsx scripts/seed-demo.ts            # PostgreSQL + ClickHouse
 *   npx tsx scripts/seed-demo.ts --pg-only
 *   npx tsx scripts/seed-demo.ts --ch-only
 *
 * Использует тот же генератор, что и mock-режим, поэтому состав данных совпадает
 * с тем, что видно в дашборде. Требования загружаются для ограниченной выборки
 * заказов, чтобы не раздувать песочницу; помечено в sp_heuristic_out_production.sample.
 */

import 'dotenv/config';
import { Pool } from 'pg';
import { config, safeSchema, safeIdent } from '../server/config.js';
import { getMaster } from '../server/mock/master.js';
import { explodeOrderLine, getPortfolio, getRunKeyFor } from '../server/mock/generator.js';
import { chListDatabases, chListTables } from '../server/db/clickhouse.js';

function bomLevel(code: string): number {
  if (code.startsWith('ASM-')) return 1;
  if (code.startsWith('UZ-')) return 2;
  if (code.startsWith('DT-')) return 3;
  if (code.startsWith('PK-')) return 4;
  return 5;
}

const args = new Set(process.argv.slice(2));
const pgOnly = args.has('--pg-only');
const chOnly = args.has('--ch-only');

const SCHEMA = safeSchema(config.pg.schema) ?? 'public_5066';
const ORDERS_LIMIT = 12_000;
const REQUIREMENT_ORDERS_LIMIT = 100;

function log(msg: string) {
  console.log(`  ${msg}`);
}

async function seedPostgres() {
  console.log('== PostgreSQL: загрузка демо-модели ==');
  const pool = new Pool({
    host: config.pg.host,
    port: config.pg.port,
    user: process.env.SEED_PG_USER || config.pg.user || 'postgres',
    password: process.env.SEED_PG_PASSWORD || config.pg.password || 'demo_password',
    database: config.pg.database,
    statement_timeout: 120_000,
    query_timeout: 120_000,
  });

  try {
    await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await pool.query(`CREATE SCHEMA ${SCHEMA}`);
    log(`схема ${SCHEMA} создана`);

    await pool.query(`
      CREATE TABLE ${SCHEMA}.item (
        code TEXT PRIMARY KEY, name TEXT, kind TEXT, uom TEXT, phantom BOOLEAN, purchase BOOLEAN
      );
      CREATE TABLE ${SCHEMA}.loc (
        code TEXT PRIMARY KEY, name TEXT, type TEXT, parent_code TEXT, region TEXT
      );
      CREATE TABLE ${SCHEMA}.calendar (
        code TEXT PRIMARY KEY, name TEXT, day_start_minute INT, confirmed BOOLEAN
      );
      CREATE TABLE ${SCHEMA}.time_profile (
        code TEXT, day DATE, weight INT, PRIMARY KEY (code, day)
      );
      CREATE TABLE ${SCHEMA}.bom (
        product_code TEXT, parent_code TEXT, component_code TEXT, component_name TEXT,
        qty_per NUMERIC, uom TEXT, phantom BOOLEAN, level INT, offset_min INT,
        PRIMARY KEY (product_code, parent_code, component_code)
      );
      CREATE TABLE ${SCHEMA}.independent_demand (
        order_id TEXT, line_id TEXT, scenario_id INT, product_code TEXT, product_name TEXT,
        quantity NUMERIC, uom TEXT, release_date DATE, release_time TEXT, release_week INT,
        loc TEXT, priority INT, status TEXT, PRIMARY KEY (order_id, line_id)
      );
      CREATE TABLE ${SCHEMA}.tlane_mot (
        from_loc TEXT, to_loc TEXT, item TEXT, qty NUMERIC, uom TEXT, duration_min INT, mode TEXT
      );
      CREATE TABLE ${SCHEMA}.sp_heuristic_status (
        scenario_id INT, datasetid TEXT, runid TEXT, mapper_run_id TEXT, status TEXT,
        started_at TIMESTAMPTZ, finished_at TIMESTAMPTZ, duration_ms BIGINT,
        orders_in INT, orders_out INT, requirement_rows BIGINT, error_count INT,
        calendar TEXT, portfolio_id TEXT
      );
      CREATE TABLE ${SCHEMA}.sp_heuristic_out_production (
        order_id TEXT, line_id TEXT, plan_order_id TEXT, material_code TEXT, material_name TEXT,
        plant_code TEXT, warehouse_code TEXT, quantity NUMERIC, uom TEXT,
        need_date DATE, need_time TEXT, receiver_code TEXT, sender_code TEXT,
        bom_level INT, phantom BOOLEAN, sample BOOLEAN
      );
      CREATE TABLE ${SCHEMA}.plords_o (
        plan_order_id TEXT PRIMARY KEY, order_id TEXT, line_id TEXT, product_code TEXT,
        release_date DATE, release_time TEXT
      );
    `);
    log('таблицы созданы');

    const master = getMaster();

    // item
    const materials = [...master.materials.values()];
    await insertBatch(pool, `${SCHEMA}.item`, ['code', 'name', 'kind', 'uom', 'phantom', 'purchase'], materials.map((m) => [m.code, m.name, m.kind, m.uom, m.phantom, m.purchase]));
    log(`item: ${materials.length}`);

    // loc
    await insertBatch(pool, `${SCHEMA}.loc`, ['code', 'name', 'type', 'parent_code', 'region'], master.locations.map((l) => [l.code, l.name, l.type, l.parentCode, l.region]));
    log(`loc: ${master.locations.length}`);

    // calendar + time_profile
    await insertBatch(pool, `${SCHEMA}.calendar`, ['code', 'name', 'day_start_minute', 'confirmed'], master.calendars.map((c) => [c.code, c.name, c.dayStartMinute, c.confirmed]));
    const profiles: unknown[][] = [];
    for (const c of master.calendars) {
      for (const d of c.days) profiles.push([c.code, d.date, d.weight ?? 1]);
    }
    await insertBatch(pool, `${SCHEMA}.time_profile`, ['code', 'day', 'weight'], profiles);
    log(`calendar: ${master.calendars.length}, time_profile: ${profiles.length}`);

    // bom
    const bomRows: unknown[][] = [];
    for (const p of master.products) {
      for (const c of p.components) {
        bomRows.push([p.productCode, c.parentCode, c.componentCode, c.componentName, c.qtyPer, c.uom, c.phantom, bomLevel(c.componentCode), c.offsetMin]);
      }
    }
    await insertBatch(pool, `${SCHEMA}.bom`, ['product_code', 'parent_code', 'component_code', 'component_name', 'qty_per', 'uom', 'phantom', 'level', 'offset_min'], bomRows);
    log(`bom: ${bomRows.length}`);

    // заказы
    const portfolio = getPortfolio('p12000')!;
    const orders = portfolio.orders.slice(0, ORDERS_LIMIT);
    const orderRows: unknown[][] = [];
    const plordRows: unknown[][] = [];
    for (const rec of orders) {
      for (const line of rec.lines) {
        orderRows.push([
          rec.order.id, line.lineId, rec.order.scenarioId, line.productCode, line.productName,
          line.quantity, line.uom, line.releaseDate, line.releaseTime, line.releaseWeek,
          rec.order.plantCode, rec.order.priority, rec.order.status,
        ]);
        plordRows.push([`PZ-${rec.order.id}-${line.lineId}`, rec.order.id, line.lineId, line.productCode, line.releaseDate, line.releaseTime]);
      }
    }
    await insertBatch(pool, `${SCHEMA}.independent_demand`, ['order_id', 'line_id', 'scenario_id', 'product_code', 'product_name', 'quantity', 'uom', 'release_date', 'release_time', 'release_week', 'loc', 'priority', 'status'], orderRows);
    await insertBatch(pool, `${SCHEMA}.plords_o`, ['plan_order_id', 'order_id', 'line_id', 'product_code', 'release_date', 'release_time'], plordRows);
    log(`independent_demand: ${orderRows.length} строк (${orders.length} заказов), plords_o: ${plordRows.length}`);

    // потребности (ограниченная выборка)
    const reqRows: unknown[][] = [];
    const calendar = master.calendars[0];
    const runKey = getRunKeyFor('p12000', 'RUN-5066-A');
    for (const rec of orders.slice(0, REQUIREMENT_ORDERS_LIMIT)) {
      for (const line of rec.lines) {
        const { requirements } = explodeOrderLine(rec.order, line, calendar, runKey);
        for (const r of requirements) {
          reqRows.push([
            r.customerOrderId, r.orderLineId, r.planOrderId, r.materialCode, r.materialName,
            r.plantCode, r.warehouseCode, r.quantity, r.uom, r.needDate, r.needTime,
            r.receiverCode, r.senderCode, r.level, r.phantom, true,
          ]);
        }
      }
    }
    await insertBatch(pool, `${SCHEMA}.sp_heuristic_out_production`, ['order_id', 'line_id', 'plan_order_id', 'material_code', 'material_name', 'plant_code', 'warehouse_code', 'quantity', 'uom', 'need_date', 'need_time', 'receiver_code', 'sender_code', 'bom_level', 'phantom', 'sample'], reqRows);
    log(`sp_heuristic_out_production: ${reqRows.length} строк (выборка ${REQUIREMENT_ORDERS_LIMIT} заказов)`);

    // запуски
    await insertBatch(pool, `${SCHEMA}.sp_heuristic_status`, ['scenario_id', 'datasetid', 'runid', 'mapper_run_id', 'status', 'started_at', 'finished_at', 'duration_ms', 'orders_in', 'orders_out', 'requirement_rows', 'error_count', 'calendar', 'portfolio_id'],
      portfolio.runs.map((r) => [
        r.scenarioId, r.key.datasetId, r.key.runId, r.key.mapperRunId ?? null, r.status,
        r.startedAt, r.finishedAt, r.durationMs, r.ordersIn, r.ordersOut, r.requirementRows,
        r.errorCount, r.calendarCode, r.portfolioId,
      ]));
    log(`sp_heuristic_status: ${portfolio.runs.length}`);

    // перегоны
    await insertBatch(pool, `${SCHEMA}.tlane_mot`, ['from_loc', 'to_loc', 'item', 'qty', 'uom', 'duration_min', 'mode'], master.lanes.map((l) => [l.fromCode, l.toCode, l.materialCode, l.quantity, l.uom, l.durationMin, l.mode]));
    log(`tlane_mot: ${master.lanes.length}`);

    // права для read-only роли
    await pool.query(`
      GRANT USAGE ON SCHEMA ${SCHEMA} TO readonly_user;
      GRANT SELECT ON ALL TABLES IN SCHEMA ${SCHEMA} TO readonly_user;
    `).catch((e) => log(`внимание: не удалось выдать права readonly_user (${(e as Error).message})`));

    log('Готово. Проверка: npx tsx scripts/db-probe.ts');
  } finally {
    await pool.end().catch(() => undefined);
  }
}

async function insertBatch(pool: Pool, table: string, columns: string[], rows: unknown[][]) {
  if (!rows.length) return;
  const safeTable = `${safeSchema(SCHEMA)}.${safeIdent(table.split('.').pop() ?? '')}`;
  const cols = columns.map((c) => safeIdent(c) ?? 'x').join(', ');
  const BATCH = 500;
  for (let i = 0; i < rows.length; i += BATCH) {
    const chunk = rows.slice(i, i + BATCH);
    const values: string[] = [];
    const params: unknown[] = [];
    chunk.forEach((row, ri) => {
      const placeholders = row.map((_, ci) => {
        params.push(row[ci]);
        return `$${ri * row.length + ci + 1}`;
      });
      values.push(`(${placeholders.join(', ')})`);
    });
    await pool.query(`INSERT INTO ${safeTable} (${cols}) VALUES ${values.join(', ')}`, params);
  }
}

async function seedClickHouse() {
  console.log('== ClickHouse: загрузка демо-модели ==');
  const database = config.ch.database;
  const auth = Buffer.from(`${config.ch.user}:${config.ch.password}`).toString('base64');
  const url = `${config.ch.url.replace(/\/+$/, '')}/`;

  async function ch(sql: string): Promise<string> {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', Authorization: `Basic ${auth}` },
      body: sql,
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return res.text();
  }

  const databases = await chListDatabases();
  if (!databases.includes(database)) {
    await ch(`CREATE DATABASE ${database}`);
    log(`база ${database} создана`);
  }
  const tables = (await chListTables(database)).map((t) => t.name);
  if (tables.length) {
    log(`база уже содержит ${tables.length} таблиц — пропускаем загрузку`);
    return;
  }

  await ch(`CREATE TABLE ${database}.independent_demand (
    order_id String, line_id String, scenario_id Int32, product_code String, quantity Float64,
    uom String, release_date Date, release_time String, loc String
  ) ENGINE = MergeTree() ORDER BY (scenario_id, order_id, line_id)`);
  await ch(`CREATE TABLE ${database}.tlane_mot (
    from_loc String, to_loc String, item String, qty Float64, uom String, duration_min Int32, mode String
  ) ENGINE = MergeTree() ORDER BY (from_loc, to_loc, item)`);
  await ch(`CREATE TABLE ${database}.sp_heuristic_out_production (
    order_id String, plan_order_id String, material_code String, quantity Float64, uom String,
    need_date Date, need_time String, receiver_code String, sender_code String
  ) ENGINE = MergeTree() ORDER BY (order_id, material_code)`);
  log('таблицы созданы');

  const portfolio = getPortfolio('p12000')!;
  const master = getMaster();

  const demandRows = portfolio.orders.flatMap((rec) =>
    rec.lines.map((line) => [
      rec.order.id, line.lineId, rec.order.scenarioId, line.productCode, line.quantity,
      line.uom, line.releaseDate, line.releaseTime, rec.order.plantCode,
    ]),
  );
  await chInsert(ch, `${database}.independent_demand`, demandRows);
  log(`independent_demand: ${demandRows.length}`);

  await chInsert(ch, `${database}.tlane_mot`, master.lanes.map((l) => [l.fromCode, l.toCode, l.materialCode ?? '', l.quantity ?? 0, l.uom ?? '', l.durationMin ?? 0, l.mode ?? '']));
  log(`tlane_mot: ${master.lanes.length}`);

  const calendar = master.calendars[0];
  const runKey = getRunKeyFor('p12000', 'RUN-5066-A');
  const reqRows: unknown[][] = [];
  for (const rec of portfolio.orders.slice(0, REQUIREMENT_ORDERS_LIMIT)) {
    for (const line of rec.lines) {
      for (const r of explodeOrderLine(rec.order, line, calendar, runKey).requirements) {
        reqRows.push([r.customerOrderId, r.planOrderId, r.materialCode, r.quantity, r.uom, r.needDate, r.needTime, r.receiverCode ?? '', r.senderCode ?? '']);
      }
    }
  }
  await chInsert(ch, `${database}.sp_heuristic_out_production`, reqRows);
  log(`sp_heuristic_out_production: ${reqRows.length} (выборка ${REQUIREMENT_ORDERS_LIMIT} заказов)`);
  log('Готово. Проверка: npx tsx scripts/db-probe.ts');
}

async function chInsert(ch: (sql: string) => Promise<string>, table: string, rows: unknown[][]) {
  const BATCH = 1000;
  for (let i = 0; i < rows.length; i += BATCH) {
    const chunk = rows.slice(i, i + BATCH);
    const values = chunk
      .map((row) => `(${row.map((v) => (typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "\\'")}'`)).join(', ')})`)
      .join(', ');
    await ch(`INSERT INTO ${table} VALUES ${values}`);
  }
}

async function main() {
  console.log('=== Загрузка демо-модели в локальную песочницу БД ===');
  console.log(`PG: ${config.pg.host}:${config.pg.port}/${config.pg.database} схема ${SCHEMA}`);
  console.log(`CH: ${config.ch.url}/${config.ch.database}`);
  if (config.dataSource === 'mock') {
    console.log('Подсказка: дашборд остаётся в режиме mock; это разовая загрузка данных в песочницу.');
  }
  if (!chOnly) await seedPostgres();
  if (!pgOnly) await seedClickHouse();
}

main().catch((e) => {
  console.error('Загрузка завершилась ошибкой:', e);
  process.exit(1);
});
