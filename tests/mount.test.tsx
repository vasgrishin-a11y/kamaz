// @vitest-environment jsdom
/**
 * Интеграционный тест монтирования: проверяет, что приложение поднимается в DOM,
 * переключает вкладки и не падает на первом рендере. Данные подменены заглушками.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from '../src/App.js';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const stub: Record<string, unknown> = {
  '/scenarios': [{ id: 5066, code: '5066', name: 'Версия 5066', status: 'active' }],
  '/portfolios': [{ id: 'p12000', name: '12 000 заказов', orderCount: 12000, variants: ['54901', '6565'] }],
  '/calendars': [{ code: 'W8', name: '7/7', days: [], dayStartMinute: 420, confirmed: true }],
  '/locations': [{ code: 'KAMZ', name: 'Камский автомобильный завод', type: 'plant' }],
  '/connections/status': { source: 'mock', demo: true, available: true, message: 'ok', warning: null, config: {} },
  '/connections/defaults': {
    scenarioId: 5066,
    pg: { host: '172.29.0.10', port: 5432, database: 'pgs_app_data_db', schema: 'public_5066', user: 'vasily_admin', metaDatabase: 'pgs_app_metadata_db', processingDatabase: 'pgs_app_processing_db', ssl: 'off', passwordSet: false },
    ch: { url: 'http://172.29.0.10:8123', user: 'vasily_admin', database: 'Data_public_5066', readonly: true, passwordSet: false },
  },
  '/connections/connect': {
    ok: true, sessionId: 'test-session-id',
    pg: { ok: true, message: 'PostgreSQL доступен' }, ch: { ok: true, message: 'ClickHouse доступен' },
    session: { id: 'test-session-id', scenarioId: 5066, pg: { host: '172.29.0.10' }, ch: { url: 'http://172.29.0.10:8123' } },
  },
  '/connections/disconnect': { ok: true, session: null },
  '/connections/versions': {
    ok: true, defaultScenarioId: 5066, defaultScenario: 'Версия 5066',
    scenarios: [{ id: 5066, name: 'Версия 5066' }], schema: 'public_5066', schemaExists: true,
    schemas: ['public_5066'], message: 'ok',
  },
  '/connections/diagnostics': { generatedAt: '2026-12-17T00:00:00.000Z', postgres: {}, clickhouse: {} },
  '/health': { status: 'ok', adapter: 'mock', demo: true },
  '/overview': {
    kpi: {
      ordersInPortfolio: 120, ordersConfirmed: 100, planOrders: 140, requirementRows: 20000, maxBomDepth: 5, issues: 3,
      definitions: { ordersInPortfolio: 'def' },
    },
    flow: [
      { key: 'orders', label: 'Заказы', objectCount: 120, rowCount: 120, volume: 120, uom: 'шт', color: '#4769FF' },
      { key: 'vehicles', label: 'Автомобили', objectCount: 140, rowCount: 140, volume: 140, uom: 'шт', color: '#1451FF' },
    ],
    links: [], weekly: [], divisions: [], orders: [], source: 'mock', demo: true,
  },
  '/orders': { orders: [], total: 0, page: 1, pageSize: 25 },
  '/network': { nodes: [], edges: [], warnings: [], mode: 'org', source: 'mock', demo: true },
  '/performance': { portfolios: [], hypothesis: [], source: 'mock', demo: true },
  '/data-quality': { validations: [], lineage: [], source: 'mock', demo: true },
};

const realFetch = globalThis.fetch;

beforeAll(() => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    const key = Object.keys(stub).find((k) => url.includes(k));
    const data = key ? stub[key] : {};
    return new Response(JSON.stringify({ data, meta: { source: 'mock', demo: true, scenarioId: 5066, runKey: null, portfolioId: null, generatedAt: new Date().toISOString(), elapsedMs: 1, warning: null } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
});

afterAll(() => {
  globalThis.fetch = realFetch;
});

describe('монтирование и вкладки', () => {
  it('приложение поднимается и переключает вкладки без ошибок', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    root.render(<App />);
    await new Promise((r) => setTimeout(r, 120));

    expect(container.textContent).toContain('КАМАЗ');
    expect(container.textContent).toContain('Обзор планирования');

    const tab = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Производственная цепочка'));
    expect(tab).toBeTruthy();

    tab!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 120));

    expect(container.textContent).toContain('Режим представления');

    root.unmount();
    container.remove();
  }, 20_000);

  it('окно настроек: подключение не сохраняет пароль в браузере', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    root.render(<App />);
    await new Promise((r) => setTimeout(r, 120));

    const gear = Array.from(container.querySelectorAll('button')).find((b) => b.getAttribute('aria-label') === 'Настройки подключения');
    expect(gear).toBeTruthy();
    gear!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 120));

    expect(container.textContent).toContain('Подключение к базам In.Plan');
    expect(container.textContent).toContain('Проверить подключение');
    expect(container.textContent).toContain('Подключиться');

    const password = container.querySelector('#pg-password') as HTMLInputElement | null;
    expect(password).toBeTruthy();
    const secret = 'browse_secret_password_123';
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    valueSetter.call(password, secret);
    password!.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));

    const connectBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Подключиться');
    expect(connectBtn).toBeTruthy();
    connectBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 200));

    // пароль не должен нигде сохраниться в браузере
    const stored: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k) stored.push(String(localStorage.getItem(k)));
    }
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k) stored.push(String(sessionStorage.getItem(k)));
    }
    expect(stored.join(' ')).not.toContain(secret);
    expect(document.cookie).not.toContain(secret);

    root.unmount();
    container.remove();
  }, 20_000);
});
