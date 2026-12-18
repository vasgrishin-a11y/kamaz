import React, { useEffect, useMemo, useState } from 'react';
import { api, setSessionId } from '../api/client.js';
import { useApp } from '../state/store.jsx';

export interface ConnectionDefaults {
  scenarioId: number;
  pg: {
    host: string;
    port: number;
    database: string;
    schema: string;
    user: string;
    metaDatabase: string;
    processingDatabase: string;
    ssl: 'auto' | 'off' | 'insecure' | 'strict';
    passwordSet: boolean;
  };
  ch: {
    url: string;
    user: string;
    database: string;
    readonly: boolean;
    passwordSet: boolean;
  };
}

interface PgForm {
  host: string;
  port: string;
  database: string;
  schema: string;
  user: string;
  password: string;
  ssl: 'auto' | 'off' | 'insecure' | 'strict';
  metaDatabase: string;
  processingDatabase: string;
}

interface ChForm {
  url: string;
  user: string;
  password: string;
  database: string;
  readonly: boolean;
}

interface Props {
  onClose: () => void;
  /** Единый механизм переключения источника (все пять вкладок). */
  onSourceChange: (source: string) => void;
}

type CheckState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | {
      kind: 'done';
      ok: boolean;
      pg: { ok: boolean | null; message: string };
      ch: { ok: boolean | null; message: string };
      sessionId: string | null;
      error: string | null;
    };

function pgFromDefaults(d: ConnectionDefaults): PgForm {
  return {
    host: d.pg.host,
    port: String(d.pg.port),
    database: d.pg.database,
    schema: d.pg.schema,
    user: d.pg.user,
    password: '',
    ssl: d.pg.ssl,
    metaDatabase: d.pg.metaDatabase,
    processingDatabase: d.pg.processingDatabase,
  };
}

function chFromDefaults(d: ConnectionDefaults): ChForm {
  return {
    url: d.ch.url,
    user: d.ch.user,
    password: '',
    database: d.ch.database,
    readonly: true,
  };
}

export function ConnectionDialog({ onClose, onSourceChange }: Props) {
  const { setFilters, filters, refresh } = useApp();
  const [defaults, setDefaults] = useState<ConnectionDefaults | null>(null);
  const [pg, setPg] = useState<PgForm | null>(null);
  const [ch, setCh] = useState<ChForm | null>(null);
  const [check, setCheck] = useState<CheckState>({ kind: 'idle' });
  const [versions, setVersions] = useState<{ scenarios: { id: number; name: string }[]; defaultScenarioId: number } | null>(null);
  const [versionsError, setVersionsError] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<Record<string, unknown> | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .connectionDefaults()
      .then((r) => {
        if (!alive) return;
        setDefaults(r.data);
        setPg(pgFromDefaults(r.data));
        setCh(chFromDefaults(r.data));
      })
      .catch((e: unknown) => {
        if (!alive) return;
        setCheck({ kind: 'done', ok: false, pg: { ok: null, message: '' }, ch: { ok: null, message: '' }, sessionId: null, error: (e as Error).message });
      });
    return () => {
      alive = false;
    };
  }, []);

  const payload = useMemo(() => {
    if (!pg || !ch) return null;
    return {
      scenarioId: filters.scenarioId ?? 5066,
      pg: {
        host: pg.host,
        port: Number(pg.port) || 5432,
        database: pg.database,
        schema: pg.schema,
        user: pg.user,
        password: pg.password,
        ssl: pg.ssl,
        metaDatabase: pg.metaDatabase,
        processingDatabase: pg.processingDatabase,
      },
      ch: {
        url: ch.url,
        user: ch.user,
        password: ch.password,
        database: ch.database,
        readonly: ch.readonly,
      },
    };
  }, [pg, ch, filters.scenarioId]);

  const loadVersions = async (sessionId: string) => {
    try {
      const r = await api.versions();
      setVersions(r.data);
      setVersionsError(null);
      const def = r.data.scenarios.find((s) => s.id === r.data.defaultScenarioId) ?? r.data.scenarios[0];
      if (def && def.id !== filters.scenarioId) setFilters({ scenarioId: def.id, runKey: null });
    } catch (e) {
      setVersionsError((e as Error).message);
    }
  };

  /** Проверка подключения — независимая для PG и CH. Сессия создаётся, но источник не переключаем. */
  const runCheck = async () => {
    if (!payload) return;
    setBusy(true);
    setCheck({ kind: 'loading' });
    try {
      const r = await api.connect(payload);
      setCheck({
        kind: 'done',
        ok: r.data.ok,
        pg: r.data.pg,
        ch: r.data.ch,
        sessionId: r.data.sessionId,
        error: null,
      });
      setSessionId(r.data.sessionId);
      await loadVersions(r.data.sessionId);
    } catch (e) {
      setCheck({
        kind: 'done',
        ok: false,
        pg: { ok: null, message: '' },
        ch: { ok: null, message: '' },
        sessionId: null,
        error: (e as Error).message,
      });
    } finally {
      setBusy(false);
    }
  };

  /** Подключиться: создаём сессию и переключаем источник на доступную БД. */
  const runConnect = async () => {
    if (!payload) return;
    setBusy(true);
    try {
      const r = await api.connect(payload);
      setSessionId(r.data.sessionId);
      setCheck({
        kind: 'done',
        ok: r.data.ok,
        pg: r.data.pg,
        ch: r.data.ch,
        sessionId: r.data.sessionId,
        error: null,
      });
      await loadVersions(r.data.sessionId);
      // переключение источника — единый механизм, используется всеми пятью вкладками;
      // если ни одна БД недоступна, остаёмся на демонстрационных данных
      const target = r.data.pg.ok ? 'postgres' : r.data.ch.ok ? 'clickhouse' : null;
      if (target) onSourceChange(target);
    } catch (e) {
      setCheck({
        kind: 'done',
        ok: false,
        pg: { ok: null, message: '' },
        ch: { ok: null, message: '' },
        sessionId: null,
        error: (e as Error).message,
      });
    } finally {
      setBusy(false);
    }
  };

  const runDisconnect = async () => {
    try {
      await api.disconnect();
    } catch {
      /* сессии может уже не быть */
    }
    setSessionId(null);
    setCheck({ kind: 'idle' });
    setVersions(null);
    setDiagnostics(null);
    onSourceChange('mock');
  };

  const runDiagnostics = async () => {
    if (!check || check.kind !== 'done' || !check.sessionId) return;
    setBusy(true);
    try {
      const r = await api.diagnostics();
      setDiagnostics(r.data as Record<string, unknown>);
    } catch (e) {
      setCheck({ kind: 'done', ok: false, pg: { ok: null, message: '' }, ch: { ok: null, message: '' }, sessionId: null, error: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const downloadDiagnostics = () => {
    if (!diagnostics) return;
    const blob = new Blob([JSON.stringify(diagnostics, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'db-diagnostics.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const pgOk = check?.kind === 'done' ? check.pg.ok : null;
  const chOk = check?.kind === 'done' ? check.ch.ok : null;
  const bothOk = pgOk === true && chOk === true;

  if (!defaults || !pg || !ch) {
    return (
      <div className="overlay" onClick={onClose}>
        <div className="modal" onClick={(e) => e.stopPropagation()}>
          <button className="btn icon close" onClick={onClose} aria-label="Закрыть">✕</button>
          <h2>Настройки подключения</h2>
          <p className="modal-sub">Загружаем параметры по умолчанию…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Настройки подключения к БД">
        <button className="btn icon close" onClick={onClose} aria-label="Закрыть">✕</button>
        <h2>Подключение к базам In.Plan</h2>
        <p className="modal-sub">
          Параметры вводятся только здесь и отправляются локальному серверу дашборда. Пароль не сохраняется
          в Git, localStorage, sessionStorage, URL и логах — он хранится в оперативной памяти сервера
          до отключения. Все запросы выполняются в режиме только чтения.
        </p>

        <div className="field-grid">
          <section>
            <h3>PostgreSQL</h3>
            <div className="field">
              <label htmlFor="pg-host">Сервер (хост)</label>
              <input id="pg-host" value={pg.host} onChange={(e) => setPg({ ...pg, host: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="pg-port">Порт</label>
              <input id="pg-port" value={pg.port} onChange={(e) => setPg({ ...pg, port: e.target.value })} inputMode="numeric" />
            </div>
            <div className="field">
              <label htmlFor="pg-database">База данных</label>
              <input id="pg-database" value={pg.database} onChange={(e) => setPg({ ...pg, database: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="pg-schema">Схема (только public_NNNN)</label>
              <input id="pg-schema" value={pg.schema} onChange={(e) => setPg({ ...pg, schema: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="pg-user">Пользователь</label>
              <input id="pg-user" value={pg.user} onChange={(e) => setPg({ ...pg, user: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="pg-password">Пароль</label>
              <input
                id="pg-password"
                type="password"
                autoComplete="off"
                value={pg.password}
                onChange={(e) => setPg({ ...pg, password: e.target.value })}
                placeholder={defaults.pg.passwordSet ? 'задан на сервере' : 'введите пароль'}
              />
              <span className="hint">Не отображается и не сохраняется в браузере.</span>
            </div>
            <div className="field">
              <label htmlFor="pg-ssl">SSL</label>
              <select id="pg-ssl" value={pg.ssl} onChange={(e) => setPg({ ...pg, ssl: e.target.value as PgForm['ssl'] })}>
                <option value="off">off — SSL не используется</option>
                <option value="auto">auto</option>
                <option value="insecure">insecure — без проверки сертификата</option>
                <option value="strict">strict — проверка сертификата</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="pg-meta">База метаданных</label>
              <input id="pg-meta" value={pg.metaDatabase} onChange={(e) => setPg({ ...pg, metaDatabase: e.target.value })} />
              <span className="hint">Список версий планирования (scenario)</span>
            </div>
            <div className="field">
              <label htmlFor="pg-processing">База процессов и истории запусков</label>
              <input id="pg-processing" value={pg.processingDatabase} onChange={(e) => setPg({ ...pg, processingDatabase: e.target.value })} />
            </div>
          </section>

          <section>
            <h3>ClickHouse</h3>
            <div className="field">
              <label htmlFor="ch-url">URL (HTTP-интерфейс)</label>
              <input id="ch-url" value={ch.url} onChange={(e) => setCh({ ...ch, url: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="ch-user">Пользователь</label>
              <input id="ch-user" value={ch.user} onChange={(e) => setCh({ ...ch, user: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="ch-password">Пароль</label>
              <input
                id="ch-password"
                type="password"
                autoComplete="off"
                value={ch.password}
                onChange={(e) => setCh({ ...ch, password: e.target.value })}
                placeholder={defaults.ch.passwordSet ? 'задан на сервере' : 'введите пароль'}
              />
            </div>
            <div className="field">
              <label htmlFor="ch-database">База данных</label>
              <input id="ch-database" value={ch.database} onChange={(e) => setCh({ ...ch, database: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="ch-readonly">Режим только чтения</label>
              <select id="ch-readonly" value={ch.readonly ? '1' : '0'} onChange={(e) => setCh({ ...ch, readonly: e.target.value === '1' })}>
                <option value="1">readonly — запрет изменяющих запросов</option>
                <option value="0">без readonly (не рекомендуется)</option>
              </select>
              <span className="hint">На backend также блокируются INSERT/UPDATE/DELETE и прочие изменяющие операции.</span>
            </div>

            <div className="field">
              <label htmlFor="scenario">Версия планирования по умолчанию</label>
              <input
                id="scenario"
                inputMode="numeric"
                value={String(filters.scenarioId ?? defaults.scenarioId)}
                onChange={(e) => setFilters({ scenarioId: Number(e.target.value) || defaults.scenarioId, runKey: null })}
              />
              <span className="hint">Используется при первом подключении; после загрузки список уточняется.</span>
            </div>

            <h3 style={{ marginTop: 14 }}>Перечень версий</h3>
            {versions && versions.scenarios.length > 0 ? (
              <div className="pill-row" style={{ marginTop: 6 }}>
                {versions.scenarios.slice(0, 30).map((s) => (
                  <button
                    key={s.id}
                    className={`badge ${s.id === filters.scenarioId ? 'info' : ''}`}
                    onClick={() => setFilters({ scenarioId: s.id, runKey: null })}
                    title={s.name}
                  >
                    {s.id} — {s.name}
                  </button>
                ))}
              </div>
            ) : (
              <div className="small muted" style={{ marginTop: 6 }}>
                {versionsError ?? 'Список появится после проверки подключения (база метаданных pgs_app_metadata_db).'}
              </div>
            )}
          </section>
        </div>

        <div className="divider" />

        <div className="conn-actions">
          <button className="btn" onClick={runCheck} disabled={busy}>
            {busy && check.kind === 'loading' ? 'Проверяем…' : 'Проверить подключение'}
          </button>
          <button className="btn primary" onClick={runConnect} disabled={busy}>
            Подключиться
          </button>
          <button className="btn ghost" onClick={runDisconnect} disabled={busy}>
            Отключиться
          </button>
          <button className="btn ghost" onClick={runDiagnostics} disabled={busy || !check || check.kind !== 'done' || !check.sessionId}>
            Диагностика
          </button>
          <button className="btn ghost" onClick={downloadDiagnostics} disabled={!diagnostics}>
            Скачать отчёт (JSON)
          </button>
        </div>

        {check && check.kind === 'done' && (
          <div className="conn-result" style={{ marginTop: 12 }}>
            {check.error && <div className="badge err">Ошибка: {check.error}</div>}
            <div className="small">
              <span className={`status-dot ${pgOk === true ? '' : pgOk === false ? 'warn' : 'warn'}`} /> PostgreSQL:{' '}
              {check.pg.message || 'не проверялось'}
            </div>
            <div className="small">
              <span className={`status-dot ${chOk === true ? '' : chOk === false ? 'warn' : 'warn'}`} /> ClickHouse:{' '}
              {check.ch.message || 'не проверялось'}
            </div>
            <div className="small muted">
              Сессия: {check.sessionId ? 'активна (идентификатор хранится в памяти страницы)' : 'не создана'}. Источник
              переключается на доступную БД; при недоступности используются демонстрационные данные.
            </div>
          </div>
        )}

        {diagnostics && (
          <div className="conn-result" style={{ marginTop: 12 }}>
            <div className="small">
              <span className="badge info">{String((diagnostics as { generatedAt?: string }).generatedAt ?? '')}</span>{' '}
              PG: {String(((diagnostics.postgres as { message?: string }) ?? {}).message ?? '')}
            </div>
            <div className="small">
              CH: {String(((diagnostics.clickhouse as { message?: string }) ?? {}).message ?? '')}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
