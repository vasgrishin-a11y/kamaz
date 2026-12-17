import 'dotenv/config';

const num = (v: string | undefined, d: number) => (v ? Number(v) || d : d);

export const config = {
  port: num(process.env.PORT, 3001),
  dataSource: (process.env.DATA_SOURCE || 'mock') as 'mock' | 'postgres' | 'clickhouse' | 'auto',
  /** Версия планирования In.Plan по умолчанию. */
  scenarioId: num(process.env.SCENARIO_ID, 5066),
  pg: {
    host: process.env.PGHOST || '127.0.0.1',
    port: num(process.env.PGPORT, 5432),
    user: process.env.PGUSER || '',
    password: process.env.PGPASSWORD || '',
    database: process.env.PGDATABASE || 'pgs_app_data_db',
    schema: process.env.PGSCHEMA || 'public_5066',
    metaDatabase: process.env.PGMETADATABASE || 'pgs_app_metadata_db',
    processingDatabase: process.env.PGPROCESSINGDATABASE || 'pgs_app_processing_db',
    ssl: (process.env.PGSSL || 'auto') as 'auto' | 'off' | 'insecure' | 'strict',
  },
  ch: {
    url: process.env.CH_URL || 'http://127.0.0.1:8123',
    user: process.env.CH_USER || 'default',
    password: process.env.CH_PASSWORD || '',
    database: process.env.CH_DATABASE || 'Data_public_5066',
  },
};

/** Известные параметры подключения In.Plan — предзаполнение окна настроек (пароль не включён). */
export const inplanDefaults = {
  scenarioId: 5066,
  pg: {
    host: '172.29.0.10',
    port: 5432,
    database: 'pgs_app_data_db',
    schema: 'public_5066',
    user: 'vasily_admin',
    ssl: 'off' as const,
    metaDatabase: 'pgs_app_metadata_db',
    processingDatabase: 'pgs_app_processing_db',
  },
  ch: {
    url: 'http://172.29.0.10:8123',
    user: 'vasily_admin',
    database: 'Data_public_5066',
  },
};

/** Строгая валидация имени схемы: только public_NNNN. Никакой интерполяции произвольной строки. */
export function safeSchema(name: string): string | null {
  return /^public_\d{1,6}$/.test(name) ? name : null;
}

/** Идентификатор таблицы: только буквы/цифры/подчёркивание. */
export function safeIdent(name: string): string | null {
  return /^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(name) ? name : null;
}
