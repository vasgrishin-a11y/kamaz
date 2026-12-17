import React, { useState } from 'react';
import { useApp, useApi } from '../state/store.jsx';
import { api } from '../api/client.js';
import { Card, Kpi, Badge, Loading, EmptyState, ErrorState, Banner, SectionTitle } from '../components/ui.jsx';
import { Bars, Donut } from '../components/Charts.jsx';
import { nf, fmtDate, plural } from '../utils/format.js';

export function OverviewTab() {
  const { filters, setFilters, selectOrder, setTab, demoMode, warning, refreshToken } = useApp();
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<{ field: string; dir: 'asc' | 'desc' }>({ field: 'releaseDate', dir: 'asc' });

  const overview = useApi(() => api.overview(filters), [filters, refreshToken]);
  const orders = useApi(
    () => api.orders({ ...filters, search: filters.search || '' }, page, 25, sort.field, sort.dir),
    [filters, page, sort, refreshToken],
  );

  const data = overview.data;

  const kpiDefs = data?.kpi.definitions ?? {};

  const onStageClick = (key: string) => {
    if (key === 'orders' || key === 'vehicles') setTab('orders');
    else setTab('network');
  };

  return (
    <div>
      {demoMode && (
        <div className="biz-note">
          <strong>Что показываем бизнесу:</strong> объём клиентских заказов превращается в многоуровневую
          программу потребности в узлах, компонентах и производственных перемещениях.
        </div>
      )}
      {data?.demo && (
        <Banner tone="warn" title="Демонстрационные данные">
          Показаны воспроизводимые демонстрационные данные, а не фактический результат расчёта In.Plan.
          {warning ? ` ${warning}` : ''}
        </Banner>
      )}

      {overview.loading && <Loading label="Считаем агрегаты по версии…" />}
      {overview.error && <ErrorState message={overview.error} onRetry={overview.reload} />}

      {data && (
        <>
          <div className="grid kpi" style={{ marginBottom: 14 }}>
            <Kpi
              label="Целевой тестовый портфель"
              value={data.kpi.targetOrders}
              tone="accent"
              info={kpiDefs.targetOrders}
              sub="12 000 заказов · информационный показатель"
            />
            <Kpi
              label="Фактически загружено заказов"
              value={data.kpi.loadedOrders}
              tone="blue"
              info={kpiDefs.loadedOrders}
              sub={`${nf((data.kpi.loadedOrders / Math.max(1, data.kpi.targetOrders)) * 100, 1)}% целевого объёма`}
            />
            <Kpi
              label="Заказанные автомобили"
              value={data.kpi.vehiclesOrdered}
              tone="green"
              info={kpiDefs.vehiclesOrdered}
              sub="сумма количеств по позициям сбыта"
            />
            <Kpi
              label="Сформировано плановых заказов"
              value={data.kpi.planOrders}
              tone="magenta"
              info={kpiDefs.planOrders}
              sub="индивидуальные автомобили"
            />
            <Kpi
              label="Строки материальной потребности"
              value={data.kpi.requirementRows}
              tone="orange"
              info={kpiDefs.requirementRows}
              sub="после раскрытия многоуровневого BOM"
            />
            <Kpi
              label="Позаказная прослеживаемость"
              value={nf(data.kpi.traceabilityPct, 2)}
              tone={data.kpi.traceabilityPct >= 99 ? 'green' : 'red'}
              info={kpiDefs.traceabilityPct}
              sub="% строк с привязкой к заказу"
            />
          </div>

          <Card
            title="Аналитические показатели версии"
            sub="Остальные метрики сведены в аналитический блок, чтобы не дублировать ключевые карточки"
            style={{ marginBottom: 14 }}
          >
            <dl className="def-list">
              <div className="def-row">
                <dt>Применённые спецификации</dt>
                <dd>
                  {nf(data.kpi.specCount)} — сквозные составы изделий, задействованные в расчёте.
                </dd>
              </div>
              <div className="def-row">
                <dt>Уникальные материалы</dt>
                <dd>{nf(data.kpi.uniqueMaterials)} — номенклатурные позиции в позаказной потребности.</dd>
              </div>
              <div className="def-row">
                <dt>Максимальная глубина BOM</dt>
                <dd>{nf(data.kpi.maxBomDepth)} — уровней от готового изделия до исходного материала.</dd>
              </div>
              <div className="def-row">
                <dt>Задействованные подразделения</dt>
                <dd>{nf(data.kpi.divisionsCount)} — получатели потребности по организационной сети.</dd>
              </div>
              <div className="def-row">
                <dt>Подтверждено расчётом</dt>
                <dd>
                  {nf(data.kpi.ordersConfirmed)} из {nf(data.kpi.ordersInPortfolio)} — заказы с полной
                  позаказной прослеживаемостью.
                </dd>
              </div>
              <div className="def-row">
                <dt>Проблемы и нарушения</dt>
                <dd>
                  {nf(data.kpi.issues)} — см. вкладку «Производительность», блок качества данных.
                </dd>
              </div>
            </dl>
          </Card>

          <Card
            title="Сквозная цепочка: заказы → автомобили → узлы → компоненты → потребности"
            sub="Нажмите на этап, чтобы перейти к связанным заказам или производственной цепочке"
            style={{ marginBottom: 14 }}
          >
            <div className="flow-cards">
              {data.flow.map((s, i) => (
                <React.Fragment key={s.key}>
                  <div
                    className="flow-card"
                    style={{ background: s.color }}
                    onClick={() => onStageClick(s.key)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onStageClick(s.key)}
                  >
                    <div className="fc-label">{s.label}</div>
                    <div className="fc-value">{nf(s.rowCount)}</div>
                    <div className="fc-sub">
                      {nf(s.objectCount)} {plural(s.objectCount, ['объект', 'объекта', 'объектов'])} · {s.uom ?? ''}
                    </div>
                  </div>
                  {i < data.flow.length - 1 && <div className="flow-arrow">→</div>}
                </React.Fragment>
              ))}
            </div>
          </Card>

          <div className="grid side-left" style={{ marginBottom: 14 }}>
            <Card title="Распределение заказов по плановым неделям выпуска" sub="Клиентские заказы и строки потребности">
              {data.weekly.length ? (
                <Bars
                  data={data.weekly.map((w) => ({ label: String(w.week), value: w.orders, value2: w.requirements }))}
                  height={200}
                />
              ) : (
                <EmptyState title="Нет данных по неделям" />
              )}
              <div className="legend" style={{ marginTop: 8 }}>
                <span className="li">
                  <span className="sw" style={{ background: 'var(--accent)' }} /> Заказы
                </span>
                <span className="li">
                  <span className="sw" style={{ background: 'var(--magenta)' }} /> Строки потребности
                </span>
              </div>
            </Card>

            <Card title="Производственная цепочка" sub="Ключевые переделы и потоки">
              <div className="notice">
                Сеть предприятий и складов: заводы, цеха, склады, переделы. Сплошная линия — подтверждённая
                связь по ключам, пунктир — вычисленная/предполагаемая, красный — нарушение качества данных.
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                <button className="btn sm" onClick={() => setTab('network')}>
                  Открыть цепочку
                </button>
                <button
                  className="btn sm"
                  onClick={() => {
                    setFilters({ orderId: null });
                    setTab('orders');
                  }}
                >
                  Позаказная детализация
                </button>
              </div>
            </Card>

            <Card title="Структура потребностей по подразделениям" sub="Доля строк потребности">
              {data.divisions.length ? (
                <Donut
                  data={data.divisions.slice(0, 6).map((d) => ({ label: `${d.code} — ${d.name}`, value: d.requirements }))}
                  centerValue={nf(data.kpi.requirementRows)}
                  centerLabel="строк"
                  size={160}
                />
              ) : (
                <EmptyState title="Нет данных по подразделениям" />
              )}
            </Card>
          </div>

          <Card
            title="Реестр заказов"
            sub="Поиск, сортировка и переход в позаказную детализацию"
            actions={
              <input
                type="search"
                placeholder="Поиск по номеру или изделию…"
                value={filters.search}
                onChange={(e) => {
                  setFilters({ search: e.target.value });
                  setPage(1);
                }}
                style={{ height: 30, borderRadius: 8, border: '1px solid var(--line-2)', padding: '0 10px', minWidth: 220 }}
              />
            }
          >
            {orders.loading && <Loading />}
            {orders.error && <ErrorState message={orders.error} onRetry={orders.reload} />}
            {orders.data && (
              <>
                <div className="tbl-wrap">
                  <table className="tbl">
                    <thead>
                      <tr>
                        {[
                          { f: 'orderId', label: 'Заказ' },
                          { f: 'productCode', label: 'Изделие' },
                          { f: 'quantity', label: 'Кол-во' },
                          { f: 'releaseDate', label: 'Дата выпуска' },
                          { f: 'plantCode', label: 'Завод' },
                          { f: 'status', label: 'Статус' },
                        ].map((c) => (
                          <th
                            key={c.f}
                            onClick={() => setSort((s) => ({ field: c.f, dir: s.field === c.f && s.dir === 'asc' ? 'desc' : 'asc' }))}
                            style={{ cursor: 'pointer' }}
                          >
                            {c.label} {sort.field === c.f ? (sort.dir === 'asc' ? '↑' : '↓') : ''}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {orders.data.orders.map((o) => (
                        <tr
                          key={o.id}
                          className="rowlink"
                          onClick={() => {
                            selectOrder(o.id, null);
                            setTab('orders');
                          }}
                        >
                          <td>
                            <span className="code">{o.orderId}</span>
                            <div className="sub">поз. {o.quantity} · приоритет {o.priority}</div>
                          </td>
                          <td>
                            {o.productCode}
                            <div className="sub">{o.productName}</div>
                          </td>
                          <td className="num">{nf(o.quantity)}</td>
                          <td className="nowrap">{fmtDate(o.releaseDate)}</td>
                          <td>{o.plantCode}</td>
                          <td>
                            <Badge tone={o.status === 'confirmed' ? 'ok' : o.status === 'issue' ? 'err' : 'info'}>
                              {o.status === 'confirmed' ? 'Подтверждён' : o.status === 'issue' ? 'Замечания' : 'В работе'}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10 }}>
                  <span className="small muted">
                    Всего {nf(orders.data.total)} заказов · стр. {orders.data.page} из {Math.max(1, Math.ceil(orders.data.total / orders.data.pageSize))}
                  </span>
                  <span style={{ flex: 1 }} />
                  <button className="btn sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                    ← Назад
                  </button>
                  <button
                    className="btn sm"
                    disabled={page >= Math.ceil(orders.data.total / orders.data.pageSize)}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Вперёд →
                  </button>
                </div>
              </>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
