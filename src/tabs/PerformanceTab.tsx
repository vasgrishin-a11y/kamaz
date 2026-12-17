import React from 'react';
import { useApp, useApi } from '../state/store.jsx';
import { api } from '../api/client.js';
import { Card, Loading, ErrorState, Banner, Badge, EmptyState, SectionTitle, StatusBadge } from '../components/ui.jsx';
import { Bars } from '../components/Charts.jsx';
import { nf, fmtMs, fmtSpeed, fmtDateTime } from '../utils/format.js';

const HYPNO_STATUS: Record<string, { tone: 'neutral' | 'info' | 'ok' | 'warn' | 'err'; label: string }> = {
  not_checked: { tone: 'neutral', label: 'Не проверено' },
  in_progress: { tone: 'info', label: 'Выполняется' },
  confirmed: { tone: 'ok', label: 'Подтверждено' },
  confirmed_with_limits: { tone: 'warn', label: 'Подтверждено с ограничениями' },
  not_confirmed: { tone: 'err', label: 'Не подтверждено' },
  error: { tone: 'err', label: 'Ошибка выполнения' },
};

const STAGE_TONE: Record<string, string> = {
  success: 'var(--accent)',
  error: 'var(--err)',
  no_data: 'var(--line)',
};

export function PerformanceTab() {
  const { filters, demoMode, refreshToken } = useApp();
  const perf = useApi(() => api.performance(), [refreshToken]);
  const quality = useApi(() => api.dataQuality(filters), [filters, refreshToken]);

  const data = perf.data;
  const portfolio = data?.portfolios[0] ?? null;
  const runs = portfolio?.runs ?? [];
  const passport = data?.passport ?? null;
  const stages = data?.stages ?? [];
  const completeness = data?.completeness ?? null;

  const durations = runs.filter((r) => r.durationMs != null).map((r) => r.durationMs!);
  const median = (() => {
    if (!durations.length) return null;
    const d = durations.slice().sort((a, b) => a - b);
    const mid = Math.floor(d.length / 2);
    return d.length % 2 ? d[mid] : (d[mid - 1] + d[mid]) / 2;
  })();
  const totalStages = stages.reduce((a, s) => a + (s.durationMs ?? 0), 0) || 1;

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {demoMode && (
        <div className="biz-note">
          <strong>Что показываем бизнесу:</strong> проверяем не только красивую визуализацию цепочки,
          но и работоспособность подхода на целевом объёме — 12 000 заказов.
        </div>
      )}

      <Banner tone="warn" title="Производительность In.Plan не подтверждена фактическими запусками">
        Показаны только фактически подтверждённые результаты. Числа в демо-режиме — модельные оценки и
        чётко помечены. Фактический запуск версии 5066 с заполнением результирующих таблиц не подтверждён.
        Гипотетическая кривая не выдаётся за подтверждённый результат.
      </Banner>

      {perf.loading && <Loading label="Читаем метрики производительности…" />}
      {perf.error && <ErrorState message={perf.error} onRetry={perf.reload} />}

      {data && (
        <>
          {/* Блок A. Паспорт расчёта */}
          <Card title="Паспорт расчёта" sub="Версия, профиль процесса, запуск и период — без смешивания сущностей">
            {passport ? (
              <>
                <div className="card-head">
                  <h3>
                    Версия {passport.scenarioCode} · {portfolio?.name ?? passport.portfolioId}
                  </h3>
                  <span style={{ flex: 1 }} />
                  <StatusBadge status={passport.status} />
                </div>
                <dl className="kv">
                  <dt>Версия планирования</dt>
                  <dd>{passport.scenarioCode} (scenario_id {passport.scenarioId})</dd>
                  <dt>Профиль процесса</dt>
                  <dd>
                    {passport.processProfile} · id {passport.processProfileId}
                  </dd>
                  <dt>Запуск расчёта</dt>
                  <dd>
                    <span className="code">{passport.datasetId}</span> / <span className="code">{passport.runId}</span>
                  </dd>
                  <dt>Дата запуска</dt>
                  <dd>{passport.startedAt ? fmtDateTime(passport.startedAt) : '—'}</dd>
                  <dt>Дата завершения</dt>
                  <dd>{passport.finishedAt ? fmtDateTime(passport.finishedAt) : '—'}</dd>
                  <dt>Период планирования</dt>
                  <dd>
                    {passport.planningPeriod.from} — {passport.planningPeriod.to}
                  </dd>
                  <dt>Календарь</dt>
                  <dd>
                    {passport.calendarCode ?? '—'}
                    <span className="sub"> (фактический календарь In.Plan не подтверждён)</span>
                  </dd>
                  <dt>Целевой объём</dt>
                  <dd>{nf(passport.targetVolume)} заказов</dd>
                  <dt>Фактически обработано</dt>
                  <dd>{nf(passport.processedVolume)} плановых заказов</dd>
                  <dt>Демонстрационные данные</dt>
                  <dd>{data.demo ? 'да' : 'нет'}</dd>
                </dl>
              </>
            ) : (
              <EmptyState title="Паспорт расчёта отсутствует" text="Фактические параметры запуска In.Plan не получены." />
            )}
          </Card>

          {/* Блок G. История запусков */}
          <Card
            title="История запусков"
            sub="Один целевой портфель может рассчитываться повторно; показываются только зафиксированные запуски"
          >
            {runs.length ? (
              <>
                <div className="tbl-wrap">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Запуск</th>
                        <th>Календарь</th>
                        <th>Статус</th>
                        <th className="num">Длительность</th>
                        <th className="num">Заказов/с</th>
                        <th className="num">Строк/с</th>
                        <th className="num">Ошибок</th>
                        <th>Примечание</th>
                      </tr>
                    </thead>
                    <tbody>
                      {runs.map((r) => (
                        <tr key={r.runId}>
                          <td className="code">{r.runId}</td>
                          <td>{r.calendarCode ?? '—'}</td>
                          <td>
                            <StatusBadge status={r.status} />
                          </td>
                          <td className="num">{r.durationMs != null ? fmtMs(r.durationMs) : '—'}</td>
                          <td className="num">{fmtSpeed(r.ordersPerSecond)}</td>
                          <td className="num">{fmtSpeed(r.rowsPerSecond)}</td>
                          <td className="num">{nf(r.errorCount)}</td>
                          <td className="sub">{r.note ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="pill-row" style={{ marginTop: 10 }}>
                  {runs.map((r) => (
                    <span key={r.runId} className={`badge ${r.demo ? 'warn' : 'ok'}`}>
                      {r.runId}
                      {r.demo ? ' · модельная оценка' : ''}
                    </span>
                  ))}
                </div>
                <div className="notice" style={{ marginTop: 10 }}>
                  Повторный запуск одного портфеля — не новый тестовый объём. Фиктивные запуски не создаются:
                  строки с пометкой «модельная оценка» не являются фактическим результатом In.Plan.
                </div>
              </>
            ) : (
              <EmptyState title="Запуски отсутствуют" text="Фактические запуски In.Plan не зафиксированы." />
            )}
          </Card>

          {/* Блок B. Производительность */}
          <div className="grid cols-3">
            <Card title="Общее время выполнения" sub="по запускам, с">
              {runs.some((r) => r.durationMs != null) ? (
                <Bars
                  data={runs
                    .filter((r) => r.durationMs != null)
                    .map((r) => ({ label: r.runId.replace('RUN-5066-', ''), value: (r.durationMs ?? 0) / 1000 }))}
                  height={180}
                />
              ) : (
                <EmptyState title="Нет измерений" text="Фактические измерения отсутствуют." />
              )}
              {median != null && (
                <div className="k-sub" style={{ marginTop: 8 }}>
                  Медиана: {fmtMs(median)}
                </div>
              )}
            </Card>
            <Card title="Скорость обработки заказов" sub="заказов/сек по запускам">
              {runs.some((r) => r.ordersPerSecond != null) ? (
                <Bars
                  data={runs
                    .filter((r) => r.ordersPerSecond != null)
                    .map((r) => ({ label: r.runId.replace('RUN-5066-', ''), value: r.ordersPerSecond ?? 0 }))}
                  height={180}
                  color="var(--magenta)"
                />
              ) : (
                <EmptyState title="Нет измерений" text="Фактические измерения отсутствуют." />
              )}
            </Card>
            <Card title="Скорость формирования строк" sub="строк результата/сек по запускам">
              {runs.some((r) => r.rowsPerSecond != null) ? (
                <Bars
                  data={runs
                    .filter((r) => r.rowsPerSecond != null)
                    .map((r) => ({ label: r.runId.replace('RUN-5066-', ''), value: r.rowsPerSecond ?? 0 }))}
                  height={180}
                  color="var(--ok)"
                />
              ) : (
                <EmptyState title="Нет измерений" text="Фактические измерения отсутствуют." />
              )}
            </Card>
          </div>

          {/* Блок C. Временная диаграмма выполнения алгоритма */}
          <Card
            title="Временная диаграмма выполнения алгоритма"
            sub="Этапы pipeline: параллельные этапы не суммируются как последовательные"
          >
            {stages.length ? (
              <>
                <div style={{ display: 'grid', gap: 6 }}>
                  {stages.map((s) => (
                    <div key={s.key} style={{ display: 'grid', gridTemplateColumns: '220px 1fr 90px', gap: 10, alignItems: 'center' }}>
                      <div className="sub">{s.label}</div>
                      <div
                        style={{
                          height: 16,
                          borderRadius: 4,
                          background: 'var(--surface-2)',
                          border: '1px solid var(--line)',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          style={{
                            height: '100%',
                            width: `${Math.max(1, ((s.durationMs ?? 0) / totalStages) * 100)}%`,
                            background: STAGE_TONE[s.status] ?? 'var(--accent)',
                          }}
                        />
                      </div>
                      <div className="num" style={{ textAlign: 'right' }}>
                        {s.durationMs != null ? fmtMs(s.durationMs) : '—'}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="notice" style={{ marginTop: 10 }}>
                  Доля этапа показана от суммарной длительности последовательных участков. Фактические отметки
                  этапов In.Plan не получены — это модельная разбивка (демо).
                </div>
              </>
            ) : (
              <EmptyState title="Нет данных" text="Сведения об этапах выполнения алгоритма отсутствуют." />
            )}
          </Card>

          {/* Блок D. Полнота расчёта */}
          <Card title="Полнота расчёта" sub="Наличие одной результирующей строки не доказывает полноту расчёта заказа">
            {completeness ? (
              <>
                <div className="grid kpi" style={{ marginBottom: 12 }}>
                  <div className="kpi" style={{ '--kc': 'var(--accent)' } as React.CSSProperties}>
                    <div className="k-label">Передано на расчёт</div>
                    <div className="k-value">{nf(completeness.ordersIn)}</div>
                    <div className="k-sub">заказов</div>
                  </div>
                  <div className="kpi" style={{ '--kc': 'var(--ok)' } as React.CSSProperties}>
                    <div className="k-label">Присутствует в результате</div>
                    <div className="k-value">{nf(completeness.ordersInResult)}</div>
                    <div className="k-sub">
                      {nf((completeness.ordersInResult / Math.max(1, completeness.ordersIn)) * 100, 1) + '%'} от переданных
                    </div>
                  </div>
                  <div className="kpi" style={{ '--kc': 'var(--blue)' } as React.CSSProperties}>
                    <div className="k-label">С полным набором потребностей</div>
                    <div className="k-value">{nf(completeness.ordersWithFullNeeds)}</div>
                    <div className="k-sub">
                      {nf((completeness.ordersWithFullNeeds / Math.max(1, completeness.ordersIn)) * 100, 1) + '%'} от переданных
                    </div>
                  </div>
                  <div className="kpi" style={{ '--kc': 'var(--warn)' } as React.CSSProperties}>
                    <div className="k-label">Неполный результат / отсутствуют</div>
                    <div className="k-value">
                      {nf(completeness.ordersPartial)} / {nf(completeness.ordersMissing)}
                    </div>
                    <div className="k-sub">требует проверки по данным In.Plan</div>
                  </div>
                </div>
                <dl className="def-list">
                  <div className="def-row">
                    <dt>Строк результата</dt>
                    <dd>{nf(completeness.rowsTotal)}</dd>
                  </div>
                  <div className="def-row">
                    <dt>Строк с позаказной привязкой</dt>
                    <dd>
                      {nf(completeness.rowsWithTrace)} ({nf((completeness.rowsWithTrace / Math.max(1, completeness.rowsTotal)) * 100, 2) + '%'})
                    </dd>
                  </div>
                  {completeness.note && (
                    <div className="def-row">
                      <dt>Примечание</dt>
                      <dd>{completeness.note}</dd>
                    </div>
                  )}
                </dl>
              </>
            ) : (
              <EmptyState title="Нет данных о полноте" text="Фактическое заполнение результирующих таблиц не подтверждено." />
            )}
          </Card>

          {/* Блок F. Подтверждение гипотез */}
          <Card
            title="Подтверждение гипотез КАМАЗ"
            sub="Статус «подтверждено» присваивается только при выполнении заранее определённых критериев"
          >
            <div className="hypo">
              {(data.hypothesis ?? []).map((h) => {
                const s = HYPNO_STATUS[h.status] ?? HYPNO_STATUS.not_checked;
                return (
                  <div className="hypo-card" key={h.key}>
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                      <h4 style={{ flex: 1 }}>{h.title}</h4>
                      <Badge tone={s.tone}>{s.label}</Badge>
                    </div>
                    <div className="crit">
                      <strong>Критерий:</strong> {h.criteria}
                    </div>
                    {h.evidence && <div className="ev">Состояние: {h.evidence}</div>}
                  </div>
                );
              })}
            </div>
          </Card>

          {/* Блок E. Качество данных */}
          <Card title="Качество данных и происхождение" sub="Каждый показатель имеет документированный источник">
            {quality.loading && <Loading />}
            {quality.error && <ErrorState message={quality.error} onRetry={quality.reload} />}
            {quality.data && (
              <div style={{ display: 'grid', gap: 16 }}>
                <div>
                  <SectionTitle>Нарушения и проверки</SectionTitle>
                  <div className="tbl-wrap">
                    <table className="tbl">
                      <thead>
                        <tr>
                          <th>Код</th>
                          <th>Уровень</th>
                          <th>Описание</th>
                          <th className="num">Кол-во</th>
                          <th>Источник</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(quality.data.validations ?? []).map((v) => (
                          <tr key={v.code}>
                            <td className="code">{v.code}</td>
                            <td>
                              <Badge tone={v.severity === 'error' ? 'err' : v.severity === 'warning' ? 'warn' : 'info'}>
                                {v.severity === 'error' ? 'ошибка' : v.severity === 'warning' ? 'предупреждение' : 'инфо'}
                              </Badge>
                            </td>
                            <td>{v.message}</td>
                            <td className="num">{nf(v.count)}</td>
                            <td className="sub">{v.source}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
                <div>
                  <SectionTitle>Происхождение полей (data lineage)</SectionTitle>
                  <div className="tbl-wrap">
                    <table className="tbl">
                      <thead>
                        <tr>
                          <th>Поле</th>
                          <th>Смысл</th>
                          <th>Источник</th>
                          <th>Таблица</th>
                          <th>Колонка</th>
                          <th>Примечание</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(quality.data.lineage ?? []).map((l, i) => (
                          <tr key={i}>
                            <td className="code">{l.field}</td>
                            <td>{l.label}</td>
                            <td>
                              <Badge tone={l.source === 'mock' ? 'warn' : 'ok'}>{l.source}</Badge>
                            </td>
                            <td>{l.table ?? '—'}</td>
                            <td>{l.column ?? '—'}</td>
                            <td className="sub">{l.note ?? ''}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
