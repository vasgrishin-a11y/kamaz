import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { buildRouter, adapterErrorHandler } from '../server/routes/api.js';

let server: Server;
let base = '';

beforeAll(async () => {
  const app = express();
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

async function get<T>(path: string): Promise<{ status: number; body: { data: T; meta: { source: string; demo: boolean; warning: string | null } } }> {
  const res = await fetch(`${base}${path}`);
  return { status: res.status, body: (await res.json()) as never };
}

describe('API v1 (mock-режим)', () => {
  it('health: источник mock, демо', async () => {
    const { status, body } = await get<{ status: string; adapter: string; demo: boolean }>('/health');
    expect(status).toBe(200);
    expect(body.data.adapter).toBe('mock');
    expect(body.data.demo).toBe(true);
    expect(body.meta.source).toBe('mock');
  });

  it('portfolios: один вариант — 12 000 заказов', async () => {
    const { body } = await get<{ id: string; orderCount: number }[]>('/portfolios');
    expect(body.data.map((p) => p.id)).toEqual(['p12000']);
    expect(body.data.map((p) => p.orderCount)).toEqual([12000]);
  });

  it('overview: KPI согласованы, есть определения', async () => {
    const { body } = await get<{
      kpi: {
        targetOrders: number;
        loadedOrders: number;
        vehiclesOrdered: number;
        planOrders: number;
        specCount: number;
        uniqueMaterials: number;
        traceabilityPct: number;
        ordersInPortfolio: number;
        ordersConfirmed: number;
        requirementRows: number;
        issues: number;
        definitions: Record<string, string>;
      };
      flow: { key: string }[];
      demo: boolean;
    }>('/overview?portfolioId=p12000');
    expect(body.data.kpi.ordersInPortfolio).toBe(12000);
    expect(body.data.kpi.ordersConfirmed).toBeLessThanOrEqual(12000);
    expect(body.data.kpi.requirementRows).toBeGreaterThan(0);
    expect(Object.keys(body.data.kpi.definitions).length).toBeGreaterThanOrEqual(10);
    expect(body.data.kpi.targetOrders).toBe(12000);
    expect(body.data.kpi.loadedOrders).toBe(12000);
    expect(body.data.kpi.vehiclesOrdered).toBeGreaterThan(0);
    expect(body.data.kpi.specCount).toBe(7);
    expect(body.data.kpi.uniqueMaterials).toBeGreaterThan(0);
    expect(body.data.kpi.traceabilityPct).toBeGreaterThan(99);
    expect(body.data.flow.map((f) => f.key)).toEqual(['orders', 'vehicles', 'nodes', 'components', 'requirements']);
    expect(body.data.demo).toBe(true);
  });

  it('orders: пагинация и поиск', async () => {
    const page1 = await get<{ orders: { id: string }[]; total: number; page: number }>('/orders?portfolioId=p12000&page=1&pageSize=10');
    expect(page1.body.data.orders.length).toBe(10);
    expect(page1.body.data.total).toBe(12000);
    const found = await get<{ total: number }>('/orders?portfolioId=p12000&search=KD-000001');
    expect(found.body.data.total).toBeGreaterThanOrEqual(1);
  });

  it('order detail: дерево BOM и потребности прослеживаются до заказа', async () => {
    const { body } = await get<{
      order: { id: string };
      bom: { orderId: string; level: number; phantom: boolean }[];
      requirements: { customerOrderId: string; orderLineId: string }[];
      maxDepth: number;
      demo: boolean;
    }>('/orders/KD-000001?portfolioId=p12000');
    expect(body.data.order.id).toBe('KD-000001');
    expect(body.data.maxDepth).toBeGreaterThanOrEqual(4);
    expect(body.data.bom.every((n) => n.orderId === 'KD-000001')).toBe(true);
    expect(body.data.requirements.every((r) => r.customerOrderId === 'KD-000001')).toBe(true);
    expect(body.data.demo).toBe(true);
  });

  it('trace: объяснение потребности', async () => {
    const detail = await get<{ requirements: { materialCode: string }[] }>('/orders/KD-000001?portfolioId=p12000');
    const code = detail.body.data.requirements[0].materialCode;
    const { body } = await get<{
      explanation: { customerOrder: string; rateKnown: boolean };
      chain: unknown[];
      dependants: { planOrderId: string; customerOrderId: string; materialCode: string }[];
      dependantsTruncated: boolean;
    }>(`/orders/KD-000001/trace?portfolioId=p12000&materialCode=${encodeURIComponent(code)}`);
    expect(body.data.explanation.customerOrder).toBe('KD-000001');
    expect(body.data.chain.length).toBeGreaterThan(1);
    // Обратная прослеживаемость: зависимости показываются и снабжены идентификаторами.
    expect(Array.isArray(body.data.dependants)).toBe(true);
    expect(body.data.dependants.length).toBeGreaterThan(0);
    expect(body.data.dependants[0].planOrderId).toBeTruthy();
    expect(body.data.dependants[0].customerOrderId).toBeTruthy();
    expect(typeof body.data.dependantsTruncated).toBe('boolean');
  });

  it('schedule: четыре режима календарного планирования', async () => {
    const order = await get<{ lanes: unknown[]; milestones: unknown[] }>('/schedule?portfolioId=p12000&orderId=KD-000001');
    expect(order.body.data.lanes.length).toBeGreaterThan(0);
    expect(order.body.data.milestones.length).toBeGreaterThan(0);
    const portfolio = await get<{ lanes: unknown[]; milestones: { label: string }[] }>(
      '/schedule?portfolioId=p12000&mode=portfolio',
    );
    expect(portfolio.body.data.lanes.length).toBeGreaterThan(0);
    expect(portfolio.body.data.milestones[0].label).toContain('плановых заказов');
    const division = await get<{ lanes: unknown[] }>('/schedule?portfolioId=p12000&mode=division&receiverCode=CEH-02');
    expect(division.body.data.lanes.length).toBeGreaterThan(0);
  });

  it('exports/requirements: обязательный формат КАМАЗ (11 полей)', async () => {
    const res = await fetch(`${base}/exports/requirements?portfolioId=p12000&limit=3`);
    expect(res.status).toBe(200);
    const text = await res.text();
    const lines = text.trim().split('\r\n');
    expect(lines.length).toBe(4);
    expect(lines[0].split(';').length).toBe(11);
    expect(lines[0]).toContain('Плановый заказ');
    expect(lines[0]).toContain('Отправитель');
  });

  it('network: три режима, узлы и связи', async () => {
    for (const mode of ['org', 'tech', 'order']) {
      const { body } = await get<{ nodes: unknown[]; edges: unknown[]; mode: string }>(`/network?portfolioId=p12000&mode=${mode}`);
      expect(body.data.mode).toBe(mode);
      expect(body.data.nodes.length).toBeGreaterThan(0);
      expect(body.data.edges.length).toBeGreaterThan(0);
    }
  });

  it('schedule: дорожки и вехи', async () => {
    const { body } = await get<{ lanes: unknown[]; milestones: { kind: string }[]; calendar: { code: string } }>(
      '/schedule?orderId=KD-000001&portfolioId=p12000&calendar=W8',
    );
    expect(body.data.calendar.code).toBe('W8');
    expect(body.data.lanes.length).toBeGreaterThan(3);
    expect(body.data.milestones.some((m) => m.kind === 'release')).toBe(true);
  });

  it('schedule/shift: модельный эксперимент изолирован', async () => {
    const { body } = await get<{ modelOnly: boolean; shiftDays: number; changedRequirements: unknown[] }>(
      '/schedule/shift?orderId=KD-000001&portfolioId=p12000&newDate=2026-11-20&calendar=W8',
    );
    expect(body.data.modelOnly).toBe(true);
    expect(typeof body.data.shiftDays).toBe('number');
    expect(Array.isArray(body.data.changedRequirements)).toBe(true);
  });

  it('performance: один вариант, запуски помечены как модельные', async () => {
    const { body } = await get<{
      portfolios: { id: string; status: string; runs: { durationMs: number | null; demo: boolean }[] }[];
      hypothesis: { key: string; status: string }[];
      passport: { scenarioId: number; datasetId: string; runId: string; processProfileId: number; targetVolume: number } | null;
      stages: { key: string; durationMs: number | null }[];
      completeness: { ordersIn: number; ordersInResult: number } | null;
    }>('/performance');
    expect(body.data.portfolios.length).toBe(1);
    const p = body.data.portfolios[0];
    expect(p.id).toBe('p12000');
    expect(p.runs.length).toBeGreaterThan(1);
    expect(p.runs.every((r) => r.demo)).toBe(true);
    expect(body.data.hypothesis.length).toBe(3);
    expect(body.data.hypothesis.some((h) => h.status === 'not_checked')).toBe(true);
    expect(body.data.passport?.scenarioId).toBe(5066);
    expect(body.data.passport?.processProfileId).toBe(105);
    expect(body.data.passport?.targetVolume).toBe(12000);
    expect(body.data.stages.length).toBeGreaterThan(0);
    expect(body.data.completeness?.ordersIn).toBe(12000);
  });

  it('data-quality: проверки и происхождение полей', async () => {
    const { body } = await get<{ validations: { code: string }[]; lineage: { field: string }[] }>('/data-quality?portfolioId=p12000');
    expect(body.data.validations.length).toBeGreaterThan(5);
    expect(body.data.lineage.length).toBeGreaterThan(3);
  });

  it('ошибки адаптера возвращают понятный код, а не 500 HTML', async () => {
    const res = await fetch(`${base}/orders/KD-000001/trace?portfolioId=p12000`);
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: { code: string; adapter: string } };
    expect(body.error.code).toBe('AdapterQueryError');
  });

  it('диагностика подключений: есть конфигурация и не утекают пароли', async () => {
    const res = await fetch(`${base}/connections/postgres`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { ok: boolean; message: string; config: Record<string, string | number> };
    };
    expect(typeof body.data.ok).toBe('boolean');
    expect(body.data.message).toBeTruthy();
    expect(body.data.config.passwordSet).toBe(false);
    expect(JSON.stringify(body.data.config)).not.toContain('demo_password');
    expect(JSON.stringify(body.data.config)).not.toContain('PGPASSWORD');
    const ch = (await (await fetch(`${base}/connections/clickhouse`)).json()) as {
      data: { ok: boolean; config: Record<string, string> };
    };
    expect(typeof ch.data.ok).toBe('boolean');
    expect(ch.data.config.passwordSet).toBe(false);
  });

  it('подключение к несуществующей БД — понятный статус, а не падение', async () => {
    const t = (await (await fetch(`${base}/connections/test?source=postgres`)).json()) as {
      data: { source: string; ok: boolean; message: string };
    };
    expect(t.data.source).toBe('postgres');
    expect(typeof t.data.ok).toBe('boolean');
  });

  it('переключение источника: postgres без конфигурации → fallback на mock с предупреждением', async () => {
    const { body } = await get<{ adapter?: string }>('/health?source=postgres');
    // без PGUSER адаптер не поднимается — ожидаем mock и предупреждение в meta
    expect(body.meta.source).toBe('mock');
    expect(body.meta.warning).toBeTruthy();
  });
});
