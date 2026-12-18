/**
 * Серверное хранилище параметров подключения.
 *
 * Пароль передаётся в теле POST-запроса, сохраняется ТОЛЬКО в оперативной памяти процесса
 * и никогда не попадает в Git, файлы, логи, URL и ответы API. Сессия живёт ограниченное
 * время и удаляется по TTL бездействия или по явному запросу на отключение.
 *
 * Идентификатор сессии — случайный UUID; он не является секретом и используется только
 * для связи запросов с параметрами подключения.
 */

import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { createPgPool } from './postgres.js';
import { sslConfig } from './readonly.js';
import type { ChConnection } from './clickhouse.js';

export type SslMode = 'auto' | 'off' | 'insecure' | 'strict';

export interface PgSessionConfig {
  host: string;
  port: number;
  database: string;
  schema: string;
  user: string;
  password: string;
  ssl: SslMode;
  metaDatabase: string;
  processingDatabase: string;
}

export interface ChSessionConfig {
  url: string;
  user: string;
  password: string;
  database: string;
  /** Режим readonly ClickHouse + запрет изменяющих запросов на backend. */
  readonly: boolean;
}

export interface DbSession {
  id: string;
  scenarioId: number;
  pg: PgSessionConfig;
  ch: ChSessionConfig;
  createdAt: number;
  lastUsedAt: number;
}

export interface CreateSessionInput {
  pg: PgSessionConfig;
  ch: ChSessionConfig;
  scenarioId?: number;
}

const SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_SESSIONS = 20;

const sessions = new Map<string, DbSession>();

function now() {
  return Date.now();
}

function sweep() {
  const t = now();
  for (const [id, s] of sessions) {
    if (t - s.lastUsedAt > SESSION_TTL_MS) sessions.delete(id);
  }
}

export function createSession(input: CreateSessionInput): DbSession {
  sweep();
  while (sessions.size >= MAX_SESSIONS) {
    const oldest = [...sessions.entries()].sort((a, b) => a[1].lastUsedAt - b[1].lastUsedAt)[0];
    if (!oldest) break;
    sessions.delete(oldest[0]);
  }
  const session: DbSession = {
    id: randomUUID(),
    scenarioId: input.scenarioId ?? 5066,
    pg: { ...input.pg },
    ch: { ...input.ch },
    createdAt: now(),
    lastUsedAt: now(),
  };
  sessions.set(session.id, session);
  return session;
}

export function getSession(id: string | undefined | null): DbSession | null {
  if (!id) return null;
  const s = sessions.get(id);
  if (!s) return null;
  if (now() - s.lastUsedAt > SESSION_TTL_MS) {
    sessions.delete(id);
    return null;
  }
  s.lastUsedAt = now();
  return s;
}

export function updateSession(
  id: string,
  patch: { pg?: Partial<PgSessionConfig>; ch?: Partial<ChSessionConfig>; scenarioId?: number },
): DbSession | null {
  const s = getSession(id);
  if (!s) return null;
  if (patch.pg) s.pg = { ...s.pg, ...patch.pg };
  if (patch.ch) s.ch = { ...s.ch, ...patch.ch };
  if (patch.scenarioId) s.scenarioId = patch.scenarioId;
  return s;
}

export function destroySession(id: string | undefined | null): boolean {
  if (!id) return false;
  return sessions.delete(id);
}

/** Конфигурация без паролей — единственное, что отдаётся клиенту. */
export function publicView(s: DbSession): {
  id: string;
  scenarioId: number;
  pg: Omit<PgSessionConfig, 'password'>;
  ch: Omit<ChSessionConfig, 'password'>;
} {
  const { password: _pgPass, ...pg } = s.pg;
  const { password: _chPass, ...ch } = s.ch;
  void _pgPass;
  void _chPass;
  return { id: s.id, scenarioId: s.scenarioId, pg, ch };
}

export function sessionStats(): { count: number; ttlMinutes: number; maxSessions: number } {
  sweep();
  return { count: sessions.size, ttlMinutes: SESSION_TTL_MS / 60000, maxSessions: MAX_SESSIONS };
}

/** Пул из параметров сессии (read-only транзакции включаются на уровне адаптера). */
export function pgPoolFromSession(pg: PgSessionConfig): Pool {
  return createPgPool({
    host: pg.host,
    port: pg.port,
    database: pg.database,
    user: pg.user,
    password: pg.password,
    ssl: sslConfig(pg.ssl),
  });
}

/** Параметры ClickHouse из сессии — пароль уходит только в HTTP-запрос. */
export function chConnectionFromSession(ch: ChSessionConfig): ChConnection {
  return { url: ch.url, user: ch.user, password: ch.password, database: ch.database };
}
