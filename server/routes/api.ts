import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import type { ApiMeta, Filters, RunKey } from '../../shared/types.js';
import { AdapterQueryError, AdapterUnavailableError } from '../adapters/errors.js';
import { clearAdapterCache, resolveAdapter } from '../adapters/index.js';
import { config, inplanDefaults, safeSchema } from '../config.js';
import {
  createPgPool,
  pgListColumns,
  pgListSchemas,
  pgTestConnection,
} from '../db/postgres.js';
import {
  chConnectionFromConfig,
  chListColumns,
  chListDatabases,
  chListTables,
  chNormalizeDatabase,
  chTestConnection,
  type ChConnection,
} from '../db/clickhouse.js';
import {
  chConnectionFromSession,
  createSession,
  destroySession,
  getSession,
  pgPoolFromSession,
  publicView,
} from '../db/session.js';
import { runClickHouseDiagnostics, runPostgresDiagnostics } from '../db/diagnostics.js';

interface Ctx {
  adapter: import('../adapters/types.js').DataAdapter;
  source: ApiMeta['source'];
  warning: string | null;
}

const SOURCES = new Set(['demo', 'mock', 'postgres', 'clickhouse', 'auto']);

function sessionIdOf(req: Request): string | null {
  const h = req.header('x-db-session');
  if (h && h.trim()) return h.trim();
  const q = req.query.sessionId;
  return q ? String(q) : null;
}

async function ctxFor(req: Request): Promise<Ctx> {
  const raw = String(req.query.source ?? '');
  const source = SOURCES.has(raw) ? raw : undefined;
  const r = await resolveAdapter(source, sessionIdOf(req));
  return { adapter: r.adapter, source: r.adapter.kind, warning: r.warning };
}

function parseFilters(q: Request['query']): Filters {
  const s = (v: unknown) => (v == null || v === '' ? null : String(v));
  const num = (v: unknown) => (v == null || v === '' ? null : Number(v));
  const calendar = (s(q.calendar) ?? 'W8') as Filters['calendar'];
  return {
    scenarioId: num(q.scenarioId),
    runKey: s(q.runId)
      ? ({ scenarioId: num(q.scenarioId) ?? 5066, datasetId: s(q.datasetId) ?? 'DS-5066', runId: s(q.runId) } as RunKey)
      : null,
    portfolioId: s(q.portfolioId),
    orderId: s(q.orderId),
    orderLineId: s(q.orderLineId),
    productCode: s(q.productCode),
    materialCode: s(q.materialCode),
    plantCode: s(q.plantCode),
    warehouseCode: s(q.warehouseCode),
    configuration: s(q.configuration),
    plannedOrderId: s(q.plannedOrderId),
    senderCode: s(q.senderCode),
    receiverCode: s(q.receiverCode),
    level: num(q.level),
    dateFrom: s(q.dateFrom),
    dateTo: s(q.dateTo),
    status: s(q.status),
    qualityStatus: s(q.qualityStatus),
    calendar: ['W8', 'D5', 'TAT'].includes(calendar) ? calendar : 'W8',
    search: s(q.search) ?? '',
  };
}

function plainMeta(req: Request, elapsedMs = 0): ApiMeta {
  return {
    source: 'mock',
    demo: true,
    scenarioId: Number(req.query.scenarioId ?? 5066),
    runKey: null,
    portfolioId: (req.query.portfolioId as string) || null,
    generatedAt: new Date().toISOString(),
    elapsedMs,
    warning: null,
  };
}

function meta(ctx: Ctx, req: Request, elapsedMs = 0): ApiMeta {
  return {
    source: ctx.source,
    demo: ctx.source === 'mock',
    scenarioId: Number(req.query.scenarioId ?? 5066),
    runKey: parseFilters(req.query).runKey,
    portfolioId: (req.query.portfolioId as string) || null,
    generatedAt: new Date().toISOString(),
    elapsedMs,
    warning: ctx.warning,
  };
}

/** Оборачивает обработчик: замер времени, единая конверт ответа, проброс ошибок. */
function timed(fn: (req: Request, ctx: Ctx) => Promise<unknown>) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const t0 = performance.now();
    try {
      const ctx = await ctxFor(req);
      const data = await fn(req, ctx);
      res.json({ data, meta: meta(ctx, req, Math.round(performance.now() - t0)) });
    } catch (e) {
      next(e);
    }
  };
}

export function buildRouter(): Router {
  const router = Router();

  /** Пул PG из сессии (пароль — только в RAM), иначе из окружения. */
  function pgPoolFor(req: Request) {
    const s = getSession(sessionIdOf(req));
    return s ? pgPoolFromSession(s.pg) : createPgPool();
  }

  /** Параметры CH из сессии, иначе из окружения. */
  function chConnFor(req: Request): ChConnection {
    const s = getSession(sessionIdOf(req));
    return s ? chConnectionFromSession(s.ch) : chConnectionFromConfig();
  }

  // Предзаполненные параметры для окна настроек (без паролей).
  router.get('/connections/defaults', async (req, res) => {
    // env-переменные важнее; если их нет — известные параметры In.Plan.
    const pgHost = process.env.PGHOST || inplanDefaults.pg.host;
    const pgPort = process.env.PGPORT ? Number(process.env.PGPORT) : inplanDefaults.pg.port;
    const pgUser = process.env.PGUSER || inplanDefaults.pg.user;
    const pgSsl = (process.env.PGSSL || inplanDefaults.pg.ssl) as 'auto' | 'off' | 'insecure' | 'strict';
    const pgDatabase = process.env.PGDATABASE || inplanDefaults.pg.database;
    const pgSchema = process.env.PGSCHEMA || inplanDefaults.pg.schema;
    const pgMeta = process.env.PGMETADATABASE || inplanDefaults.pg.metaDatabase;
    const pgProc = process.env.PGPROCESSINGDATABASE || inplanDefaults.pg.processingDatabase;
    const chUrl = process.env.CH_URL || inplanDefaults.ch.url;
    const chUser = process.env.CH_USER || inplanDefaults.ch.user;
    const chDatabase = process.env.CH_DATABASE || inplanDefaults.ch.database;
    res.json({
      data: {
        scenarioId: process.env.SCENARIO_ID ? Number(process.env.SCENARIO_ID) : inplanDefaults.scenarioId,
        pg: {
          host: pgHost,
          port: pgPort,
          database: pgDatabase,
          schema: pgSchema,
          user: pgUser,
          metaDatabase: pgMeta,
          processingDatabase: pgProc,
          ssl: pgSsl,
          passwordSet: Boolean(config.pg.password),
        },
        ch: {
          url: chUrl,
          user: chUser,
          database: chDatabase,
          readonly: true,
          passwordSet: Boolean(config.ch.password),
        },
      },
      meta: plainMeta(req),
    });
  });

  // ── Сессия подключения: параметры введены в UI, пароль — только в RAM ───────
  router.post('/connections/connect', async (req, res, next) => {
    const t0 = performance.now();
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const pg = body.pg as Record<string, unknown> | undefined;
      const ch = body.ch as Record<string, unknown> | undefined;
      if (!pg && !ch) {
        return res.status(400).json({ error: { code: 'bad_request', message: 'Передайте параметры pg или ch' } });
      }
      const pgConfig = {
        host: String(pg?.host ?? config.pg.host),
        port: Number(pg?.port ?? config.pg.port),
        database: String(pg?.database ?? config.pg.database),
        user: String(pg?.user ?? config.pg.user),
        password: String(pg?.password ?? ''),
        schema: String(pg?.schema ?? config.pg.schema),
        ssl: String(pg?.ssl ?? config.pg.ssl) as 'auto' | 'off' | 'insecure' | 'strict',
        metaDatabase: String(pg?.metaDatabase ?? config.pg.metaDatabase),
        processingDatabase: String(pg?.processingDatabase ?? config.pg.processingDatabase),
      };
      const chConfig = {
        url: String(ch?.url ?? config.ch.url),
        user: String(ch?.user ?? config.ch.user),
        password: String(ch?.password ?? ''),
        database: String(ch?.database ?? config.ch.database),
        readonly: ch?.readonly !== false,
      };
      // проверяем обе БД независимо и параллельно: медленная не блокирует вторую
      const [pgResult, chResult] = await Promise.all([
        pg
          ? (async () => {
              const pool = pgPoolFromSession(pgConfig);
              try {
                return await pgTestConnection(pool);
              } finally {
                await pool.end().catch(() => undefined);
              }
            })()
          : Promise.resolve(null),
        ch ? chTestConnection(chConfig.database, chConfig) : Promise.resolve(null),
      ]);
      const session = createSession({
        pg: pgConfig,
        ch: chConfig,
        scenarioId: Number(body.scenarioId ?? config.scenarioId),
      });
      clearAdapterCache();
      res.json({
        data: {
          ok: (pgResult ? pgResult.ok : true) && (chResult ? chResult.ok : true),
          sessionId: session.id,
          pg: { ok: pgResult?.ok ?? null, message: pgResult?.message ?? 'не проверялось' },
          ch: { ok: chResult?.ok ?? null, message: chResult?.message ?? 'не проверялось' },
          session: publicView(session),
        },
        meta: plainMeta(req, Math.round(performance.now() - t0)),
      });
    } catch (e) {
      next(e);
    }
  });

  router.post('/connections/disconnect', async (req, res) => {
    const s = getSession(sessionIdOf(req));
    if (s) destroySession(s.id);
    clearAdapterCache();
    res.json({ data: { ok: true, session: null }, meta: plainMeta(req) });
  });

  router.get('/connections/versions', async (req, res, next) => {
    const t0 = performance.now();
    try {
      const s = getSession(sessionIdOf(req));
      if (!s) return res.status(400).json({ error: { code: 'no_session', message: 'Нет активной сессии. Сначала нажмите «Подключиться».' } });
      const pool = pgPoolFor(req);
      try {
        const d = await runPostgresDiagnostics(
          pool,
          { host: s.pg.host, port: s.pg.port, user: s.pg.user, password: s.pg.password, database: s.pg.database },
          { schema: s.pg.schema, detailed: false },
        );
        const scenarios = d.metadataDatabase?.scenarios ?? [];
        const def = scenarios.find((x) => x.id === s.scenarioId) ?? scenarios[0] ?? null;
        res.json({
          data: {
            ok: d.ok,
            defaultScenarioId: s.scenarioId,
            defaultScenario: def?.name ?? `scenario ${s.scenarioId}`,
            scenarios,
            schema: d.schemaExists ? s.pg.schema : null,
            schemaExists: d.schemaExists,
            schemas: d.schemas ?? [],
            message: d.message,
          },
          meta: plainMeta(req, Math.round(performance.now() - t0)),
        });
      } finally {
        await pool.end().catch(() => undefined);
      }
    } catch (e) {
      next(e);
    }
  });

  router.get('/connections/diagnostics', async (req, res, next) => {
    const t0 = performance.now();
    try {
      const s = getSession(sessionIdOf(req));
      if (!s) return res.status(400).json({ error: { code: 'no_session', message: 'Нет активной сессии. Сначала нажмите «Подключиться».' } });
      const pool = pgPoolFor(req);
      try {
        const base = {
          host: s.pg.host,
          port: s.pg.port,
          user: s.pg.user,
          password: s.pg.password,
          database: s.pg.database,
        };
        const [pgd, chd] = await Promise.all([
          runPostgresDiagnostics(pool, base, { schema: s.pg.schema, detailed: true }),
          runClickHouseDiagnostics({
            url: s.ch.url,
            user: s.ch.user,
            password: s.ch.password,
            database: s.ch.database,
            detailed: true,
          }),
        ]);
        res.json({
          data: {
            generatedAt: new Date().toISOString(),
            postgres: pgd,
            clickhouse: chd,
          },
          meta: plainMeta(req, Math.round(performance.now() - t0)),
        });
      } finally {
        await pool.end().catch(() => undefined);
      }
    } catch (e) {
      next(e);
    }
  });

  router.get('/health', async (req, res, next) => {
    try {
      const ctx = await ctxFor(req);
      const h = await ctx.adapter.health();
      res.json({
        data: { status: h.ok ? 'ok' : 'degraded', adapter: ctx.source, health: h, demo: ctx.source === 'mock' },
        meta: meta(ctx, req),
      });
    } catch (e) {
      next(e);
    }
  });

  router.get('/connections/status', async (req, res, next) => {
    try {
      const ctx = await ctxFor(req);
      const h = await ctx.adapter.health();
      res.json({
        data: {
          source: ctx.source,
          demo: ctx.source === 'mock',
          available: h.ok,
          message: h.message,
          warning: ctx.warning,
          config: {
            dataSource: process.env.DATA_SOURCE || 'mock',
            pgHost: config.pg.host,
            pgPort: String(config.pg.port),
            pgDatabase: config.pg.database,
            pgUser: config.pg.user,
            pgSchema: config.pg.schema,
            pgPasswordSet: Boolean(config.pg.password),
            chUrl: config.ch.url,
            chUser: config.ch.user,
            chDatabase: config.ch.database,
            chPasswordSet: Boolean(config.ch.password),
          },
        },
        meta: meta(ctx, req),
      });
    } catch (e) {
      next(e);
    }
  });

  router.get('/scenarios', timed(async (_req, ctx) => [await ctx.adapter.getScenario()]));
  router.get('/scenarios/:id/runs', timed(async (req, ctx) => ctx.adapter.getRuns(Number(req.params.id))));
  router.get('/portfolios', timed(async (_req, ctx) => ctx.adapter.getPortfolios()));
  router.get('/calendars', timed(async (_req, ctx) => ctx.adapter.getCalendars()));
  router.get('/locations', timed(async (_req, ctx) => ctx.adapter.getLocations()));

  router.get('/overview', timed(async (req, ctx) => ctx.adapter.getOverview(parseFilters(req.query))));
  router.get('/orders', timed(async (req, ctx) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize) || 50));
    const sortField = String(req.query.sortField || 'releaseDate');
    const sortDir = req.query.sortDir === 'desc' ? 'desc' : 'asc';
    return ctx.adapter.getOrders({ filters: parseFilters(req.query), page, pageSize, sort: { field: sortField, dir: sortDir } });
  }));
  router.get('/orders/:id', timed(async (req, ctx) =>
    ctx.adapter.getOrderDetail(req.params.id, (req.query.lineId as string) || null, parseFilters(req.query))));
  router.get('/orders/:id/bom', timed(async (req, ctx) =>
    ctx.adapter.getOrderBom(req.params.id, (req.query.lineId as string) || null, parseFilters(req.query))));
  router.get('/orders/:id/requirements', timed(async (req, ctx) =>
    ctx.adapter.getOrderRequirements(req.params.id, (req.query.lineId as string) || null, parseFilters(req.query))));
  router.get('/orders/:id/trace', timed(async (req, ctx) => {
    const materialCode = String(req.query.materialCode || '');
    if (!materialCode) throw new AdapterQueryError(ctx.source, 'materialCode обязателен');
    return ctx.adapter.getRequirementTrace(req.params.id, materialCode, parseFilters(req.query));
  }));

  router.get('/network', timed(async (req, ctx) => {
    const mode = String(req.query.mode || 'org') as 'org' | 'tech' | 'order';
    return ctx.adapter.getNetwork(parseFilters(req.query), mode);
  }));
  router.get('/requirements', timed(async (req, ctx) => {
    const limit = Math.min(5000, Math.max(1, Number(req.query.limit) || 500));
    return ctx.adapter.getRequirements(parseFilters(req.query), limit);
  }));
  router.get('/schedule', timed(async (req, ctx) => {
    const orderId = String(req.query.orderId || '');
    const mode = (String(req.query.mode || 'order') as 'order' | 'material' | 'division' | 'portfolio');
    if (mode === 'order' && !orderId) throw new AdapterQueryError(ctx.source, 'orderId обязателен');
    return ctx.adapter.getSchedule(orderId, (req.query.lineId as string) || null, String(req.query.calendar || 'W8'), {
      mode,
      materialCode: (req.query.materialCode as string) || null,
      receiverCode: (req.query.receiverCode as string) || null,
    });
  }));
  router.get('/schedule/shift', timed(async (req, ctx) => {
    const orderId = String(req.query.orderId || '');
    const newDate = String(req.query.newDate || '');
    if (!orderId || !newDate) throw new AdapterQueryError(ctx.source, 'orderId и newDate обязательны');
    return ctx.adapter.shiftRelease(orderId, (req.query.lineId as string) || null, newDate, String(req.query.calendar || 'W8'));
  }));

  // ── Диагностика подключений (только чтение, без учётных данных в ответе) ────────
  router.get('/connections/postgres', async (req, res, next) => {
    const t0 = performance.now();
    const pool = pgPoolFor(req);
    try {
      const requested = req.query.schema ? String(req.query.schema) : undefined;
      if (requested && !safeSchema(requested)) {
        throw new AdapterQueryError('postgres', `Недопустимое имя схемы: ${requested}`);
      }
      const result = await pgTestConnection(pool);
      const schemas = result.ok
        ? requested
          ? await pgListSchemas(pool).catch(() => [])
          : result.schemaCandidates ?? (await pgListSchemas(pool).catch(() => []))
        : [];
      res.json({
        data: {
          ...result,
          schemaCandidates: schemas,
          requestedSchema: requested ?? config.pg.schema,
          config: {
            host: config.pg.host,
            port: config.pg.port,
            database: config.pg.database,
            user: config.pg.user,
            schema: config.pg.schema,
            metaDatabase: config.pg.metaDatabase,
            passwordSet: Boolean(config.pg.password),
          },
        },
        meta: plainMeta(req, Math.round(performance.now() - t0)),
      });
    } catch (e) {
      next(e);
    } finally {
      await pool.end().catch(() => undefined);
    }
  });

  router.get('/connections/postgres/columns', async (req, res, next) => {
    const t0 = performance.now();
    const pool = pgPoolFor(req);
    try {
      const schema = String(req.query.schema || config.pg.schema);
      const table = String(req.query.table || '');
      if (!safeSchema(schema)) throw new AdapterQueryError('postgres', `Недопустимое имя схемы: ${schema}`);
      if (!table) throw new AdapterQueryError('postgres', 'table обязателен');
      try {
        const columns = await pgListColumns(pool, schema, table);
        res.json({ data: { ok: true, schema, table, columns }, meta: plainMeta(req, Math.round(performance.now() - t0)) });
      } catch (e) {
        res.json({
          data: { ok: false, schema, table, columns: [], message: (e as Error).message },
          meta: plainMeta(req, Math.round(performance.now() - t0)),
        });
      }
    } catch (e) {
      next(e);
    } finally {
      await pool.end().catch(() => undefined);
    }
  });

  router.get('/connections/clickhouse', async (req, res, next) => {
    const t0 = performance.now();
    try {
      const p = chConnFor(req);
      const database = chNormalizeDatabase(req.query.database ? String(req.query.database) : p.database);
      const result = await chTestConnection(database, p);
      const databases = result.ok ? result.databases ?? (await chListDatabases().catch(() => [])) : [];
      const tables = result.ok
        ? result.tables ?? (await chListTables(database, chConnFor(req)).then((t) => t.map((x) => x.name)).catch(() => []))
        : [];
      res.json({
        data: {
          ...result,
          databases,
          tables,
          config: {
            url: config.ch.url,
            user: config.ch.user,
            database,
            passwordSet: Boolean(config.ch.password),
          },
        },
        meta: plainMeta(req, Math.round(performance.now() - t0)),
      });
    } catch (e) {
      next(e);
    }
  });

  router.get('/connections/clickhouse/columns', async (req, res, next) => {
    const t0 = performance.now();
    try {
      const p = chConnFor(req);
      const database = chNormalizeDatabase(req.query.database ? String(req.query.database) : p.database);
      const table = String(req.query.table || '');
      if (!table) throw new AdapterQueryError('clickhouse', 'table обязателен');
      try {
        const columns = await chListColumns(database, table, chConnFor(req));
        res.json({ data: { ok: true, database, table, columns }, meta: plainMeta(req, Math.round(performance.now() - t0)) });
      } catch (e) {
        res.json({
          data: { ok: false, database, table, columns: [], message: (e as Error).message },
          meta: plainMeta(req, Math.round(performance.now() - t0)),
        });
      }
    } catch (e) {
      next(e);
    }
  });

  router.get('/connections/test', async (req, res, next) => {
    const t0 = performance.now();
    const source = String(req.query.source ?? 'mock');
    try {
      if (source === 'postgres') {
        const pool = createPgPool();
        try {
          const r = await pgTestConnection(pool);
          res.json({ data: { source, ...r }, meta: plainMeta(req, Math.round(performance.now() - t0)) });
        } finally {
          await pool.end().catch(() => undefined);
        }
        return;
      }
      if (source === 'clickhouse') {
        const p = chConnFor(req);
        const r = await chTestConnection(chNormalizeDatabase(req.query.database ? String(req.query.database) : p.database), p);
        res.json({ data: { source, ...r }, meta: plainMeta(req, Math.round(performance.now() - t0)) });
        return;
      }
      if (source === 'mock') {
        res.json({
          data: { source, ok: true, message: 'Демонстрационные данные (mock), БД не требуется' },
          meta: plainMeta(req, Math.round(performance.now() - t0)),
        });
        return;
      }
      throw new AdapterQueryError(source, `Неизвестный источник: ${source}`);
    } catch (e) {
      next(e);
    }
  });

  router.get('/performance', timed(async (_req, ctx) => ctx.adapter.getPerformance()));
  router.get('/data-quality', timed(async (req, ctx) => ctx.adapter.getDataQuality(parseFilters(req.query))));
  // Псевдоним по терминологии ТЗ: результаты проверок качества расчёта.
  router.get('/validation', timed(async (req, ctx) => ctx.adapter.getDataQuality(parseFilters(req.query))));

  // Обязательный формат экспорта КАМАЗ: 11 полей, серверный CSV (без ограничения браузера).
  router.get('/exports/requirements', async (req, res, next) => {
    try {
      const ctx = await ctxFor(req);
      const limit = Math.min(200000, Math.max(1, Number(req.query.limit) || 20000));
      const page = await ctx.adapter.getRequirements(parseFilters(req.query), limit);
      const header = [
        'Плановый заказ',
        'Сбытовой заказ',
        'Материал',
        'Завод',
        'Склад',
        'Потребность',
        'ЕИ',
        'Дата',
        'Время',
        'Получатель',
        'Отправитель',
      ];
      const esc = (v: unknown) => {
        const str = v == null ? '' : String(v);
        return /[";,\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
      };
      const lines = page.rows.map((r) =>
        [
          r.planOrderId,
          r.customerOrderId,
          r.materialCode,
          r.plantCode,
          r.warehouseCode,
          r.quantity,
          r.uom,
          r.needDate,
          r.needTime,
          r.receiverCode,
          r.senderCode,
        ]
          .map(esc)
          .join(';'),
      );
      const csv = '﻿' + [header.join(';'), ...lines].join('\r\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="kamaz_requirements_5066.csv"');
      res.send(csv);
    } catch (e) {
      next(e);
    }
  });

  return router;
}

/** Единый обработчик ошибок адаптеров: понятное состояние в UI, процесс не падает. */
export function adapterErrorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AdapterUnavailableError || err instanceof AdapterQueryError) {
    res.status(err instanceof AdapterUnavailableError ? 503 : 502).json({
      error: { code: err.name, adapter: err.adapter, message: err.message },
    });
    return;
  }
  const message = err instanceof Error ? err.message : 'Неизвестная ошибка';
  res.status(500).json({ error: { code: 'internal_error', message } });
}
