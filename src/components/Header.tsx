import React, { useState } from 'react';
import type { CalculationRun, PlanningScenario } from '../../shared/types.js';
import { useApp } from '../state/store.jsx';
import { api, setSource } from '../api/client.js';
import { fmtDateTime, nf } from '../utils/format.js';

export interface ConnectionInfo {
  source: string;
  demo: boolean;
  available: boolean;
  message: string;
  warning: string | null;
  config: Record<string, string>;
}

interface Props {
  scenarios: PlanningScenario[];
  runs: CalculationRun[];
  connection: ConnectionInfo | null;
  /** Целевой тестовый портфель (12 000 заказов). Информационный показатель, не переключатель. */
  portfolio: { id: string; name: string; orderCount: number } | null;
  calculationStatus: string | null;
}

interface PgInfo {
  ok: boolean;
  message: string;
  serverVersion?: string;
  schema?: string | null;
  schemaCandidates?: string[];
  tables?: string[];
  dataTablesPresent?: string[];
  config: { host: string; port: number; database: string; user: string; schema: string; metaDatabase: string; passwordSet: boolean };
}

interface ChInfo {
  ok: boolean;
  message: string;
  version?: string;
  database?: string | null;
  databases?: string[];
  tables?: string[];
  config: { url: string; user: string; database: string; passwordSet: boolean };
}

const SOURCE_OPTIONS = [
  { value: 'mock', label: 'Демонстрационные данные (mock)' },
  { value: 'postgres', label: 'PostgreSQL — pgs_app_data_db' },
  { value: 'clickhouse', label: 'ClickHouse — Data_public_5066' },
  { value: 'auto', label: 'Автоматически (сначала БД)' },
];

export function Header({ scenarios, runs, connection, portfolio, calculationStatus }: Props) {
  const { filters, setFilters, theme, toggleTheme, demoMode, setDemoMode, source, setSource: setAppSource, lastUpdate, refresh } = useApp();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pgTest, setPgTest] = useState<{ loading: boolean; result: PgInfo | null; error: string | null }>({
    loading: false,
    result: null,
    error: null,
  });
  const [chTest, setChTest] = useState<{ loading: boolean; result: ChInfo | null; error: string | null }>({
    loading: false,
    result: null,
    error: null,
  });

  const runPgTest = async () => {
    setPgTest({ loading: true, result: null, error: null });
    try {
      const r = await api.postgresInfo();
      setPgTest({ loading: false, result: r.data, error: null });
    } catch (e) {
      setPgTest({ loading: false, result: null, error: (e as Error).message });
    }
  };

  const runChTest = async () => {
    setChTest({ loading: true, result: null, error: null });
    try {
      const r = await api.clickhouseInfo();
      setChTest({ loading: false, result: r.data, error: null });
    } catch (e) {
      setChTest({ loading: false, result: null, error: (e as Error).message });
    }
  };

  const scenario = scenarios.find((s) => s.id === filters.scenarioId) ?? scenarios[0];
  const scenarioRuns = runs.filter((r) => r.key && r.scenarioId === filters.scenarioId);
  const activeRun = filters.runKey ? scenarioRuns.find((r) => r.key?.runId === filters.runKey?.runId) : undefined;

  const onChangeSource = (v: string) => {
    setSource(v);
    setAppSource(v);
    refresh();
  };

  return (
    <header className="topbar">
      <div className="brand">
        <div className="logo">IP</div>
        <div className="brand-text">
          <div className="brand-title">КАМАЗ — сквозное планирование производства</div>
          <div className="brand-sub">In.Plan · позаказное планирование · версия {filters.scenarioId}</div>
        </div>
      </div>

      <div className="top-spacer" />

      <div className="top-controls">
        <select
          className="top-select"
          value={source}
          onChange={(e) => onChangeSource(e.target.value)}
          title="Источник данных"
        >
          {SOURCE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>

        <select
          className="top-select"
          value={String(filters.scenarioId ?? 5066)}
          onChange={(e) => setFilters({ scenarioId: Number(e.target.value), runKey: null })}
          title="Версия плана (сценарий In.Plan)"
        >
          {scenarios.map((s) => (
            <option key={s.id} value={s.id}>
              {s.code} — {s.name}
            </option>
          ))}
        </select>

        <select
          className="top-select"
          value={filters.runKey?.runId ?? ''}
          onChange={(e) =>
            setFilters({
              runKey: e.target.value
                ? { scenarioId: filters.scenarioId ?? 5066, datasetId: `DS-5066`, runId: e.target.value }
                : null,
            })
          }
          title="Запуск расчёта (datasetid + runid)"
        >
          <option value="">Все запуски</option>
          {scenarioRuns.map((r) => (
            <option key={r.key!.runId} value={r.key!.runId}>
              {r.key.runId} · {r.status === 'no_data' ? 'нет данных' : r.calendarCode ?? '—'}
            </option>
          ))}
        </select>

        <div className="top-meta hide-m" title="Целевой тестовый портфель — информационный показатель, не переключатель">
          <span className="chip accent">Целевой тестовый портфель — {nf(portfolio?.orderCount ?? 0)} заказов</span>
        </div>
        <div className="top-meta hide-m" title="Статус подключения">
          <span className={`status-dot ${connection?.available ? '' : 'warn'}`} />
          {connection?.demo ? 'Демонстрационные данные' : connection?.available ? 'БД подключена' : 'Нет подключения'}
        </div>
        <div className="top-meta hide-m" title="Статус расчёта по выбранному запуску">
          <span className={`status-dot ${calculationStatus === 'success' ? '' : calculationStatus === 'no_data' ? 'warn' : 'warn'}`} />
          {calculationStatus === 'success' ? 'Расчёт завершён' : calculationStatus === 'no_data' ? 'Расчёт не выполнялся' : 'Нет данных о расчёте'}
        </div>
        <div className="top-meta hide-m" title="Время последнего обновления">
          Обновлено {fmtDateTime(lastUpdate.toISOString())}
        </div>

        <button className="btn icon" onClick={refresh} title="Обновить данные" aria-label="Обновить данные">
          ⟳
        </button>
        <button
          className="btn icon"
          onClick={() => setSettingsOpen(true)}
          title="Настройки подключения"
          aria-label="Настройки подключения"
        >
          ⚙
        </button>
        <button
          className="btn icon"
          onClick={toggleTheme}
          title={theme === 'light' ? 'Тёмная тема' : 'Светлая тема'}
          aria-label="Переключить тему"
        >
          {theme === 'light' ? '◐' : '☀'}
        </button>
        <button
          className={`btn ${demoMode ? 'on' : ''}`}
          onClick={() => setDemoMode(!demoMode)}
          title="Режим демонстрации: показывать текст «Что показываем бизнесу» у каждой вкладки"
        >
          {demoMode ? 'Демонстрация вкл' : 'Демонстрация'}
        </button>
      </div>

      {settingsOpen && (
        <div className="overlay" onClick={() => setSettingsOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <button className="btn icon close" onClick={() => setSettingsOpen(false)} aria-label="Закрыть">
              ✕
            </button>
            <h2>Настройки подключения</h2>
            <p className="modal-sub">
              Подключение к In.Plan выполняется только на сервере. Браузер не получает учётных данных БД.
              Переключение источника не переписывает UI-компоненты: меняется только адаптер.
            </p>
            <dl className="kv">
              <dt>Текущий источник</dt>
              <dd>{connection?.source ?? source}</dd>
              <dt>Демонстрационные данные</dt>
              <dd>{connection?.demo ? 'да' : 'нет'}</dd>
              <dt>Доступность</dt>
              <dd>{connection?.available ? 'доступен' : 'недоступен'}</dd>
              <dt>Сообщение</dt>
              <dd>{connection?.message ?? '—'}</dd>
              <dt>Предупреждение</dt>
              <dd>{connection?.warning ?? '—'}</dd>
              <dt>DATA_SOURCE</dt>
              <dd>{connection?.config?.dataSource ?? '—'}</dd>
              <dt>PGSCHEMA</dt>
              <dd>{connection?.config?.pgSchema ?? '—'}</dd>
              <dt>CH_DATABASE</dt>
              <dd>{connection?.config?.chDatabase ?? '—'}</dd>
            </dl>
            <div className="divider" />

            <h3>PostgreSQL — pgs_app_data_db</h3>
            <dl className="kv">
              <dt>Сервер</dt>
              <dd>
                {connection?.config?.pgHost ?? '—'}:{connection?.config?.pgPort ?? '—'}
              </dd>
              <dt>База / схема</dt>
              <dd>
                {connection?.config?.pgDatabase ?? '—'} / {connection?.config?.pgSchema ?? '—'}
              </dd>
              <dt>Пользователь</dt>
              <dd>{connection?.config?.pgUser ?? '—'}</dd>
            </dl>
            <div style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'center' }}>
              <button className="btn sm" onClick={runPgTest} disabled={pgTest.loading}>
                {pgTest.loading ? 'Проверяем…' : 'Проверить PostgreSQL'}
              </button>
              {pgTest.error && <span className="small" style={{ color: 'var(--err)' }}>{pgTest.error}</span>}
            </div>
            {pgTest.result && (
              <div style={{ marginTop: 10 }}>
                <div className="small">
                  <span className={`status-dot ${pgTest.result.ok ? '' : 'warn'}`} /> {pgTest.result.message}
                </div>
                {pgTest.result.ok && (
                  <>
                    <dl className="kv" style={{ marginTop: 8 }}>
                      <dt>Версия сервера</dt>
                      <dd>{pgTest.result.serverVersion ?? '—'}</dd>
                      <dt>Схема</dt>
                      <dd>{pgTest.result.schema ?? '—'}</dd>
                      <dt>Таблиц в схеме</dt>
                      <dd>{pgTest.result.tables?.length ?? 0}</dd>
                      <dt>Кандидаты public_NNNN</dt>
                      <dd>{(pgTest.result.schemaCandidates ?? []).join(', ') || '—'}</dd>
                    </dl>
                    <div className="small muted">Таблицы In.Plan, найденные в схеме:</div>
                    <div className="pill-row" style={{ marginTop: 6 }}>
                      {(pgTest.result.dataTablesPresent ?? []).map((t) => (
                        <span key={t} className="badge ok">
                          {t}
                        </span>
                      ))}
                      {(pgTest.result.dataTablesPresent ?? []).length === 0 && (
                        <span className="badge warn">не найдены</span>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            <div className="divider" />

            <h3>ClickHouse — Data_public_5066</h3>
            <dl className="kv">
              <dt>URL</dt>
              <dd>{connection?.config?.chUrl ?? '—'}</dd>
              <dt>База</dt>
              <dd>{connection?.config?.chDatabase ?? '—'}</dd>
              <dt>Пользователь</dt>
              <dd>{connection?.config?.chUser ?? '—'}</dd>
            </dl>
            <div style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'center' }}>
              <button className="btn sm" onClick={runChTest} disabled={chTest.loading}>
                {chTest.loading ? 'Проверяем…' : 'Проверить ClickHouse'}
              </button>
              {chTest.error && <span className="small" style={{ color: 'var(--err)' }}>{chTest.error}</span>}
            </div>
            {chTest.result && (
              <div style={{ marginTop: 10 }}>
                <div className="small">
                  <span className={`status-dot ${chTest.result.ok ? '' : 'warn'}`} /> {chTest.result.message}
                </div>
                {chTest.result.ok && (
                  <dl className="kv" style={{ marginTop: 8 }}>
                    <dt>Версия</dt>
                    <dd>{chTest.result.version ?? '—'}</dd>
                    <dt>База</dt>
                    <dd>{chTest.result.database ?? '—'}</dd>
                    <dt>Таблиц в базе</dt>
                    <dd>{chTest.result.tables?.length ?? 0}</dd>
                    <dt>Базы</dt>
                    <dd>{(chTest.result.databases ?? []).join(', ') || '—'}</dd>
                  </dl>
                )}
              </div>
            )}

            <div className="divider" />
            <p className="small muted">
              Для подключения реальной версии 5066 задайте переменные окружения (см. <code>.env.example</code>) и
              перезапустите сервер: <code>PGHOST, PGUSER, PGPASSWORD, PGSCHEMA=public_5066, CH_URL, CH_USER, CH_PASSWORD</code>.
              Используются только запросы <code>SELECT</code>. Учётные данные в браузер не передаются.
              Подробности — в <code>docs/db-connection.md</code>.
            </p>
          </div>
        </div>
      )}
    </header>
  );
}
