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
  '/portfolios': [
    { id: 'p120', name: '120 заказов', orderCount: 120, variants: ['54901'] },
    { id: 'p1200', name: '1 200 заказов', orderCount: 1200, variants: ['54901'] },
  ],
  '/calendars': [{ code: 'W8', name: '7/7', days: [], dayStartMinute: 420, confirmed: true }],
  '/locations': [{ code: 'KAMZ', name: 'Камский автомобильный завод', type: 'plant' }],
  '/connections/status': { source: 'mock', demo: true, available: true, message: 'ok', warning: null, config: {} },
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
});
