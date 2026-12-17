import React, { useState } from 'react';
import type { CalculationRun, PlanningScenario } from '../../shared/types.js';
import { useApp } from '../state/store.jsx';
import { setSource } from '../api/client.js';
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

const SOURCE_OPTIONS = [
  { value: 'mock', label: 'Демонстрационные данные (mock)' },
  { value: 'postgres', label: 'PostgreSQL — pgs_app_data_db' },
  { value: 'clickhouse', label: 'ClickHouse — Data_public_5066' },
  { value: 'auto', label: 'Автоматически (сначала БД)' },
];

export function Header({ scenarios, runs, connection, portfolio, calculationStatus }: Props) {
  const { filters, setFilters, theme, toggleTheme, demoMode, setDemoMode, source, setSource: setAppSource, lastUpdate, refresh } = useApp();
  const [settingsOpen, setSettingsOpen] = useState(false);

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
            <p className="small muted">
              Для подключения реальной версии 5066 задайте переменные окружения (см. <code>.env.example</code>) и
              перезапустите сервер: <code>PGHOST, PGUSER, PGPASSWORD, PGSCHEMA=public_5066, CH_URL, CH_USER, CH_PASSWORD</code>.
              Используются только запросы <code>SELECT</code>.
            </p>
          </div>
        </div>
      )}
    </header>
  );
}
