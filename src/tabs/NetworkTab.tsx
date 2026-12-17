import React, { useState } from 'react';
import { useApp, useApi } from '../state/store.jsx';
import { api } from '../api/client.js';
import { Card, Loading, ErrorState, Banner, Badge, EmptyState, SectionTitle } from '../components/ui.jsx';
import { NetworkGraph } from '../components/NetworkGraph.jsx';
import { fmtDateTime } from '../utils/format.js';

type Mode = 'org' | 'tech' | 'order';

const MODES: { key: Mode; label: string; hint: string }[] = [
  { key: 'org', label: 'Организационная сеть', hint: 'заводы и склады' },
  { key: 'tech', label: 'Технологическая цепочка', hint: 'переделы и переходы' },
  { key: 'order', label: 'Цепочка выбранного заказа', hint: 'только нужные элементы' },
];

export function NetworkTab() {
  const { filters, setFilters, selection, selectOrder, demoMode, refreshToken } = useApp();
  const [mode, setMode] = useState<Mode>('org');
  const [fullscreen, setFullscreen] = useState(false);
  const [orderSearch, setOrderSearch] = useState('');

  const effectiveFilters = React.useMemo(
    () => ({
      ...filters,
      orderId: mode === 'order' ? selection.orderId ?? filters.orderId : null,
    }),
    [filters, mode, selection.orderId],
  );

  const network = useApi(() => api.network(effectiveFilters, mode), [effectiveFilters, mode, refreshToken]);
  const orders = useApi(
    () => api.orders({ ...filters, search: orderSearch }, 1, 30, 'releaseDate', 'asc'),
    [filters, orderSearch, refreshToken],
  );

  const data = network.data;

  const body = (
    <div style={{ display: 'grid', gap: 14 }}>
      {demoMode && (
        <div className="biz-note">
          <strong>Что показываем бизнесу:</strong> производство автомобиля — связанная сеть предприятий
          и складов, а не набор независимых производственных планов.
        </div>
      )}
      {data?.demo && <Banner tone="warn" title="Демонстрационные данные">Связи и объёмы — демонстрационная модель, не результат In.Plan.</Banner>}

      <Card
        title="Режим представления"
        actions={
          <button className="btn sm" onClick={() => setFullscreen(true)} disabled={!data}>
            ⤢ Полный экран
          </button>
        }
      >
        <div className="tabs-ghost">
          {MODES.map((m) => (
            <button key={m.key} className={`btn ${mode === m.key ? 'on' : ''}`} onClick={() => setMode(m.key)}>
              {m.label}
            </button>
          ))}
        </div>
        {mode === 'order' && (
          <div style={{ display: 'flex', gap: 10, marginTop: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              type="search"
              placeholder="Найти заказ…"
              value={orderSearch}
              onChange={(e) => setOrderSearch(e.target.value)}
              style={{ height: 30, borderRadius: 8, border: '1px solid var(--line-2)', padding: '0 10px', minWidth: 220 }}
            />
            <span className="small muted">Выбранный заказ:</span>
            <select
              value={selection.orderId ?? ''}
              onChange={(e) => selectOrder(e.target.value || null, null)}
              style={{ height: 30, borderRadius: 8, border: '1px solid var(--line-2)', padding: '0 10px' }}
            >
              <option value="">— не выбран —</option>
              {(orders.data?.orders ?? []).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.orderId} · {o.productCode} · {fmtDateTime(o.releaseDate)}
                </option>
              ))}
            </select>
            <span className="small muted">В режиме «цепочка заказа» показаны только элементы этого заказа.</span>
          </div>
        )}
        <div className="legend" style={{ marginTop: 12 }}>
          <span className="li">
            <span className="sw line" style={{ borderColor: 'var(--accent)' }} /> подтверждённая связь по ключам
          </span>
          <span className="li">
            <span className="sw dash" style={{ borderColor: 'var(--accent-2)' }} /> вычисленная/предполагаемая
          </span>
          <span className="li">
            <span className="sw line" style={{ borderColor: 'var(--err)' }} /> нарушение качества данных
          </span>
        </div>
      </Card>

      {network.loading && <Loading label="Строим сеть перемещений…" />}
      {network.error && <ErrorState message={network.error} onRetry={network.reload} />}

      {data && data.nodes.length === 0 && (
        <Card>
          <EmptyState title="Сеть пуста" text="Для выбранного источника и фильтров связи не найдены. Проверьте подключение к БД." />
        </Card>
      )}

      {data && data.nodes.length > 0 && (
        <Card title={`Сеть · ${data.nodes.length} узлов, ${data.edges.length} связей`} sub="Колесо — масштаб, перетаскивание — панорама, клик по узлу — карточка">
          <NetworkGraph nodes={data.nodes} edges={data.edges} mode={mode} selectedOrder={mode === 'order' ? selection.orderId : null} />
        </Card>
      )}

      {data && data.warnings.length > 0 && (
        <Card title="Проверки модели" sub="Предупреждения не являются подтверждёнными нарушениями — это сигналы для проверки">
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Код</th>
                  <th>Уровень</th>
                  <th>Проблема</th>
                  <th className="num">Кол-во</th>
                  <th>Пример</th>
                </tr>
              </thead>
              <tbody>
                {data.warnings.map((w) => (
                  <tr key={w.code}>
                    <td className="code">{w.code}</td>
                    <td>
                      <Badge tone={w.severity === 'error' ? 'err' : w.severity === 'warning' ? 'warn' : 'info'}>
                        {w.severity === 'error' ? 'ошибка' : w.severity === 'warning' ? 'предупреждение' : 'инфо'}
                      </Badge>
                    </td>
                    <td>{w.message}</td>
                    <td className="num">{w.count}</td>
                    <td className="sub">{w.example ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Card title="Пояснение к узлам и связям">
        <div className="grid cols-2">
          <div>
            <SectionTitle>Узел</SectionTitle>
            <dl className="kv">
              <dt>Код</dt>
              <dd>условный код объекта</dd>
              <dt>Наименование</dt>
              <dd>завод / цех / склад / передел</dd>
              <dt>Тип</dt>
              <dd>plant, shop, warehouse</dd>
              <dt>Счётчики</dt>
              <dd>заказы и материалы, проходящие через объект</dd>
            </dl>
          </div>
          <div>
            <SectionTitle>Связь</SectionTitle>
            <dl className="kv">
              <dt>Отправитель → получатель</dt>
              <dd>направление перемещения</dd>
              <dt>Материал / объём / ед.</dt>
              <dd>что и сколько перемещается</dd>
              <dt>Длительность</dt>
              <dd>норматив, мин (по умолчанию 1440)</dd>
              <dt>Тип связи</dt>
              <dd>подтверждённая или предполагаемая</dd>
            </dl>
          </div>
        </div>
      </Card>
    </div>
  );

  if (fullscreen) {
    return (
      <div className="fullscreen">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px', background: 'var(--surface)', borderBottom: '1px solid var(--line)' }}>
          <strong>Производственная цепочка — полный экран</strong>
          <span style={{ flex: 1 }} />
          <button className="btn sm" onClick={() => setFullscreen(false)}>
            ✕ Закрыть
          </button>
        </div>
        <div className="fs-body" style={{ padding: 14 }}>
          {data ? (
            <NetworkGraph nodes={data.nodes} edges={data.edges} mode={mode} selectedOrder={mode === 'order' ? selection.orderId : null} />
          ) : (
            <Loading />
          )}
        </div>
      </div>
    );
  }

  return body;
}
