import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import type { ApiMeta, Filters, RunKey } from '../../shared/types.js';
import { AdapterQueryError, AdapterUnavailableError } from '../adapters/errors.js';
import { resolveAdapter } from '../adapters/index.js';
import { config, safeSchema } from '../config.js';
import {
  createPgPool,
  pgListColumns,
  pgListSchemas,
  pgTestConnection,
} from '../db/postgres.js';
import { chListColumns, chListDatabases, chListTables, chNormalizeDatabase, chTestConnection } from '../db/clickhouse.js';

interface Ctx {
  adapter: import('../adapters/types.js').DataAdapter;
  source: ApiMeta['source'];
  warning: string | null;
}

const SOURCES = new Set(['mock', 'postgres', 'clickhouse', 'auto']);

async function ctxFor(req: Request): Promise<Ctx> {
  const raw = String(req.query.source ?? '');
  const source = SOURCES.has(raw) ? raw : undefined;
  const r = await resolveAdapter(source);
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
    const pool = createPgPool();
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
    const pool = createPgPool();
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
      const database = chNormalizeDatabase(req.query.database ? String(req.query.database) : null);
      const result = await chTestConnection(database);
      const databases = result.ok ? result.databases ?? (await chListDatabases().catch(() => [])) : [];
      const tables = result.ok
        ? result.tables ?? (await chListTables(database).then((t) => t.map((x) => x.name)).catch(() => []))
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
      const database = chNormalizeDatabase(req.query.database ? String(req.query.database) : null);
      const table = String(req.query.table || '');
      if (!table) throw new AdapterQueryError('clickhouse', 'table обязателен');
      try {
        const columns = await chListColumns(database, table);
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
        const r = await chTestConnection(chNormalizeDatabase(req.query.database ? String(req.query.database) : null));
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
