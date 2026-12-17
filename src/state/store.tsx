import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Filters } from '../../shared/types.js';

export type TabKey = 'overview' | 'network' | 'orders' | 'schedule' | 'performance';

export interface Selection {
  orderId: string | null;
  lineId: string | null;
  materialCode: string | null;
}

export interface AppState {
  tab: TabKey;
  setTab: (t: TabKey) => void;
  filters: Filters;
  setFilters: (patch: Partial<Filters>) => void;
  resetFilters: () => void;
  selection: Selection;
  selectOrder: (orderId: string | null, lineId?: string | null) => void;
  selectMaterial: (materialCode: string | null) => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  demoMode: boolean;
  setDemoMode: (v: boolean) => void;
  source: string;
  setSource: (s: string) => void;
  warning: string | null;
  setWarning: (w: string | null) => void;
  lastUpdate: Date;
  refresh: () => void;
  refreshToken: number;
}

const DEFAULT_FILTERS: Filters = {
  scenarioId: 5066,
  runKey: null,
  portfolioId: 'p12000',
  orderId: null,
  orderLineId: null,
  productCode: null,
  materialCode: null,
  plantCode: null,
  warehouseCode: null,
  configuration: null,
  plannedOrderId: null,
  senderCode: null,
  receiverCode: null,
  level: null,
  dateFrom: null,
  dateTo: null,
  status: null,
  qualityStatus: null,
  calendar: 'W8',
  search: '',
};

const Ctx = createContext<AppState | null>(null);

function getTheme(): 'light' | 'dark' {
  try {
    return (localStorage.getItem('inplan_theme') || 'light') as 'light' | 'dark';
  } catch {
    return 'light';
  }
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [tab, setTabState] = useState<TabKey>('overview');
  const [filters, setFiltersState] = useState<Filters>(DEFAULT_FILTERS);
  const [selection, setSelection] = useState<Selection>({ orderId: null, lineId: null, materialCode: null });
  const [theme, setTheme] = useState<'light' | 'dark'>(getTheme);
  const [demoMode, setDemoMode] = useState(true);
  const [source, setSource] = useState('mock');
  const [warning, setWarning] = useState<string | null>(null);
  const [lastUpdate, setLastUpdate] = useState<Date>(new Date());
  const [refreshToken, setRefreshToken] = useState(0);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('inplan_theme', theme);
    } catch {
      /* приватный режим */
    }
  }, [theme]);

  const setTab = useCallback((t: TabKey) => setTabState(t), []);
  const setFilters = useCallback((patch: Partial<Filters>) => {
    setFiltersState((f) => ({ ...f, ...patch }));
    setRefreshToken((n) => n + 1);
  }, []);
  const resetFilters = useCallback(() => {
    setFiltersState((f) => ({ ...DEFAULT_FILTERS, portfolioId: f.portfolioId, scenarioId: f.scenarioId, calendar: f.calendar }));
    setSelection({ orderId: null, lineId: null, materialCode: null });
    setRefreshToken((n) => n + 1);
  }, []);
  const selectOrder = useCallback((orderId: string | null, lineId: string | null = null) => {
    setSelection({ orderId, lineId, materialCode: null });
    setRefreshToken((n) => n + 1);
  }, []);
  const selectMaterial = useCallback((materialCode: string | null) => {
    setSelection((s) => ({ ...s, materialCode }));
  }, []);
  const toggleTheme = useCallback(() => setTheme((t) => (t === 'light' ? 'dark' : 'light')), []);
  const refresh = useCallback(() => {
    setLastUpdate(new Date());
    setRefreshToken((n) => n + 1);
  }, []);

  const value = useMemo<AppState>(
    () => ({
      tab, setTab, filters, setFilters, resetFilters, selection, selectOrder, selectMaterial,
      theme, toggleTheme, demoMode, setDemoMode, source, setSource, warning, setWarning,
      lastUpdate, refresh, refreshToken,
    }),
    [tab, setTab, filters, setFilters, resetFilters, selection, selectOrder, selectMaterial, theme, toggleTheme, demoMode, source, warning, lastUpdate, refresh, refreshToken],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp вне AppProvider');
  return v;
}

// ── Асинхронное чтение с отменой устаревших запросов ───────────────────────

export interface AsyncState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
  token: number;
}

/** Чтение API-конверта: возвращает полезную нагрузку и метаданные (источник, предупреждения). */
export function useApi<T>(fn: () => Promise<{ data: T; meta: import('../api/client.js').ApiMeta }>, deps: readonly unknown[]): AsyncState<T> & { meta: import('../api/client.js').ApiMeta | null } {
  const raw = useAsync(fn, deps);
  return {
    data: raw.data?.data ?? null,
    loading: raw.loading,
    error: raw.error,
    reload: raw.reload,
    token: raw.token,
    meta: raw.data?.meta ?? null,
  };
}

export function useAsync<T>(fn: () => Promise<T>, deps: readonly unknown[]): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setError(null);
    fnRef
      .current()
      .then((d) => {
        if (!ctrl.signal.aborted) {
          setData(d);
          setLoading(false);
        }
      })
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) {
          setError(e instanceof Error ? e.message : String(e));
          setLoading(false);
        }
      });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, token]);

  const reload = useCallback(() => setToken((t) => t + 1), []);
  return { data, loading, error, reload, token };
}
