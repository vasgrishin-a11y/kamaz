import type { DataAdapter } from './types.js';
import { MockDataAdapter } from './mock.js';
import { PostgresDataAdapter } from './postgres.js';
import { ClickHouseDataAdapter } from './clickhouse.js';
import { config } from '../config.js';
import type { DataSourceKind } from '../../shared/types.js';
import { getSession } from '../db/session.js';

export interface AdapterResolution {
  adapter: DataAdapter;
  requested: DataSourceKind | 'auto';
  warning: string | null;
  sessionId?: string;
}

/** Три источника данных: demo (mock), postgres, clickhouse. */
export const SOURCE_ALIASES: Record<string, DataSourceKind | 'auto'> = {
  demo: 'mock',
  mock: 'mock',
  postgres: 'postgres',
  clickhouse: 'clickhouse',
  auto: 'auto',
};

/**
 * Выбор адаптера. Если передан идентификатор сессии, параметры подключения
 * (включая пароль) берутся из оперативной памяти сервера — из сессии БД.
 * Иначе используются переменные окружения.
 */
export async function createAdapterFor(
  requested: DataSourceKind | 'auto',
  sessionId?: string | null,
): Promise<AdapterResolution> {
  const session = getSession(sessionId);
  const fallbackWarning = (src: DataSourceKind, reason: string) =>
    session
      ? `Подключение «${src}» не удалось (${reason}). Используются демонстрационные данные (demo).`
      : `Запрошен источник «${src}», но он недоступен (${reason}). Используются демонстрационные данные (demo).`;

  if (requested === 'mock') {
    return { adapter: new MockDataAdapter(), requested, warning: null, sessionId: session?.id };
  }

  if (requested === 'postgres') {
    try {
      const options = session
        ? {
            host: session.pg.host,
            port: session.pg.port,
            database: session.pg.database,
            user: session.pg.user,
            password: session.pg.password,
            schema: session.pg.schema,
            ssl: session.pg.ssl,
            metaDatabase: session.pg.metaDatabase,
            processingDatabase: session.pg.processingDatabase,
          }
        : undefined;
      const a = new PostgresDataAdapter(options);
      const h = await a.health();
      if (h.ok) return { adapter: a, requested, warning: null, sessionId: session?.id };
      return {
        adapter: new MockDataAdapter(),
        requested,
        warning: fallbackWarning('postgres', h.message),
        sessionId: session?.id,
      };
    } catch (e) {
      return {
        adapter: new MockDataAdapter(),
        requested,
        warning: fallbackWarning('postgres', (e as Error).message),
        sessionId: session?.id,
      };
    }
  }

  if (requested === 'clickhouse') {
    try {
      const options = session
        ? {
            url: session.ch.url,
            user: session.ch.user,
            password: session.ch.password,
            database: session.ch.database,
            readonly: session.ch.readonly,
          }
        : undefined;
      const a = new ClickHouseDataAdapter(options);
      const h = await a.health();
      if (h.ok) return { adapter: a, requested, warning: null, sessionId: session?.id };
      return {
        adapter: new MockDataAdapter(),
        requested,
        warning: fallbackWarning('clickhouse', h.message),
        sessionId: session?.id,
      };
    } catch (e) {
      return {
        adapter: new MockDataAdapter(),
        requested,
        warning: fallbackWarning('clickhouse', (e as Error).message),
        sessionId: session?.id,
      };
    }
  }

  for (const src of ['postgres', 'clickhouse'] as const) {
    try {
      const options = session
        ? src === 'postgres'
          ? {
              host: session.pg.host,
              port: session.pg.port,
              database: session.pg.database,
              user: session.pg.user,
              password: session.pg.password,
              schema: session.pg.schema,
              ssl: session.pg.ssl,
              metaDatabase: session.pg.metaDatabase,
              processingDatabase: session.pg.processingDatabase,
            }
          : {
              url: session.ch.url,
              user: session.ch.user,
              password: session.ch.password,
              database: session.ch.database,
              readonly: session.ch.readonly,
            }
        : undefined;
      const a = src === 'postgres' ? new PostgresDataAdapter(options) : new ClickHouseDataAdapter(options);
      const h = await a.health();
      if (h.ok) return { adapter: a, requested: 'auto', warning: null, sessionId: session?.id };
    } catch {
      // следующий источник
    }
  }
  return {
    adapter: new MockDataAdapter(),
    requested: 'auto',
    warning: session
      ? 'PostgreSQL и ClickHouse по текущей сессии недоступны. Используются демонстрационные данные (demo).'
      : 'PostgreSQL и ClickHouse недоступны. Используются демонстрационные данные (demo).',
    sessionId: session?.id,
  };
}

export async function createAdapter(): Promise<AdapterResolution> {
  return createAdapterFor(config.dataSource);
}

/** Кэш адаптеров по источнику и сессии: переключение не пересоздаёт пулы. */
const cache = new Map<string, Promise<AdapterResolution>>();

export function resolveAdapter(source: string | undefined, sessionId?: string | null): Promise<AdapterResolution> {
  const normalized = SOURCE_ALIASES[source ?? ''] ?? config.dataSource;
  const key = `${normalized}|${sessionId ?? ''}`;
  let p = cache.get(key);
  if (!p) {
    p = createAdapterFor(normalized, sessionId);
    cache.set(key, p);
  }
  return p;
}

export function clearAdapterCache(): void {
  cache.clear();
}
