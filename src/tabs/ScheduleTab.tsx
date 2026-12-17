import React, { useState } from 'react';
import { useApp, useApi, useAsync } from '../state/store.jsx';
import { api } from '../api/client.js';
import { Card, Loading, ErrorState, Banner, Badge, EmptyState, SectionTitle } from '../components/ui.jsx';
import { Gantt } from '../components/Gantt.jsx';
import { nf, fmtDate, fmtDateTime } from '../utils/format.js';

export function ScheduleTab() {
  const { filters, setFilters, selection, selectOrder, demoMode, refreshToken } = useApp();
  const [orderSearch, setOrderSearch] = useState('');
  const [orderId, setOrderId] = useState<string | null>(selection.orderId);
  const [lineId, setLineId] = useState<string | null>(selection.lineId);
  const [newDate, setNewDate] = useState('');
  const [mode, setMode] = useState<'order' | 'material' | 'division' | 'portfolio'>('order');

  const orders = useApi(
    () => api.orders({ ...filters, search: orderSearch }, 1, 60, 'releaseDate', 'asc'),
    [filters, orderSearch, refreshToken],
  );

  const effectiveOrderId = orderId ?? selection.orderId ?? orders.data?.orders[0]?.id ?? null;

  const schedule = useAsync(async () => {
    if (mode !== 'order' && !effectiveOrderId) return null;
    if (mode === 'order' && !effectiveOrderId) return null;
    return (
      await api.schedule(effectiveOrderId ?? '', lineId, filters.calendar, filters, {
        mode,
        materialCode: filters.materialCode,
        receiverCode: filters.receiverCode,
      })
    ).data;
  }, [effectiveOrderId, lineId, mode, filters.calendar, filters, refreshToken]);

  const shift = useAsync(async () => {
    if (!effectiveOrderId || !newDate) return null;
    return (await api.shiftRelease(effectiveOrderId, lineId, newDate, filters.calendar, filters)).data;
  }, [effectiveOrderId, lineId, newDate, filters.calendar, filters, refreshToken]);

  const data = schedule.data;

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {demoMode && (
        <div className="biz-note">
          <strong>Что показываем бизнесу:</strong> сдвиг выпуска автомобиля влияет не только на финальную
          сборку, но и на сроки обеспечения компонентами на всех предыдущих уровнях производства.
        </div>
      )}

      <Banner tone="info" title="Модельное сравнение календарей. Не является результатом повторного запуска In.Plan.">
        Переключение календаря меняет только представление/модельный эксперимент. Фактический результат
        расчёта 5066 показывается как есть, вместе с тем календарём, который использовался при расчёте.
      </Banner>

      <Card
        title="Режим календарного планирования"
        sub="Один и тот же набор данных: меняется только уровень агрегации"
      >
        <div className="tabs-ghost" style={{ flexWrap: 'wrap' }}>
          {(
            [
              { key: 'order', label: 'Календарь выбранного заказа' },
              { key: 'material', label: 'Потребности выбранного материала' },
              { key: 'division', label: 'Потребности выбранного подразделения' },
              { key: 'portfolio', label: 'Агрегированная программа портфеля' },
            ] as const
          ).map((m) => (
            <button key={m.key} className={`btn ${mode === m.key ? 'on' : ''}`} onClick={() => setMode(m.key)}>
              {m.label}
            </button>
          ))}
        </div>
        {mode === 'material' && (
          <div className="small" style={{ marginTop: 8, color: 'var(--warn)' }}>
            Материал берётся из фильтра «Материал» ({filters.materialCode ?? 'не задан'}). Задайте его в панели
            фильтров выше — режим агрегирует потребности по этому материалу.
          </div>
        )}
        {mode === 'division' && (
          <div className="small" style={{ marginTop: 8, color: 'var(--warn)' }}>
            Подразделение берётся из фильтра «Получатель» ({filters.receiverCode ?? 'не задан'}). Задайте его в
            панели фильтров выше — код подразделения XXYYY.
          </div>
        )}
        {mode === 'portfolio' && (
          <div className="small muted" style={{ marginTop: 8 }}>
            Агрегированная программа по выборке заказов портфеля 12 000; полный пересчёт по всем заказам
            выполняется на стороне In.Plan, здесь показан демонстрационный срез.
          </div>
        )}
      </Card>

      <Card title="Заказ и календарь">
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            type="search"
            placeholder="Найти заказ…"
            value={orderSearch}
            onChange={(e) => setOrderSearch(e.target.value)}
            style={{ height: 32, borderRadius: 8, border: '1px solid var(--line-2)', padding: '0 10px', minWidth: 200 }}
          />
          <select
            value={effectiveOrderId ?? ''}
            disabled={mode !== 'order'}
            onChange={(e) => {
              setOrderId(e.target.value);
              setLineId(null);
            }}
            style={{ height: 32, borderRadius: 8, border: '1px solid var(--line-2)', padding: '0 10px', minWidth: 300 }}
          >
            {(orders.data?.orders ?? []).map((o) => (
              <option key={o.id} value={o.id}>
                {o.orderId} · {o.productCode} · {fmtDate(o.releaseDate)}
              </option>
            ))}
          </select>
          <span className="small muted">Позиция:</span>
          <input
            type="text"
            value={lineId ?? '1'}
            disabled={mode !== 'order'}
            onChange={(e) => setLineId(e.target.value)}
            style={{ width: 60, height: 32, borderRadius: 8, border: '1px solid var(--line-2)', padding: '0 8px' }}
          />
          <span style={{ flex: 1 }} />
          <div className="tabs-ghost">
            {(['W8', 'D5', 'TAT'] as const).map((c) => (
              <button key={c} className={`btn ${filters.calendar === c ? 'on' : ''}`} onClick={() => setFilters({ calendar: c })}>
                {c === 'W8' ? '7/7' : c === 'D5' ? '5/2' : 'Татарстан'}
              </button>
            ))}
          </div>
        </div>
        {filters.calendar === 'TAT' && (
          <div className="small" style={{ marginTop: 8, color: 'var(--warn)' }}>
            Календарь Татарстана не подтверждён: праздничные дни не загружены, фактически используется 5/2.
            Не объявляйте его полным производственным календарём региона.
          </div>
        )}
        <div className="small muted" style={{ marginTop: 8 }}>
          Производственные сутки: 07:00–06:59 следующего календарного дня. Норматив перемещения между
          сегментами — 1440 минут, если не задано иное. Все вычисления — в минутах, с явной временной зоной.
        </div>
      </Card>

      {schedule.loading && <Loading label="Строим календарную диаграмму…" />}
      {schedule.error && <ErrorState message={schedule.error} onRetry={schedule.reload} />}

      {data && (
        <Card
          title={`Временная диаграмма · календарь ${data.calendar.code}`}
          
          sub={data.calendar.name}
          actions={
            <div className="legend">
              <span className="li">
                <span className="sw" style={{ background: '#4769FF' }} /> заказ
              </span>
              <span className="li">
                <span className="sw" style={{ background: '#A5246C' }} /> производство
              </span>
              <span className="li">
                <span className="sw" style={{ background: '#FF8C00' }} /> перемещение
              </span>
              <span className="li">
                <span className="sw" style={{ background: '#0D9F6E' }} /> поступление
              </span>
            </div>
          }
        >
          <Gantt lanes={data.lanes} milestones={data.milestones} />
          <div className="small muted" style={{ marginTop: 8 }}>
            Ось X — даты. Ось Y — переделы и движение материальных потоков. Календарь: {data.calendar.name}.
            {data.calendar.note ? ` ${data.calendar.note}` : ''}
          </div>
        </Card>
      )}

      <Card
        title="Эксперимент: сдвинуть срок выпуска автомобиля"
        sub="Модельный пересчёт, изолирован от In.Plan и не записывается в БД"
        style={{ display: mode === 'order' ? undefined : 'none' }}
      >
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="small">Новая дата выпуска:</span>
          <input
            type="date"
            value={newDate}
            onChange={(e) => setNewDate(e.target.value)}
            style={{ height: 32, borderRadius: 8, border: '1px solid var(--line-2)', padding: '0 10px' }}
          />
          <span className="small muted">Исходная дата: {data ? fmtDate(orders.data?.orders.find((o) => o.id === effectiveOrderId)?.releaseDate) : '—'}</span>
          <span style={{ flex: 1 }} />
          <span className="chip warn">модельный пересчёт</span>
        </div>

        {shift.loading && <Loading label="Считаем модельный сценарий…" />}
        {shift.error && <ErrorState message={shift.error} onRetry={shift.reload} />}
        {shift.data && (
          <div style={{ marginTop: 14, display: 'grid', gap: 14 }}>
            <div className="grid kpi">
              <div className="kpi" style={{ ['--kc' as string]: 'var(--accent)' }}>
                <div className="k-label">Сдвиг</div>
                <div className="k-value">{shift.data.shiftDays} дн.</div>
                <div className="k-sub">
                  {fmtDate(shift.data.originalReleaseDate)} → {fmtDate(shift.data.newReleaseDate)}
                </div>
              </div>
              <div className="kpi" style={{ ['--kc' as string]: 'var(--magenta)' }}>
                <div className="k-label">Изменилось потребностей</div>
                <div className="k-value">{nf(shift.data.changedRequirements.length)}</div>
                <div className="k-sub">строк с другой датой</div>
              </div>
              <div className="kpi" style={{ ['--kc' as string]: 'var(--warn)' }}>
                <div className="k-label">Самая ранняя затронутая операция</div>
                <div className="k-value" style={{ fontSize: 18 }}>
                  {shift.data.earliestAffected?.code ?? '—'}
                </div>
                <div className="k-sub">{shift.data.earliestAffected ? fmtDate(shift.data.earliestAffected.at) : '—'}</div>
              </div>
              <div className="kpi" style={{ ['--kc' as string]: 'var(--err)' }}>
                <div className="k-label">Потенциально критические связи</div>
                <div className="k-value">{nf(shift.data.criticalLinks.length)}</div>
                <div className="k-sub">с длительным смещением</div>
              </div>
            </div>

            {shift.data.criticalLinks.length > 0 && (
              <div>
                <SectionTitle>Потенциально критические связи</SectionTitle>
                <div className="tbl-wrap">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Отправитель</th>
                        <th>Получатель</th>
                        <th>Материал</th>
                        <th>Примечание</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shift.data.criticalLinks.map((c, i) => (
                        <tr key={i}>
                          <td className="code">{c.from}</td>
                          <td className="code">{c.to}</td>
                          <td>{c.material}</td>
                          <td className="sub">{c.note}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div>
              <SectionTitle>Изменившиеся даты потребностей (первые 20)</SectionTitle>
              <div className="tbl-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Материал</th>
                      <th>Наименование</th>
                      <th>Было</th>
                      <th>Стало</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shift.data.changedRequirements.slice(0, 20).map((c, i) => (
                      <tr key={i}>
                        <td className="code">{c.materialCode}</td>
                        <td>{c.materialName}</td>
                        <td>{fmtDate(c.from)}</td>
                        <td>{fmtDate(c.to)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </Card>

      {!schedule.loading && !schedule.error && !data && (
        <Card>
          <EmptyState title="Заказ не выбран" text="Выберите заказ, чтобы построить календарную диаграмму." />
        </Card>
      )}
    </div>
  );
}
