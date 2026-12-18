/**
 * Тонкий слой доступа к PostgreSQL для диагностики подключения и интроспекции схемы.
 *
 * Только чтение: information_schema / system catalog, никаких DDL и DML.
 * Учётные данные берутся из переменных окружения (см. .env.example) и в ответы API не попадают.
 */

import { Pool } from 'pg';
import type { PoolConfig } from 'pg';
import { config, safeSchema, safeIdent } from '../config.js';

export interface PgColumnInfo {
  name: string;
  dataType: string;
  isNullable: 'YES' | 'NO';
  defaultValue: string | null;
}

export interface PgTableInfo {
  name: string;
  columns: PgColumnInfo[];
}

export interface PgTestResult {
  ok: boolean;
  message: string;
  serverVersion?: string;
  schema?: string | null;
  schemaCandidates?: string[];
  tables?: string[];
  dataTablesPresent?: string[];
  error?: string;
}

export function pgPoolConfig(overrides: Partial<PoolConfig> = {}): PoolConfig {
  return {
    host: config.pg.host,
    port: config.pg.port,
    user: config.pg.user,
    password: config.pg.password,
    database: config.pg.database,
    max: 4,
    connectionTimeoutMillis: 8_000,
    statement_timeout: 20_000,
    query_timeout: 20_000,
    ...overrides,
  };
}

export function createPgPool(overrides: Partial<PoolConfig> = {}): Pool {
  return new Pool(pgPoolConfig(overrides));
}

/** Таблицы-кандидаты In.Plan, наличие которых покажем в диагностике. */
export const PG_DATA_TABLES = [
  'item',
  'loc',
  'sku',
  'res',
  'calendar',
  'time_profile',
  'independent_demand',
  'bom',
  'optimizer_bom',
  'tlane_mot',
  'tlane_prod_mot',
  'sp_heuristic_in_demand',
  'sp_heuristic_in_production',
  'sp_heuristic_in_stock',
  'sp_heuristic_in_transport',
  'sp_heuristic_in_purchase',
  'sp_heuristic_out_demand',
  'sp_heuristic_out_production',
  'sp_heuristic_out_stock',
  'sp_heuristic_out_transport',
  'sp_heuristic_out_purchase',
  'sp_heuristic_periods',
  'sp_heuristic_status',
  'marking_demand',
  'demand_coverage',
  'plords_h',
  'plords_o',
  'plords_p',
];

/** Схемы версий In.Plan вида public_NNNN. */
export async function pgListSchemas(pool: Pool, database?: string): Promise<string[]> {
  const r = await pool.query(
    `SELECT schema_name FROM information_schema.schemata
      WHERE schema_name ~ '^public_[0-9]{1,6}$'
      ORDER BY schema_name`,
  );
  void database;
  return r.rows.map((x: { schema_name: string }) => x.schema_name);
}

/** Таблицы схемы (только базовые, без служебных). */
export async function pgListTables(pool: Pool, schema: string): Promise<string[]> {
  const safe = safeSchema(schema);
  if (!safe) return [];
  const r = await pool.query(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema = $1 AND table_type = 'BASE TABLE'
      ORDER BY table_name`,
    [safe],
  );
  return r.rows.map((x: { table_name: string }) => x.table_name);
}

/** Колонки таблицы: фактические имена и типы — основа для уточнения маппинга. */
export async function pgListColumns(pool: Pool, schema: string, table: string): Promise<PgColumnInfo[]> {
  const safeSchemaName = safeSchema(schema);
  const safeTable = safeIdent(table);
  if (!safeSchemaName || !safeTable) return [];
  const r = await pool.query(
    `SELECT column_name, data_type, is_nullable, column_default
       FROM information_schema.columns
      WHERE table_schema = $1 AND table_name = $2
      ORDER BY ordinal_position`,
    [safeSchemaName, safeTable],
  );
  return r.rows.map((x: Record<string, unknown>) => ({
    name: String(x.column_name),
    dataType: String(x.data_type),
    isNullable: x.is_nullable === 'YES' ? 'YES' : 'NO',
    defaultValue: x.column_default == null ? null : String(x.column_default),
  }));
}

/** Список таблиц, реально присутствующих в схеме, из числа кандидатов In.Plan. */
export async function pgPresentDataTables(pool: Pool, schema: string): Promise<string[]> {
  const tables = new Set(await pgListTables(pool, schema));
  return PG_DATA_TABLES.filter((t) => tables.has(t));
}

/**
 * Выбор схемы: приоритет — заданная в PGSCHEMA; если её нет или в ней нет данных,
 * берём первую доступную public_NNNN, где есть independent_demand.
 */
export async function pgResolveSchema(pool: Pool, preferred?: string | null): Promise<{
  schema: string | null;
  requested: string | null;
  candidates: string[];
  reason: string;
}> {
  const requested = preferred ? safeSchema(preferred) : null;
  const all = await pgListSchemas(pool);
  if (requested && all.includes(requested)) {
    const has = new Set(await pgListTables(pool, requested));
    if (has.has('independent_demand') || has.size > 0) {
      return { schema: requested, requested, candidates: all, reason: 'Используется схема из PGSCHEMA.' };
    }
  }
  const withData: string[] = [];
  for (const s of all) {
    const has = new Set(await pgListTables(pool, s));
    if (has.has('independent_demand')) withData.push(s);
  }
  if (withData.length) {
    return {
      schema: withData[0],
      requested,
      candidates: all,
      reason: `PGSCHEMA=${preferred ?? '—'} не найдена или пуста; выбрана ${withData[0]} с independent_demand.`,
    };
  }
  if (all.length) {
    return {
      schema: all[0],
      requested,
      candidates: all,
      reason: `independent_demand не найдена ни в одной схеме; выбрана ${all[0]}.`,
    };
  }
  return { schema: null, requested, candidates: [], reason: 'Схемы public_NNNN не найдены.' };
}

/** Полная проверка подключения: версия сервера, схема, таблицы. */
export async function pgTestConnection(pool: Pool): Promise<PgTestResult> {
  try {
    const v = await pool.query('SHOW server_version');
    const serverVersion = String(v.rows?.[0]?.server_version ?? '');
    const resolved = await pgResolveSchema(pool, config.pg.schema);
    const tables = resolved.schema ? await pgListTables(pool, resolved.schema) : [];
    const present = resolved.schema ? await pgPresentDataTables(pool, resolved.schema) : [];
    return {
      ok: true,
      message: `PostgreSQL доступен (${serverVersion}), схема ${resolved.schema ?? '—'}: ${tables.length} таблиц`,
      serverVersion,
      schema: resolved.schema,
      schemaCandidates: resolved.candidates,
      tables,
      dataTablesPresent: present,
    };
  } catch (e) {
    const err = e as Error & { code?: string };
    return {
      ok: false,
      message: `PostgreSQL недоступен: ${err.message}`,
      error: err.code ?? 'connection_error',
    };
  }
}
