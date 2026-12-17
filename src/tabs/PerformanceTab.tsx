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

export function PerformanceTab() {
  const { filters, demoMode, refreshToken } = useApp();
  const perf = useApi(() => api.performance(), [refreshToken]);
  const quality = useApi(() => api.dataQuality(filters), [filters, refreshToken]);

  const data = perf.data;
  const portfolio = data?.portfolios[0] ?? null;
  const runs = portfolio?.runs ?? [];

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {demoMode && (
        <div className="biz-note">
          <strong>Что показываем бизнесу:</strong> проверяем не только красивую визуализацию цепочки,
          но и работоспособность подхода на целевом объёме — 12 000 заказов.
        </div>
      )}

      <Banner tone="warn" title="Производительность In.Plan не подтверждена фактическими прогонами">
        Показаны только фактически подтверждённые результаты. Числа в демо-режиме — модельные оценки и
        чётко помечены. Фактический запуск версии 5066 с заполнением результирующих таблиц не подтверждён.
        Гипотетическая кривая не выдаётся за подтверждённый результат.
      </Banner>

      {perf.loading && <Loading label="Читаем метрики производительности…" />}
      {perf.error && <ErrorState message={perf.error} onRetry={perf.reload} />}

      {data && portfolio && (
        <>
          <Card>
            <div className="card-head">
              <h3>
                Версия {data.demo ? '5066' : '—'} · {portfolio.name}
              </h3>
              <span style={{ flex: 1 }} />
              <StatusBadge status={portfolio.status} />
            </div>
            <dl className="kv">
              <dt>Входных заказов</dt>
              <dd>{nf(portfolio.orderCount)}</dd>
              <dt>Статус</dt>
              <dd>{portfolio.status === 'no_data' ? 'Расчёт не выполнялся' : 'Есть запуски'}</dd>
              <dt>Число запусков</dt>
              <dd>{nf(runs.length)}</dd>
              <dt>Длительность (медиана)</dt>
              <dd>
                {(() => {
                  const d = runs.filter((r) => r.durationMs != null).map((r) => r.durationMs!);
                  if (!d.length) return '—';
                  d.sort((a, b) => a - b);
                  const mid = Math.floor(d.length / 2);
                  const med = d.length % 2 ? d[mid] : (d[mid - 1] + d[mid]) / 2;
                  return fmtMs(med);
                })()}
              </dd>
              <dt>Последний запуск</dt>
              <dd>{runs[0]?.startedAt ? fmtDateTime(runs[0].startedAt) : '—'}</dd>
              <dt>Демонстрационные данные</dt>
              <dd>{data.demo ? 'да' : 'нет'}</dd>
            </dl>
            <div className="pill-row" style={{ marginTop: 10 }}>
              {runs.map((r) => (
                <span key={r.runId} className={`badge ${r.demo ? 'warn' : 'ok'}`}>
                  {r.runId}
                  {r.demo ? ' · модель' : ''}
                </span>
              ))}
            </div>
          </Card>

          <Card title="Запуски расчёта" sub="Один вариант — несколько запусков (datasetid + runid), без смешивания">
            {runs.length ? (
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
            ) : (
              <EmptyState title="Запуски отсутствуют" text="Фактические запуски In.Plan не зафиксированы." />
            )}
          </Card>

          <div className="grid cols-3">
            <Card title="Длительность расчёта" sub="по запускам, с">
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
            </Card>
            <Card title="Производительность, заказов/сек" sub="по запускам">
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
            <Card title="Строк раскрытия BOM/сек" sub="по запускам">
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

          <Card title="Матрица проверки гипотез" sub="Статус «подтверждено» присваивается только при выполнении заранее определённых критериев">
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
