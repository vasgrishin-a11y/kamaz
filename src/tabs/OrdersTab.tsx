import React, { useMemo, useState } from 'react';
import { useApp, useApi, useAsync } from '../state/store.jsx';
import { api } from '../api/client.js';
import { Card, Loading, ErrorState, Banner, Badge, EmptyState, SectionTitle } from '../components/ui.jsx';
import { BomTree } from '../components/BomTree.jsx';
import { VirtualRows } from '../components/VirtualTable.jsx';
import { nf, fmtDate, toCsv, downloadBlob, plural } from '../utils/format.js';
import type { BomExplosionNode, ProductionRequirement } from '../../shared/types.js';

const REQ_COLUMNS = [
  'Плановый заказ',
  'Клиентский заказ',
  'Позиция SD',
  'Материал',
  'Завод',
  'Склад',
  'Кол-во',
  'Ед.',
  'Дата потребности',
  'Время',
  'Получатель',
  'Отправитель',
  'Уровень',
];

export function OrdersTab() {
  const { filters, setFilters, selection, selectOrder, selectMaterial, demoMode, refreshToken } = useApp();
  const [orderSearch, setOrderSearch] = useState('');
  const [orderId, setOrderId] = useState<string | null>(selection.orderId);
  const [lineId, setLineId] = useState<string | null>(selection.lineId);
  const [bomSearch, setBomSearch] = useState('');
  const [materialsOnly, setMaterialsOnly] = useState(false);
  const [treeKey, setTreeKey] = useState(0);
  const [defaultCollapsed, setDefaultCollapsed] = useState(false);
  const [selNode, setSelNode] = useState<BomExplosionNode | null>(null);
  const [traceReq, setTraceReq] = useState<ProductionRequirement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);

  const orders = useApi(
    () => api.orders({ ...filters, search: orderSearch }, 1, 60, 'releaseDate', 'asc'),
    [filters, orderSearch, refreshToken],
  );

  const effectiveOrderId = orderId ?? selection.orderId ?? orders.data?.orders[0]?.id ?? null;

  const detail = useAsync(async () => {
    if (!effectiveOrderId) return null;
    return (await api.orderDetail(effectiveOrderId, lineId, filters)).data;
  }, [effectiveOrderId, lineId, filters, refreshToken]);

  const trace = useAsync(async () => {
    if (!traceReq || !effectiveOrderId) return null;
    return (await api.trace(effectiveOrderId, traceReq.materialCode, filters)).data;
  }, [traceReq, effectiveOrderId, filters, refreshToken]);

  const data = detail.data;
  const requirements = useMemo(() => data?.requirements ?? [], [data]);
  const shownReq = useMemo(() => {
    const s = bomSearch.trim().toLowerCase();
    if (!s) return requirements;
    return requirements.filter((r) => `${r.materialCode} ${r.materialName}`.toLowerCase().includes(s));
  }, [requirements, bomSearch]);

  // Обязательный выходной формат КАМАЗ: 11 полей, без внутренних служебных колонок.
  const KAMAZ_EXPORT_COLUMNS = [
    'Плановый заказ',
    'Сбытовой заказ',
    'Материал',
    'Завод',
    'Склад',
    'Потребность',
    'ЕИ',
    'Дата',
    'Время',
    'Получатель',
    'Отправитель',
  ];

  const exportCsv = () => {
    const rows = requirements.map((r) => [
      r.planOrderId,
      r.customerOrderId,
      `${r.materialCode} — ${r.materialName}`,
      r.plantCode,
      r.warehouseCode ?? '',
      nf(r.quantity, 3),
      r.uom,
      r.needDate,
      r.needTime,
      r.receiverCode ?? '',
      r.senderCode ?? '',
    ]);
    downloadBlob(`trebovaniya-${effectiveOrderId}.csv`, new Blob([toCsv(KAMAZ_EXPORT_COLUMNS, rows)], { type: 'text/csv;charset=utf-8' }));
  };

  const ROW_H = 30;
  const start = Math.max(0, Math.floor(scrollTop / ROW_H) - 6);
  const end = Math.min(shownReq.length, Math.ceil((scrollTop + 420) / ROW_H) + 6);

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {demoMode && (
        <div className="biz-note">
          <strong>Что показываем бизнесу:</strong> открываем конкретный автомобиль и видим, какие компоненты,
          в каком количестве и к какому моменту необходимы для его производства.
        </div>
      )}
      {data?.demo && <Banner tone="warn" title="Демонстрационные данные">Спецификация и потребности — демонстрационная модель, не результат In.Plan.</Banner>}

      <Card title="Выбор заказа и позиции">
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            type="search"
            placeholder="Найти заказ…"
            value={orderSearch}
            onChange={(e) => setOrderSearch(e.target.value)}
            style={{ height: 32, borderRadius: 8, border: '1px solid var(--line-2)', padding: '0 10px', minWidth: 220 }}
          />
          <select
            value={effectiveOrderId ?? ''}
            onChange={(e) => {
              setOrderId(e.target.value);
              setLineId(null);
              setSelNode(null);
            }}
            style={{ height: 32, borderRadius: 8, border: '1px solid var(--line-2)', padding: '0 10px', minWidth: 320 }}
          >
            {(orders.data?.orders ?? []).map((o) => (
              <option key={o.id} value={o.id}>
                {o.orderId} · {o.productCode} · {fmtDate(o.releaseDate)}
              </option>
            ))}
          </select>
          <span className="small muted">Позиция заказа:</span>
          <select
            value={lineId ?? data?.lines[0]?.lineId ?? '1'}
            onChange={(e) => setLineId(e.target.value)}
            style={{ height: 32, borderRadius: 8, border: '1px solid var(--line-2)', padding: '0 10px' }}
          >
            {(data?.lines ?? []).map((l) => (
              <option key={l.id} value={l.lineId}>
                Позиция {l.lineId} — {l.productCode} × {nf(l.quantity)}
              </option>
            ))}
          </select>
          <span style={{ flex: 1 }} />
          <button className="btn sm" onClick={exportCsv} disabled={!requirements.length}>
            ⬇ Экспорт CSV (формат КАМАЗ)
          </button>
        </div>
      </Card>

      {detail.loading && <Loading label="Раскрываем спецификацию заказа…" />}
      {detail.error && <ErrorState message={detail.error} onRetry={detail.reload} />}

      {data && (
        <>
          <Card title="Карточка заказа">
            <dl className="kv">
              <dt>Клиентский заказ</dt>
              <dd>
                <strong>{data.order.orderId}</strong> · позиция {data.lines[0]?.lineId}
              </dd>
              <dt>Изделие</dt>
              <dd>
                {data.order.productCode} — {data.order.productName}
              </dd>
              <dt>Количество</dt>
              <dd>
                {nf(data.order.quantity)} {data.order.uom}
              </dd>
              <dt>Неделя выпуска</dt>
              <dd>{data.order.releaseWeek}</dd>
              <dt>Плановая дата и время</dt>
              <dd>
                {fmtDate(data.order.releaseDate)} {data.order.releaseTime}
              </dd>
              <dt>Уровней BOM</dt>
              <dd>{data.maxDepth}</dd>
              <dt>Зависимых потребностей</dt>
              <dd>{nf(data.requirements.length)}</dd>
              <dt>Состояние расчёта</dt>
              <dd>
                <Badge tone={data.order.status === 'confirmed' ? 'ok' : data.order.status === 'issue' ? 'err' : 'info'}>
                  {data.order.status === 'confirmed' ? 'Подтверждён' : data.order.status === 'issue' ? 'Есть замечания' : 'В работе'}
                </Badge>
              </dd>
            </dl>
          </Card>

          <div className="grid main-side">
            <Card
              title="Многоуровневое дерево BOM"
              sub="Раскрытие спецификации по позициям заказа"
              actions={
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    type="search"
                    placeholder="Материал или код…"
                    value={bomSearch}
                    onChange={(e) => setBomSearch(e.target.value)}
                    style={{ height: 28, borderRadius: 8, border: '1px solid var(--line-2)', padding: '0 8px', minWidth: 160 }}
                  />
                  <button className="btn sm" onClick={() => { setTreeKey((k) => k + 1); setDefaultCollapsed(false); }}>
                    Раскрыть всё
                  </button>
                  <button className="btn sm" onClick={() => { setTreeKey((k) => k + 1); setDefaultCollapsed(true); }}>
                    Свернуть
                  </button>
                </div>
              }
            >
              <label className="small" style={{ display: 'flex', gap: 7, alignItems: 'center', marginBottom: 8 }}>
                <input type="checkbox" checked={materialsOnly} onChange={(e) => setMaterialsOnly(e.target.checked)} />
                Только конечные материальные потребности
              </label>
              <BomTree
                key={treeKey}
                nodes={data.bom}
                selected={selNode?.id ?? null}
                onSelect={setSelNode}
                search={bomSearch}
                materialsOnly={materialsOnly}
                defaultCollapsed={defaultCollapsed}
              />
            </Card>

            <div style={{ display: 'grid', gap: 14, alignContent: 'start' }}>
              <Card title="Выбранный узел" sub="Детализация и происхождение">
                {selNode ? (
                  <dl className="kv">
                    <dt>Код</dt>
                    <dd className="code">{selNode.code}</dd>
                    <dt>Наименование</dt>
                    <dd>{selNode.name}</dd>
                    <dt>Уровень BOM</dt>
                    <dd>{selNode.level}</dd>
                    <dt>Тип</dt>
                    <dd>
                      {selNode.kind} {selNode.phantom && <Badge tone="phantom">фантом</Badge>}
                    </dd>
                    <dt>Количество</dt>
                    <dd>
                      {nf(selNode.qty)} {selNode.uom}
                    </dd>
                    <dt>Операция / передел</dt>
                    <dd>{selNode.operationName ?? '—'}</dd>
                    <dt>Смещение</dt>
                    <dd>{nf(selNode.offsetMin)} мин</dd>
                    <dt>Путь</dt>
                    <dd className="small muted">{selNode.path.join(' → ')}</dd>
                  </dl>
                ) : (
                  <div className="empty" style={{ padding: 20 }}>
                    Выберите узел в дереве слева
                  </div>
                )}
              </Card>

              <Card
                title="Потребности по позициям"
                sub={`${nf(shownReq.length)} ${plural(shownReq.length, ['строка', 'строки', 'строк'])}`}
                actions={
                  <input
                    type="search"
                    placeholder="Фильтр по материалу…"
                    value={bomSearch}
                    onChange={(e) => setBomSearch(e.target.value)}
                    style={{ height: 28, borderRadius: 8, border: '1px solid var(--line-2)', padding: '0 8px', minWidth: 160 }}
                  />
                }
              >
                <div style={{ overflowX: 'auto' }}>
                  <div style={{ minWidth: 1180 }}>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '120px 110px 70px 260px 70px 80px 90px 50px 110px 70px 80px 80px 60px',
                        gap: 8,
                        padding: '8px 10px',
                        font: '700 11px/14px Manrope',
                        color: 'var(--text-3)',
                        textTransform: 'uppercase',
                        borderBottom: '1px solid var(--line-2)',
                      }}
                    >
                      {REQ_COLUMNS.map((c) => (
                        <div key={c}>{c}</div>
                      ))}
                    </div>
                    <div style={{ height: 420, overflow: 'auto' }} onScroll={(e) => setScrollTop((e.target as HTMLDivElement).scrollTop)}>
                      <div style={{ height: shownReq.length * ROW_H, position: 'relative' }}>
                        <div style={{ position: 'absolute', top: start * ROW_H, left: 0, right: 0 }}>
                          {shownReq.slice(start, end).map((r) => (
                            <div
                              key={r.id}
                              onClick={() => setTraceReq(r)}
                              style={{
                                display: 'grid',
                                gridTemplateColumns: '120px 110px 70px 260px 70px 80px 90px 50px 110px 70px 80px 80px 60px',
                                gap: 8,
                                height: ROW_H,
                                alignItems: 'center',
                                padding: '0 10px',
                                borderBottom: '1px solid var(--line)',
                                cursor: 'pointer',
                                background: traceReq?.id === r.id ? 'var(--accent-bg)' : undefined,
                                fontSize: 12,
                              }}
                            >
                              <span className="code">{r.planOrderId}</span>
                              <span>{r.customerOrderId}</span>
                              <span>{r.orderLineId}</span>
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                <span className="code">{r.materialCode}</span> {r.materialName}
                                {r.phantom && <Badge tone="phantom">фантом</Badge>}
                              </span>
                              <span>{r.plantCode}</span>
                              <span>{r.warehouseCode ?? '—'}</span>
                              <span style={{ textAlign: 'right' }}>{nf(r.quantity, 2)}</span>
                              <span>{r.uom}</span>
                              <span>{fmtDate(r.needDate)}</span>
                              <span>{r.needTime}</span>
                              <span>{r.receiverCode ?? '—'}</span>
                              <span>{r.senderCode ?? '—'}</span>
                              <span>У{r.level}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
                <div className="small muted" style={{ marginTop: 8 }}>
                  Клик по строке — «Почему возникла эта потребность?». Виртуализация: рендерятся только видимые строки.
                </div>
              </Card>
            </div>
          </div>
        </>
      )}

      {!detail.loading && !detail.error && !data && (
        <Card>
          <EmptyState title="Заказ не выбран" text="Выберите заказ в списке выше, чтобы раскрыть спецификацию." />
        </Card>
      )}

      {traceReq && (
        <div className="drawer" role="dialog" aria-label="Почему возникла эта потребность">
          <div className="drawer-head">
            <h2>Почему возникла эта потребность?</h2>
            <div className="small muted">
              {traceReq.materialCode} — {traceReq.materialName}
            </div>
          </div>
          <div className="drawer-body">
            <button className="btn sm" style={{ float: 'right' }} onClick={() => setTraceReq(null)}>
              ✕ Закрыть
            </button>
            {trace.loading && <Loading />}
            {trace.error && <ErrorState message={trace.error} onRetry={trace.reload} />}
            {trace.data && (
              <>
                <SectionTitle>Цепочка происхождения</SectionTitle>
                <div className="pill-row" style={{ marginBottom: 12 }}>
                  {trace.data.chain.map((c, i) => (
                    <React.Fragment key={i}>
                      <span className="chip">
                        {c.code} · {c.name} · {nf(c.qty)}
                      </span>
                      {i < trace.data!.chain.length - 1 && <span className="muted">→</span>}
                    </React.Fragment>
                  ))}
                </div>

                <SectionTitle>Объяснение расчёта</SectionTitle>
                <dl className="kv">
                  <dt>Исходный заказ</dt>
                  <dd>{trace.data.explanation.customerOrder}</dd>
                  <dt>Родительский узел</dt>
                  <dd>{trace.data.explanation.parentNode}</dd>
                  <dt>Норматив расхода</dt>
                  <dd>
                    {trace.data.explanation.rateKnown ? (
                      `${nf(trace.data.explanation.consumptionRate, 3)} на единицу`
                    ) : (
                      <Badge tone="warn">Норматив не загружен</Badge>
                    )}
                  </dd>
                  <dt>Исходное количество</dt>
                  <dd>{nf(trace.data.explanation.sourceQty)}</dd>
                  <dt>Расчётная потребность</dt>
                  <dd>
                    <strong>{nf(trace.data.explanation.computedNeed)}</strong>
                  </dd>
                  <dt>Смещение даты</dt>
                  <dd>{nf(trace.data.explanation.dateOffsetMin)} мин</dd>
                  <dt>Отправитель</dt>
                  <dd>{trace.data.explanation.sender ?? '—'}</dd>
                  <dt>Получатель</dt>
                  <dd>{trace.data.explanation.receiver ?? '—'}</dd>
                </dl>

                <SectionTitle>Обратная прослеживаемость</SectionTitle>
                <div className="small muted" style={{ marginBottom: 8 }}>
                  Какие автомобили и клиентские заказы зависят от материала {trace.data.requirement.materialCode}.
                  Это анализ зависимостей, а не автоматически подтверждённый дефицит.
                  {trace.data.dependantsTruncated && ' Показана ограниченная выборка (50 строк).'}
                </div>
                {trace.data.dependants.length ? (
                  <div className="tbl-wrap">
                    <table className="tbl">
                      <thead>
                        <tr>
                          <th>Плановый заказ</th>
                          <th>Клиентский заказ</th>
                          <th>Позиция</th>
                          <th className="num">Кол-во</th>
                          <th>Дата потребности</th>
                          <th>Получатель</th>
                        </tr>
                      </thead>
                      <tbody>
                        {trace.data.dependants.map((d, i) => (
                          <tr key={`${d.planOrderId}-${i}`}>
                            <td className="code">{d.planOrderId}</td>
                            <td className="code">{d.customerOrderId}</td>
                            <td className="code">{d.orderLineId}</td>
                            <td className="num">
                              {nf(d.quantity, 3)} {d.uom}
                            </td>
                            <td>{d.needDate}</td>
                            <td>{d.receiverCode ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <EmptyState title="Зависимости не найдены" text="В выборке демо-данных материал не встречается." />
                )}

                <div className="divider" />
                <div className="small muted">
                  Строка результата: {trace.data.requirement.id}
                  <br />
                  Технический идентификатор происхождения и уровень BOM доступны в реестре потребностей.
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
