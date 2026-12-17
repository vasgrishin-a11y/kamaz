import 'dotenv/config';

const num = (v: string | undefined, d: number) => (v ? Number(v) || d : d);

export const config = {
  port: num(process.env.PORT, 3001),
  dataSource: (process.env.DATA_SOURCE || 'mock') as 'mock' | 'postgres' | 'clickhouse' | 'auto',
  pg: {
    host: process.env.PGHOST || '127.0.0.1',
    port: num(process.env.PGPORT, 5432),
    user: process.env.PGUSER || '',
    password: process.env.PGPASSWORD || '',
    database: process.env.PGDATABASE || 'pgs_app_data_db',
    schema: process.env.PGSCHEMA || 'public_5066',
    metaDatabase: process.env.PGMETADATABASE || 'pgs_app_metadata_db',
  },
  ch: {
    url: process.env.CH_URL || 'http://127.0.0.1:8123',
    user: process.env.CH_USER || 'default',
    password: process.env.CH_PASSWORD || '',
    database: process.env.CH_DATABASE || 'Data_public_5066',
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
