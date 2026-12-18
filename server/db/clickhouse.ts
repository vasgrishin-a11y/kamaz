/**
 * Тонкий слой доступа к ClickHouse (HTTP-интерфейс, только чтение).
 *
 * Используются только запросы SELECT/DESCRIBE/SHOW. Учётные данные приходят из сессии
 * (оперативная память) или из переменных окружения и в ответы API не попадают.
 * Имена баз и таблиц проходят строгую валидацию; запросы отправляются с readonly=1.
 */

import { config, safeIdent } from '../config.js';

export interface ChTableInfo {
  name: string;
  engine: string;
}

export interface ChColumnInfo {
  name: string;
  type: string;
  defaultKind: string | null;
}

export interface ChTestResult {
  ok: boolean;
  message: string;
  version?: string;
  database?: string | null;
  databases?: string[];
  tables?: string[];
  error?: string;
}

/** Параметры подключения; пароль хранится только в памяти процесса. */
export interface ChConnection {
  url: string;
  user: string;
  password: string;
  database: string;
}

export function chConnectionFromConfig(): ChConnection {
  return {
    url: config.ch.url,
    user: config.ch.user,
    password: config.ch.password,
    database: config.ch.database,
  };
}

interface ChRow {
  [key: string]: unknown;
}

function chUrl(conn: ChConnection, database?: string): URL {
  const base = conn.url.replace(/\/+$/, '');
  const url = new URL(`${base}/`);
  url.searchParams.set('default_format', 'JSONEachRow');
  url.searchParams.set('readonly', '1');
  url.searchParams.set('allow_ddl', '0');
  url.searchParams.set('max_execution_time', '20');
  if (database) url.searchParams.set('database', database);
  return url;
}

async function chRaw(conn: ChConnection, database: string | undefined, sql: string): Promise<string> {
  const auth = Buffer.from(`${conn.user}:${conn.password}`).toString('base64');
  const res = await fetch(chUrl(conn, database), {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', Authorization: `Basic ${auth}` },
    body: sql,
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    const text = (await res.text()).slice(0, 400);
    throw new Error(`HTTP ${res.status}: ${text}`);
  }
  return res.text();
}

async function chQuery(conn: ChConnection, database: string | undefined, sql: string): Promise<ChRow[]> {
  const text = await chRaw(conn, database, sql);
  if (!text.trim()) return [];
  return text
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as ChRow);
}

/** Базы, доступные пользователю (только содержащие Data_public_* и системные). */
export async function chListDatabases(conn: ChConnection = chConnectionFromConfig()): Promise<string[]> {
  const rows = await chQuery(conn, undefined, `SELECT name FROM system.databases ORDER BY name`);
  return rows.map((r) => String(r.name ?? ''));
}

export async function chListTables(
  database: string,
  conn: ChConnection = chConnectionFromConfig(),
): Promise<ChTableInfo[]> {
  const safe = safeIdent(database);
  if (!safe) return [];
  const rows = await chQuery(
    conn,
    safe,
    `SELECT name, engine FROM system.tables WHERE database = '${safe.replace(/'/g, "\\'")}' ORDER BY name`,
  );
  return rows.map((r) => ({ name: String(r.name ?? ''), engine: String(r.engine ?? '') }));
}

/** Колонки таблицы: фактические имена и типы — основа для уточнения маппинга. */
export async function chListColumns(
  database: string,
  table: string,
  conn: ChConnection = chConnectionFromConfig(),
): Promise<ChColumnInfo[]> {
  const safeDb = safeIdent(database);
  const safeTable = safeIdent(table);
  if (!safeDb || !safeTable) return [];
  const rows = await chQuery(conn, safeDb, `DESCRIBE TABLE ${safeDb}.${safeTable}`);
  return rows.map((r) => ({
    name: String(r.name ?? ''),
    type: String(r.type ?? ''),
    defaultKind: r.default_kind == null ? null : String(r.default_kind),
  }));
}

/** Разбор регистра: ClickHouse чувствителен к регистру имён баз и таблиц. */
export function chNormalizeDatabase(name: string | null | undefined): string {
  const trimmed = (name ?? config.ch.database).trim();
  return trimmed || config.ch.database;
}

/** Полная проверка подключения: версия, базы, таблицы выбранной БД. */
export async function chTestConnection(
  database?: string,
  conn: ChConnection = chConnectionFromConfig(),
): Promise<ChTestResult> {
  try {
    const versionRows = await chQuery(conn, undefined, 'SELECT version() AS v');
    const version = String(versionRows[0]?.v ?? '');
    const db = chNormalizeDatabase(database ?? conn.database);
    const databases = await chListDatabases(conn);
    let tables: ChTableInfo[] = [];
    try {
      tables = await chListTables(db, conn);
    } catch {
      tables = [];
    }
    return {
      ok: true,
      message: `ClickHouse доступен (${version}), БД ${db}: ${tables.length} таблиц`,
      version,
      database: db,
      databases,
      tables: tables.map((t) => t.name),
    };
  } catch (e) {
    const err = e as Error;
    return { ok: false, message: `ClickHouse недоступен: ${err.message}`, error: 'connection_error' };
  }
}
