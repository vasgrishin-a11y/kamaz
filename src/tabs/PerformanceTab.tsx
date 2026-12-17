import React from 'react';
import { useApp, useApi } from '../state/store.jsx';
import { api } from '../api/client.js';
import { Card, Loading, ErrorState, Banner, Badge, EmptyState, SectionTitle, StatusBadge } from '../components/ui.jsx';
import { LineChart, Bars } from '../components/Charts.jsx';
import { nf, fmtMs, fmtSpeed, fmtDateTime } from '../utils/format.js';
import type { PerformanceMetric } from '../../shared/types.js';

const HYPNO_STATUS: Record<string, { tone: 'neutral' | 'info' | 'ok' | 'warn' | 'err'; label: string }> = {
  not_checked: { tone: 'neutral', label: 'Не проверено' },
  in_progress: { tone: 'info', label: 'Выполняется' },
  confirmed: { tone: 'ok', label: 'Подтверждено' },
  confirmed_with_limits: { tone: 'warn', label: 'Подтверждено с ограничениями' },
  not_confirmed: { tone: 'err', label: 'Не подтверждено' },
  error: { tone: 'err', label: 'Ошибка выполнения' },
};

function median(values: number[]): number | null {
  if (!values.length) return null;
  const a = values.slice().sort((x, y) => x - y);
  const mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}

export function PerformanceTab() {
  const { filters, demoMode, refreshToken } = useApp();
  const perf = useApi(() => api.performance(), [refreshToken]);
  const quality = useApi(() => api.dataQuality(filters), [filters, refreshToken]);

  const data = perf.data;

  const allRuns = (data?.portfolios ?? []).flatMap((p) => p.runs);
  const measured = allRuns.filter((r) => r.durationMs != null && !r.demo);
  const modelRuns = allRuns.filter((r) => r.demo);

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {demoMode && (
        <div className="biz-note">
          <strong>Что показываем бизнесу:</strong> проверяем не только красивую визуализацию цепочки,
          но и работоспособность подхода на объёмах, сопоставимых с реальными задачами КАМАЗ.
        </div>
      )}

      <Banner tone="warn" title="Производительность In.Plan не подтверждена фактическими прогонами">
        Показаны только фактически подтверждённые результаты. Числа для портфелей 120 и 1 200 в демо-режиме —
        модельные оценки и четко помечены. Для портфеля 12 000 измерения отсутствуют. Гипотетическая кривая
        не строится как подтверждённый результат.
      </Banner>

      {perf.loading && <Loading label="Читаем метрики производительности…" />}
      {perf.error && <ErrorState message={perf.error} onRetry={perf.reload} />}

      {data && (
        <>
          <div className="grid cols-3">
            {data.portfolios.map((p) => {
              const runs = p.runs;
              const last = runs[runs.length - 1];
              const okRuns = runs.filter((r) => r.status === 'success');
              return (
                <Card key={p.id}>
                  <div className="card-head">
                    <h3>{p.name}</h3>
                    <span style={{ flex: 1 }} />
                    <StatusBadge status={p.status} />
                  </div>
                  <dl className="kv" style={{ marginBottom: 10 }}>
                    <dt>Входных заказов</dt>
                    <dd>{nf(p.orderCount)}</dd>
                    <dt>Статус запуска</dt>
                    <dd>{p.status === 'no_data' ? 'Расчёт не выполнялся' : 'Есть запуски'}</dd>
                    <dt>Продолжительность</dt>
                    <dd>{last?.durationMs != null ? fmtMs(last.durationMs) : '—'}</dd>
                    <dt>Плановых заказов</dt>
                    <dd>{last?.ordersOut != null ? nf(last.ordersOut) : '—'}</dd>
                    <dt>Строк потребности</dt>
                    <dd>{last?.requirementRows != null ? nf(last.requirementRows) : '—'}</dd>
                    <dt>Ошибок</dt>
                    <dd>{last?.errorCount != null ? nf(last.errorCount) : '—'}</dd>
                    <dt>Последний запуск</dt>
                    <dd>{last?.startedAt ? fmtDateTime(last.startedAt) : '—'}</dd>
                  </dl>
                  {last?.note && <div className="small muted">{last.note}</div>}
                  <div className="pill-row" style={{ marginTop: 8 }}>
                    {runs.map((r) => (
                      <span key={r.runId} className={`badge ${r.demo ? 'warn' : 'ok'}`}>
                        {r.runId}
                        {r.demo ? ' · модель' : ''}
                      </span>
                    ))}
                  </div>
                </Card>
              );
            })}
          </div>

          <Card
            title="Время расчёта от размера портфеля"
            sub="Ось X — размер портфеля, ось Y — фактическое время расчёта. Повторные измерения показаны разбросом."
          >
            {measured.length || modelRuns.length ? (
              <LineChart
                series={[
                  {
                    name: 'Фактические прогоны In.Plan',
                    color: 'var(--ok)',
                    points: measured.map((r) => ({ x: r.ordersIn, y: (r.durationMs ?? 0) / 1000 })),
                  },
                  {
                    name: 'Модельная оценка (демо)',
                    color: 'var(--accent)',
                    dashed: true,
                    points: modelRuns.map((r) => ({ x: r.ordersIn, y: (r.durationMs ?? 0) / 1000 })),
                  },
                ]}
                yLabel="время, с"
                formatY={(v) => nf(v, 1)}
              />
            ) : (
              <EmptyState title="Измерения отсутствуют" text="Фактические прогоны In.Plan не зафиксированы. Структура сравнения готова: как только появятся реальные измерения, они будут показаны здесь." />
            )}
            <div className="small muted" style={{ marginTop: 8 }}>
              Медиана по портфелям с повторными измерениями:{' '}
              {(() => {
                const meds = data.portfolios
                  .map((p) => median(p.runs.filter((r) => r.durationMs != null).map((r) => r.durationMs!)))
                  .filter((v): v is number => v != null);
                return meds.length ? meds.map((m) => fmtMs(m)).join(' · ') : '—';
              })()}
            </div>
          </Card>

          <div className="grid cols-2">
            <Card title="Производительность, заказов/сек" sub="Только измеренные прогоны">
              {modelRuns.some((r) => r.ordersPerSecond != null) ? (
                <Bars
                  data={modelRuns
                    .filter((r) => r.ordersPerSecond != null)
                    .map((r) => ({ label: nf(r.ordersIn), value: r.ordersPerSecond ?? 0 }))}
                  height={180}
                />
              ) : (
                <EmptyState title="Нет измерений" text="Фактическая производительность не зафиксирована." />
              )}
            </Card>
            <Card title="Производительность, строк раскрытия BOM/сек" sub="Только измеренные прогоны">
              {modelRuns.some((r) => r.rowsPerSecond != null) ? (
                <Bars
                  data={modelRuns
                    .filter((r) => r.rowsPerSecond != null)
                    .map((r) => ({ label: nf(r.ordersIn), value: r.rowsPerSecond ?? 0 }))}
                  height={180}
                  color="var(--magenta)"
                />
              ) : (
                <EmptyState title="Нет измерений" text="Фактическая производительность не зафиксирована." />
              )}
            </Card>
          </div>

          <Card title="Матрица проверки гипотез" sub="Статус «подтверждено» присваивается только при выполнении заранее определённых критериев">
            <div className="hypo">
              {data.hypothesis.map((h) => {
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
                        {quality.data.validations.map((v) => (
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
                        {quality.data.lineage.map((l, i) => (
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
