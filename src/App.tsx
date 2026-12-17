import React from 'react';
import { AppProvider, useApp, useApi, type TabKey } from './state/store.jsx';
import { api } from './api/client.js';
import { Header, type ConnectionInfo } from './components/Header.jsx';
import { FilterBar } from './components/FilterBar.jsx';
import { OverviewTab } from './tabs/OverviewTab.jsx';
import { NetworkTab } from './tabs/NetworkTab.jsx';
import { OrdersTab } from './tabs/OrdersTab.jsx';
import { ScheduleTab } from './tabs/ScheduleTab.jsx';
import { PerformanceTab } from './tabs/PerformanceTab.jsx';

const TABS: { key: TabKey; label: string; hint: string }[] = [
  { key: 'overview', label: 'Обзор планирования', hint: 'масштаб и результат' },
  { key: 'network', label: 'Производственная цепочка', hint: 'предприятия и потоки' },
  { key: 'orders', label: 'Позаказная детализация', hint: 'Order-Based Planning' },
  { key: 'schedule', label: 'Календарное планирование', hint: 'время и календари' },
  { key: 'performance', label: 'Производительность', hint: '120 / 1 200 / 12 000' },
];

function Shell() {
  const { tab, setTab, filters, setWarning, demoMode } = useApp();

  const scenarios = useApi(() => api.scenarios(), []);
  const portfolios = useApi(() => api.portfolios(), []);
  const calendars = useApi(() => api.calendars(), []);
  const locations = useApi(() => api.locations(), []);
  const runs = useApi(() => api.runs(filters.scenarioId ?? 5066), [filters.scenarioId]);
  const connection = useApi(() => api.connections(), []);

  React.useEffect(() => {
    const w = connection.data?.warning ?? null;
    setWarning(w);
  }, [connection.data, setWarning]);

  const conn: ConnectionInfo | null = connection.data ?? null;

  return (
    <div className="app">
      <Header
        scenarios={scenarios.data ?? []}
        runs={runs.data ?? []}
        portfolios={portfolios.data ?? []}
        connection={conn}
      />
      <FilterBar locations={locations.data ?? []} portfolios={portfolios.data ?? []} />
      <nav className="tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            className={`tab ${tab === t.key ? 'active' : ''}`}
            onClick={() => setTab(t.key)}
          >
            {t.label}
            {demoMode && <span className="hint">{t.hint}</span>}
          </button>
        ))}
      </nav>

      <main className="content">
        {tab === 'overview' && <OverviewTab />}
        {tab === 'network' && <NetworkTab />}
        {tab === 'orders' && <OrdersTab />}
        {tab === 'schedule' && <ScheduleTab />}
        {tab === 'performance' && <PerformanceTab />}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}
