/**
 * Диагностика схемы и данных In.Plan.
 *
 * Используется оконечной точкой /api/v1/connections/diagnostics и CLI-скриптом
 * scripts/db-probe.ts (результат пишется в db-probe-result.json без паролей и секретов).
 *
 * Только чтение: information_schema / system catalog / SELECT count(*).
 */

import type { Pool } from 'pg';
import type { PoolConfig } from 'pg';
import { config, safeSchema, safeIdent } from '../config.js';

export interface ColumnDiag {
  name: string;
  type: string;
  nullable: boolean;
}

export interface TableDiag {
  name: string;
  rows: number | null;
  columns: ColumnDiag[];
  primaryKey: string[];
}

export interface PostgresDiagnostics {
  ok: boolean;
  message: string;
  error?: string;
  version?: string;
  database?: string;
  schemaRequested?: string | null;
  schemaExists?: boolean;
  schemas?: string[];
  tables?: TableDiag[];
  snpInTables?: string[];
  snpOutTables?: string[];
  traceabilityTables?: string[];
  resultTablesPresent?: string[];
  keyColumns?: { table: string; column: string }[];
  metadataDatabase?: { ok: boolean; message: string; scenarios?: { id: number; name: string }[] };
  processingDatabase?: { ok: boolean; message: string; tables?: string[] };
}

export interface ClickHouseTableDiag {
  name: string;
  engine: string;
  rows: number | null;
  columns: ColumnDiag[];
  replacing: boolean;
}

export interface ClickHouseDiagnostics {
  ok: boolean;
  message: string;
  error?: string;
  version?: string;
  databases?: string[];
  database?: string | null;
  databaseExists?: boolean;
  tables?: ClickHouseTableDiag[];
  keyColumns?: { table: string; column: string }[];
  replacingMergeTables?: string[];
}

export interface DiagnosticsReport {
  generatedAt: string;
  postgres: PostgresDiagnostics;
  clickhouse: ClickHouseDiagnostics;
}

/** Ключевые таблицы для подробной диагностики. */
export const PG_KEY_TABLES = [
  'independent_demand',
  'marking_demand',
  'demand_coverage',
  'plords_h',
  'plords_o',
  'plords_p',
  'bom',
  'optimizer_bom',
  'tlane_mot',
  'tlane_prod_mot',
  'sp_heuristic_status',
  'sp_heuristic_periods',
];

export const PG_SNP_IN = [
  'sp_heuristic_in_demand',
  'sp_heuristic_in_production',
  'sp_heuristic_in_stock',
  'sp_heuristic_in_transport',
  'sp_heuristic_in_purchase',
];

export const PG_SNP_OUT = [
  'sp_heuristic_out_demand',
  'sp_heuristic_out_production',
  'sp_heuristic_out_stock',
  'sp_heuristic_out_transport',
  'sp_heuristic_out_purchase',
];

export const CH_KEY_TABLES = [
  'independent_demand',
  'marking_demand',
  'plords_h',
  'plords_o',
  'plords_p',
  'sp_heuristic_out_production',
  'tlane_mot',
];

const KEY_COLUMN_NAMES = ['order_id', 'datasetid', 'dataset_id', 'runid', 'run_id'];

async function pgVersion(pool: Pool): Promise<string> {
  const r = await pool.query('SHOW server_version');
  return String(r.rows?.[0]?.server_version ?? '');
}

async function pgSchemas(pool: Pool): Promise<string[]> {
  const r = await pool.query(
    `SELECT schema_name FROM information_schema.schemata WHERE schema_name ~ '^public_[0-9]{1,6}$' ORDER BY schema_name`,
  );
  return r.rows.map((x: { schema_name: string }) => x.schema_name);
}

async function pgTables(pool: Pool, schema: string): Promise<string[]> {
  const r = await pool.query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = $1 AND table_type = 'BASE TABLE' ORDER BY table_name`,
    [schema],
  );
  return r.rows.map((x: { table_name: string }) => x.table_name);
}

async function pgColumns(pool: Pool, schema: string, table: string): Promise<ColumnDiag[]> {
  const r = await pool.query(
    `SELECT column_name, data_type, is_nullable
       FROM information_schema.columns
      WHERE table_schema = $1 AND table_name = $2
      ORDER BY ordinal_position`,
    [schema, table],
  );
  return r.rows.map((x: Record<string, unknown>) => ({
    name: String(x.column_name),
    type: String(x.data_type),
    nullable: x.is_nullable === 'YES',
  }));
}

async function pgPrimaryKey(pool: Pool, schema: string, table: string): Promise<string[]> {
  const r = await pool.query(
    `SELECT kcu.column_name
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu
         ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
      WHERE tc.table_schema = $1 AND tc.table_name = $2 AND tc.constraint_type IN ('PRIMARY KEY')
      ORDER BY kcu.ordinal_position`,
    [schema, table],
  );
  return r.rows.map((x: { column_name: string }) => x.column_name);
}

async function pgCount(pool: Pool, schema: string, table: string, timeoutMs = 15000): Promise<number | null> {
  const safeT = safeIdent(table);
  if (!safeT) return null;
  try {
    const r = await pool.query(`SELECT COUNT(*)::bigint AS c FROM ${schema}.${safeT}`, undefined);
    void timeoutMs;
    return Number(r.rows?.[0]?.c ?? 0);
  } catch {
    return null;
  }
}

/** Доступность дополнительной базы (метаданные / история запусков). */
async function probeExtraDatabase(base: PoolConfig, database: string): Promise<{ ok: boolean; message: string; tables?: string[] }> {
  const { Pool } = await import('pg');
  const pool = new Pool({ ...base, database, max: 1, statement_timeout: 10_000, query_timeout: 10_000 });
  try {
    await pool.query('SELECT 1');
    const r = await pool.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema') ORDER BY table_name LIMIT 500`,
    );
    const tables = r.rows.map((x: { table_name: string }) => x.table_name);
    return { ok: true, message: `база ${database} доступна, таблиц: ${tables.length}`, tables };
  } catch (e) {
    return { ok: false, message: `база ${database} недоступна: ${(e as Error).message}` };
  } finally {
    await pool.end().catch(() => undefined);
  }
}

async function pgScenarios(base: PoolConfig, database: string): Promise<{ id: number; name: string }[]> {
  const { Pool } = await import('pg');
  const pool = new Pool({ ...base, database, max: 1, statement_timeout: 10_000, query_timeout: 10_000 });
  try {
    const t = await pool.query(
      `SELECT table_schema AS s, table_name AS t FROM information_schema.tables
        WHERE lower(table_name) = 'scenario' AND table_schema NOT IN ('pg_catalog','information_schema')
        ORDER BY (table_schema = 'public') DESC, table_schema LIMIT 1`,
    );
    const table = t.rows[0] as { s: string; t: string } | undefined;
    if (!table) return [];
    const cols = await pool.query(
      `SELECT column_name AS c FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = $2 AND lower(column_name) IN ('sys_id','id','name')
        ORDER BY ordinal_position`,
      [table.s, table.t],
    );
    const names = cols.rows.map((x: { c: string }) => x.c.toLowerCase());
    const idCol = cols.rows.map((x: { c: string }) => x.c).find((c) => ['sys_id', 'id'].includes(c.toLowerCase()));
    const nameCol = cols.rows.map((x: { c: string }) => x.c).find((c) => c.toLowerCase() === 'name');
    if (!idCol || !nameCol || !names.includes('name')) return [];
    const data = await pool.query(
      `SELECT ${idCol}::text AS id, ${nameCol}::text AS name FROM ${table.s}.${table.t} WHERE ${idCol} IS NOT NULL ORDER BY 1 LIMIT 1000`,
    );
    return data.rows.map((x: { id: string; name: string }) => ({ id: Number(x.id) || 0, name: String(x.name) }));
  } catch {
    return [];
  } finally {
    await pool.end().catch(() => undefined);
  }
}

export async function runPostgresDiagnostics(
  pool: Pool,
  baseConfig: PoolConfig,
  options: { schema?: string | null; detailed?: boolean } = {},
): Promise<PostgresDiagnostics> {
  const schemaRequested = options.schema ?? config.pg.schema;
  const safe = safeSchema(schemaRequested);
  try {
    const version = await pgVersion(pool);
    const schemas = await pgSchemas(pool);
    if (!safe) {
      return {
        ok: true,
        message: `PostgreSQL доступен (${version}), схемы ${schemaRequested} не соответствует формату public_NNNN`,
        version,
        schemaRequested,
        schemaExists: false,
        schemas,
      };
    }
    const schemaExists = schemas.includes(safe);
    const allTables = schemaExists ? await pgTables(pool, safe) : [];
    const wanted = new Set([...PG_KEY_TABLES, ...PG_SNP_IN, ...PG_SNP_OUT]);
    const detailTables = options.detailed === false ? [] : allTables.filter((t) => wanted.has(t.toLowerCase()));
    const tables: TableDiag[] = [];
    for (const t of detailTables) {
      const [columns, pk, rows] = await Promise.all([
        pgColumns(pool, safe, t),
        pgPrimaryKey(pool, safe, t),
        pgCount(pool, safe, t),
      ]);
      tables.push({ name: t, rows, columns, primaryKey: pk });
    }
    const lower = new Set(allTables.map((t) => t.toLowerCase()));
    const keyColumns: { table: string; column: string }[] = [];
    for (const t of tables) {
      for (const c of t.columns) {
        if (KEY_COLUMN_NAMES.includes(c.name.toLowerCase())) keyColumns.push({ table: t.name, column: c.name });
      }
    }
    const metadataDatabase = await probeExtraDatabase(baseConfig, config.pg.metaDatabase);
    const scenarios = metadataDatabase.ok ? await pgScenarios(baseConfig, config.pg.metaDatabase) : [];
    const processingDatabase = await probeExtraDatabase(baseConfig, config.pg.processingDatabase);
    return {
      ok: true,
      message: `PostgreSQL доступен (${version}), схема ${safe}: ${allTables.length} таблиц`,
      version,
      database: baseConfig.database as string,
      schemaRequested,
      schemaExists,
      schemas,
      tables,
      snpInTables: PG_SNP_IN.filter((t) => lower.has(t)),
      snpOutTables: PG_SNP_OUT.filter((t) => lower.has(t)),
      traceabilityTables: ['marking_demand', 'demand_coverage', 'plords_h', 'plords_o', 'plords_p'].filter((t) => lower.has(t)),
      resultTablesPresent: PG_SNP_OUT.filter((t) => lower.has(t)),
      keyColumns,
      metadataDatabase: { ...metadataDatabase, scenarios },
      processingDatabase,
    };
  } catch (e) {
    const err = e as Error & { code?: string };
    return {
      ok: false,
      message: `PostgreSQL недоступен: ${err.message}`,
      error: err.code ?? 'connection_error',
      schemaRequested,
    };
  }
}

interface ChRow {
  [key: string]: unknown;
}

async function chQuery(url: string, user: string, password: string, database: string, sql: string): Promise<ChRow[]> {
  const auth = Buffer.from(`${user}:${password}`).toString('base64');
  const u = new URL(`${url.replace(/\/+$/, '')}/`);
  u.searchParams.set('default_format', 'JSONEachRow');
  u.searchParams.set('database', database);
  u.searchParams.set('readonly', '1');
  u.searchParams.set('allow_ddl', '0');
  u.searchParams.set('max_execution_time', '20');
  const res = await fetch(u, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', Authorization: `Basic ${auth}` },
    body: sql,
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const text = await res.text();
  if (!text.trim()) return [];
  return text.trim().split('\n').map((l) => JSON.parse(l) as ChRow);
}

export async function runClickHouseDiagnostics(options: {
  url: string;
  user: string;
  password: string;
  database: string;
  detailed?: boolean;
}): Promise<ClickHouseDiagnostics> {
  try {
    const versionRows = await chQuery(options.url, options.user, options.password, options.database, 'SELECT version() AS v');
    const version = String(versionRows[0]?.v ?? '');
    const dbs = await chQuery(options.url, options.user, options.password, options.database, 'SELECT name FROM system.databases ORDER BY name');
    const databases = dbs.map((r) => String(r.name ?? ''));
    const databaseExists = databases.includes(options.database);
    const tableRows = databaseExists
      ? await chQuery(
          options.url,
          options.user,
          options.password,
          options.database,
          `SELECT name, engine, total_rows FROM system.tables WHERE database = '${options.database.replace(/'/g, "\\'")}' ORDER BY name`,
        )
      : [];
    const wanted = new Set(CH_KEY_TABLES.map((t) => t.toLowerCase()));
    const detail = options.detailed === false ? [] : tableRows.filter((r) => wanted.has(String(r.name).toLowerCase()));
    const tables: ClickHouseTableDiag[] = [];
    const keyColumns: { table: string; column: string }[] = [];
    for (const r of detail) {
      const name = String(r.name);
      const cols = await chQuery(
        options.url,
        options.user,
        options.password,
        options.database,
        `DESCRIBE TABLE ${options.database}.${name}`,
      ).catch(() => [] as ChRow[]);
      const columns: ColumnDiag[] = cols.map((c) => ({
        name: String(c.name ?? ''),
        type: String(c.type ?? ''),
        nullable: String(c.type ?? '').startsWith('Nullable'),
      }));
      for (const c of columns) {
        if (KEY_COLUMN_NAMES.includes(c.name.toLowerCase())) keyColumns.push({ table: name, column: c.name });
      }
      let rows: number | null = r.total_rows == null ? null : Number(r.total_rows);
      if (rows == null) {
        const cnt = await chQuery(
          options.url,
          options.user,
          options.password,
          options.database,
          `SELECT COUNT(*) AS c FROM ${options.database}.${name}`,
        ).catch(() => [] as ChRow[]);
        rows = cnt[0]?.c == null ? null : Number(cnt[0].c);
      }
      tables.push({
        name,
        engine: String(r.engine ?? ''),
        rows,
        columns,
        replacing: /ReplacingMergeTree/i.test(String(r.engine ?? '')),
      });
    }
    return {
      ok: true,
      message: `ClickHouse доступен (${version}), база ${options.database}: ${tableRows.length} таблиц`,
      version,
      databases,
      database: options.database,
      databaseExists,
      tables,
      keyColumns,
      replacingMergeTables: tableRows
        .filter((r) => /ReplacingMergeTree/i.test(String(r.engine ?? '')))
        .map((r) => String(r.name)),
    };
  } catch (e) {
    const err = e as Error;
    return {
      ok: false,
      message: `ClickHouse недоступен: ${err.message}`,
      error: 'connection_error',
      database: options.database,
    };
  }
}
