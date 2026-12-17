import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import type { ApiMeta, Filters, RunKey } from '../../shared/types.js';
import { AdapterQueryError, AdapterUnavailableError } from '../adapters/errors.js';
import { resolveAdapter } from '../adapters/index.js';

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
            pgSchema: process.env.PGSCHEMA || 'public_5066',
            chDatabase: process.env.CH_DATABASE || 'Data_public_5066',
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
