import type { DataAdapter } from './types.js';
import { MockDataAdapter } from './mock.js';
import { PostgresDataAdapter } from './postgres.js';
import { ClickHouseDataAdapter } from './clickhouse.js';
import { config } from '../config.js';
import type { DataSourceKind } from '../../shared/types.js';

export interface AdapterResolution {
  adapter: DataAdapter;
  requested: DataSourceKind | 'auto';
  warning: string | null;
}

/** Выбор адаптера по явно запрошенному источнику (без перезапуска сервера). */
export async function createAdapterFor(requested: DataSourceKind | 'auto'): Promise<AdapterResolution> {
  const fallbackWarning = (src: DataSourceKind, reason: string) =>
    `Запрошен источник «${src}», но он недоступен (${reason}). Используются демонстрационные данные (mock).`;

  if (requested === 'mock') {
    return { adapter: new MockDataAdapter(), requested, warning: null };
  }
  if (requested === 'postgres') {
    try {
      const a = new PostgresDataAdapter();
      const h = await a.health();
      if (h.ok) return { adapter: a, requested, warning: null };
      return { adapter: new MockDataAdapter(), requested, warning: fallbackWarning('postgres', h.message) };
    } catch (e) {
      return { adapter: new MockDataAdapter(), requested, warning: fallbackWarning('postgres', (e as Error).message) };
    }
  }
  if (requested === 'clickhouse') {
    try {
      const a = new ClickHouseDataAdapter();
      const h = await a.health();
      if (h.ok) return { adapter: a, requested, warning: null };
      return { adapter: new MockDataAdapter(), requested, warning: fallbackWarning('clickhouse', h.message) };
    } catch (e) {
      return { adapter: new MockDataAdapter(), requested, warning: fallbackWarning('clickhouse', (e as Error).message) };
    }
  }
  for (const src of ['postgres', 'clickhouse'] as const) {
    try {
      const a = src === 'postgres' ? new PostgresDataAdapter() : new ClickHouseDataAdapter();
      const h = await a.health();
      if (h.ok) return { adapter: a, requested: 'auto', warning: null };
    } catch {
      // следующий источник
    }
  }
  return {
    adapter: new MockDataAdapter(),
    requested: 'auto',
    warning: 'PostgreSQL и ClickHouse недоступны. Используются демонстрационные данные (mock).',
  };
}

export async function createAdapter(): Promise<AdapterResolution> {
  return createAdapterFor(config.dataSource);
}

/** Кэш адаптеров по источнику: переключение источника не пересоздаёт пулы подключений. */
const cache = new Map<string, Promise<AdapterResolution>>();

export function resolveAdapter(source: string | undefined): Promise<AdapterResolution> {
  const key = (source ?? config.dataSource) as string;
  let p = cache.get(key);
  if (!p) {
    p = createAdapterFor(key as DataSourceKind | 'auto');
    cache.set(key, p);
  }
  return p;
}
