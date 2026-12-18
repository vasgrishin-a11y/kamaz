import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { buildRouter, adapterErrorHandler } from '../server/routes/api.js';
import { createSession, getSession, publicView, sessionStats, destroySession } from '../server/db/session.js';
import { assertReadOnlySql } from '../server/db/readonly.js';
import { config } from '../server/config.js';

let server: Server;
let base = '';

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/v1', buildRouter());
  app.use('/api/v1', adapterErrorHandler);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      base = `http://127.0.0.1:${port}/api/v1`;
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const SECRET_PG = 'super_secret_pg_password';
const SECRET_CH = 'super_secret_ch_password';

function sessionFixture() {
  return createSession({
    scenarioId: 5066,
    pg: {
      host: '127.0.0.1',
      port: 5432,
      database: 'pgs_app_data_db',
      schema: 'public_5066',
      user: 'vasily_admin',
      password: SECRET_PG,
      ssl: 'off',
      metaDatabase: 'pgs_app_metadata_db',
      processingDatabase: 'pgs_app_processing_db',
    },
    ch: {
      url: 'http://127.0.0.1:8123',
      user: 'vasily_admin',
      password: SECRET_CH,
      database: 'Data_public_5066',
      readonly: true,
    },
  });
}

describe('окно настроек подключения (API)', () => {
  it('defaults: предзаполненные параметры без паролей', async () => {
    const res = await fetch(`${base}/connections/defaults`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: {
        scenarioId: number;
        pg: { host: string; schema: string; ssl: string; passwordSet: boolean };
        ch: { url: string; database: string; readonly: boolean; passwordSet: boolean };
      };
    };
    expect(body.data.scenarioId).toBe(config.scenarioId);
    expect(body.data.pg.schema).toBe('public_5066');
    expect(body.data.pg.host).toBeTruthy();
    expect(body.data.pg.passwordSet).toBe(false);
    expect(body.data.ch.database).toBe('Data_public_5066');
    expect(body.data.ch.readonly).toBe(true);
    const raw = JSON.stringify(body);
    expect(raw).not.toContain(SECRET_PG);
    expect(raw).not.toContain(SECRET_CH);
  });

  it('connect без параметров — 400', async () => {
    const res = await fetch(`${base}/connections/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it('connect: сессия создаётся, в ответе нет пароля', async () => {
    const res = await fetch(`${base}/connections/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pg: { host: '127.0.0.1', port: 5432, database: 'pgs_app_data_db', schema: 'public_5066', user: 'vasily_admin', password: SECRET_PG },
        ch: { url: 'http://127.0.0.1:8123', user: 'vasily_admin', password: SECRET_CH, database: 'Data_public_5066' },
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: {
        ok: boolean;
        sessionId: string;
        pg: { ok: boolean | null; message: string };
        ch: { ok: boolean | null; message: string };
        session: { id: string; pg: Record<string, unknown>; ch: Record<string, unknown> };
      };
    };
    expect(body.data.sessionId).toBeTruthy();
    expect(body.data.pg.ok).toBe(false);
    expect(body.data.ch.ok).toBe(false);
    expect(body.data.session.id).toBe(body.data.sessionId);
    const raw = JSON.stringify(body);
    expect(raw).not.toContain(SECRET_PG);
    expect(raw).not.toContain(SECRET_CH);
    destroySession(body.data.sessionId);
  });

  it('versions и diagnostics без сессии — 400', async () => {
    const v = await fetch(`${base}/connections/versions`);
    expect(v.status).toBe(400);
    const d = await fetch(`${base}/connections/diagnostics`);
    expect(d.status).toBe(400);
  });

  it('versions по сессии: версия по умолчанию 5066, пароль не утекает', async () => {
    const s = sessionFixture();
    const res = await fetch(`${base}/connections/versions`, { headers: { 'x-db-session': s.id } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { ok: boolean; defaultScenarioId: number; scenarios: unknown[]; schema: string | null; message: string };
    };
    expect(body.data.defaultScenarioId).toBe(5066);
    expect(Array.isArray(body.data.scenarios)).toBe(true);
    expect(body.data.message).toBeTruthy();
    expect(JSON.stringify(body)).not.toContain(SECRET_PG);
    destroySession(s.id);
  });

  it('diagnostics по сессии: отчёт есть, пароль не утекает', async () => {
    const s = sessionFixture();
    const res = await fetch(`${base}/connections/diagnostics`, { headers: { 'x-db-session': s.id } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { generatedAt: string; postgres: { ok: boolean }; clickhouse: { ok: boolean } };
    };
    expect(body.data.generatedAt).toBeTruthy();
    expect(body.data.postgres.ok).toBe(false);
    expect(body.data.clickhouse.ok).toBe(false);
    const raw = JSON.stringify(body);
    expect(raw).not.toContain(SECRET_PG);
    expect(raw).not.toContain(SECRET_CH);
    destroySession(s.id);
  });
});

describe('серверное хранилище сессий', () => {
  it('publicView скрывает пароль, getSession обновляет активность', () => {
    const s = sessionFixture();
    const view = publicView(s);
    expect(view.id).toBe(s.id);
    expect(view.scenarioId).toBe(5066);
    expect('password' in view.pg).toBe(false);
    expect('password' in view.ch).toBe(false);
    expect(JSON.stringify(view)).not.toContain(SECRET_PG);
    expect(JSON.stringify(view)).not.toContain(SECRET_CH);
    expect(getSession(s.id)?.id).toBe(s.id);
    destroySession(s.id);
    expect(getSession(s.id)).toBeNull();
  });

  it('сессии ограничены по количеству', () => {
    const ids: string[] = [];
    for (let i = 0; i < 25; i++) ids.push(sessionFixture().id);
    expect(sessionStats().count).toBeLessThanOrEqual(20);
    ids.forEach(destroySession);
  });
});

describe('запрет изменяющих запросов (read-only)', () => {
  it('разрешает только читающие конструкции', () => {
    expect(() => assertReadOnlySql('SELECT * FROM independent_demand')).not.toThrow();
    expect(() => assertReadOnlySql('  WITH x AS (SELECT 1) SELECT * FROM x')).not.toThrow();
    expect(() => assertReadOnlySql('SHOW server_version')).not.toThrow();
    expect(() => assertReadOnlySql('DESCRIBE TABLE scenario')).not.toThrow();
    expect(() => assertReadOnlySql('EXPLAIN SELECT 1')).not.toThrow();
  });

  it('отклоняет DML/DDL и несколько операторов', () => {
    for (const sql of [
      'INSERT INTO t VALUES (1)',
      'UPDATE t SET a = 1',
      'DELETE FROM t',
      'TRUNCATE t',
      'DROP TABLE t',
      'CREATE TABLE t (a int)',
      'ALTER TABLE t ADD COLUMN a int',
      'GRANT ALL ON t TO x',
      'SELECT 1; DROP TABLE t',
    ]) {
      expect(() => assertReadOnlySql(sql), sql).toThrow();
    }
  });
});
