/**
 * Проверка подключений к PostgreSQL и ClickHouse из командной строки.
 *
 * Запуск:  npx tsx scripts/db-probe.ts
 * Используются те же модули и переменные окружения, что и у сервера.
 * Только чтение: SELECT / information_schema / system.tables / DESCRIBE.
 */

import 'dotenv/config';
import { config } from '../server/config.js';
import {
  createPgPool,
  pgListColumns,
  pgListSchemas,
  pgListTables,
  pgTestConnection,
} from '../server/db/postgres.js';
import {
  chListColumns,
  chListDatabases,
  chListTables,
  chTestConnection,
} from '../server/db/clickhouse.js';

function line(title: string, ok: boolean, message: string) {
  const mark = ok ? 'OK  ' : 'FAIL';
  console.log(`\n[${mark}] ${title}`);
  console.log(`      ${message}`);
}

async function probePostgres() {
  const pool = createPgPool();
  try {
    const r = await pgTestConnection(pool);
    line('PostgreSQL', r.ok, r.message);
    if (!r.ok) return;
    console.log(`      версия: ${r.serverVersion ?? '—'}`);
    console.log(`      схема: ${r.schema ?? '—'} (запрошена ${config.pg.schema})`);
    console.log(`      кандидаты public_NNNN: ${(r.schemaCandidates ?? []).join(', ') || '—'}`);
    console.log(`      таблицы In.Plan: ${(r.dataTablesPresent ?? []).join(', ') || '—'}`);
    if (r.schema) {
      const tables = await pgListTables(pool, r.schema);
      console.log(`      таблиц в схеме: ${tables.length}`);
      const sample = tables.find((t) => /independent_demand/i.test(t));
      if (sample) {
        const cols = await pgListColumns(pool, r.schema, sample);
        console.log(`      колонки ${sample}: ${cols.map((c) => `${c.name}:${c.dataType}`).join(', ')}`);
      }
    }
  } finally {
    await pool.end().catch(() => undefined);
  }
}

async function probeClickHouse() {
  const r = await chTestConnection();
  line('ClickHouse', r.ok, r.message);
  if (!r.ok) return;
  console.log(`      версия: ${r.version ?? '—'}`);
  console.log(`      база: ${r.database ?? config.ch.database}`);
  console.log(`      базы: ${(r.databases ?? []).join(', ') || '—'}`);
  const tables = r.tables ?? [];
  console.log(`      таблиц: ${tables.length}`);
  if (tables.length) {
    const cols = await chListColumns(r.database ?? config.ch.database, tables[0]).catch(() => []);
    console.log(`      колонки ${tables[0]}: ${cols.map((c) => `${c.name}:${c.type}`).join(', ')}`);
  }
}

async function main() {
  console.log('=== Диагностика подключений КАМАЗ-дашборда ===');
  console.log(
    `ENV: DATA_SOURCE=${config.dataSource} PG=${config.pg.user}@${config.pg.host}:${config.pg.port}/${config.pg.database} schema=${config.pg.schema} CH=${config.ch.url}/${config.ch.database}`,
  );
  await probePostgres();
  await probeClickHouse();
  console.log('\nПодсказка: учётные данные задаются в .env (см. .env.example, docs/db-connection.md).');
}

main().catch((e) => {
  console.error('Диагностика завершилась ошибкой:', e);
  process.exit(1);
});
