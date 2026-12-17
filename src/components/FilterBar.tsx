import React from 'react';
import type { Location, TestPortfolio } from '../../shared/types.js';
import { useApp } from '../state/store.jsx';

interface Props {
  locations: Location[];
  portfolios: TestPortfolio[];
}

const QUALITY_OPTIONS = [
  { value: '', label: 'Любое качество данных' },
  { value: 'ok', label: 'Без нарушений' },
  { value: 'warning', label: 'С предупреждениями' },
  { value: 'error', label: 'С ошибками' },
];

const STATUS_OPTIONS = [
  { value: '', label: 'Все статусы' },
  { value: 'confirmed', label: 'Подтверждён' },
  { value: 'in_progress', label: 'В работе' },
  { value: 'issue', label: 'Есть замечания' },
  { value: 'no_data', label: 'Данные отсутствуют' },
];

export function FilterBar({ locations, portfolios }: Props) {
  const { filters, setFilters, resetFilters, source } = useApp();
  const plants = locations.filter((l) => l.type === 'plant');
  const warehouses = locations.filter((l) => l.type === 'warehouse');
  const products = [...new Set(portfolios.flatMap((p) => p.variants))].sort();

  const activeChips: string[] = [];
  if (filters.search) activeChips.push(`поиск: «${filters.search}»`);
  if (filters.orderId) activeChips.push(`заказ: ${filters.orderId}`);
  if (filters.orderLineId) activeChips.push(`позиция: ${filters.orderLineId}`);
  if (filters.plannedOrderId) activeChips.push(`плановый: ${filters.plannedOrderId}`);
  if (filters.productCode) activeChips.push(`изделие: ${filters.productCode}`);
  if (filters.configuration) activeChips.push(`конфигурация: ${filters.configuration}`);
  if (filters.materialCode) activeChips.push(`материал: ${filters.materialCode}`);
  if (filters.senderCode) activeChips.push(`отправитель: ${filters.senderCode}`);
  if (filters.receiverCode) activeChips.push(`получатель: ${filters.receiverCode}`);
  if (filters.qualityStatus) activeChips.push(`качество: ${filters.qualityStatus}`);
  if (filters.plantCode) activeChips.push(`завод: ${filters.plantCode}`);
  if (filters.warehouseCode) activeChips.push(`склад: ${filters.warehouseCode}`);
  if (filters.status) activeChips.push(`статус: ${filters.status}`);
  if (filters.level != null) activeChips.push(`уровень: ${filters.level}`);
  if (filters.dateFrom || filters.dateTo) activeChips.push(`период: ${filters.dateFrom ?? '…'} — ${filters.dateTo ?? '…'}`);

  return (
    <div className="filterbar">
      <span className="f-label">Фильтры</span>
      <input
        type="search"
        placeholder="Заказ, изделие, код…"
        value={filters.search}
        onChange={(e) => setFilters({ search: e.target.value })}
        aria-label="Поиск"
        style={{ minWidth: 200 }}
      />
      <input
        type="search"
        placeholder="Клиентский заказ"
        value={filters.orderId ?? ''}
        onChange={(e) => setFilters({ orderId: e.target.value || null })}
        title="Номер документа сбыта"
        style={{ minWidth: 140 }}
      />
      <input
        type="search"
        placeholder="Позиция SD"
        value={filters.orderLineId ?? ''}
        onChange={(e) => setFilters({ orderLineId: e.target.value || null })}
        title="Позиция документа сбыта"
        style={{ minWidth: 100 }}
      />
      <input
        type="search"
        placeholder="Плановый заказ"
        value={filters.plannedOrderId ?? ''}
        onChange={(e) => setFilters({ plannedOrderId: e.target.value || null })}
        title="Индивидуальный плановый заказ (автомобиль)"
        style={{ minWidth: 140 }}
      />
      <select
        value={filters.productCode ?? ''}
        onChange={(e) => setFilters({ productCode: e.target.value || null })}
        title="Изделие"
      >
        <option value="">Все изделия</option>
        {products.map((p) => (
          <option key={p} value={p}>
            {p}
          </option>
        ))}
      </select>
      <select
        value={filters.configuration ?? ''}
        onChange={(e) => setFilters({ configuration: e.target.value || null })}
        title="Конфигурация (в демо-модели совпадает с вариантом изделия)"
      >
        <option value="">Все конфигурации</option>
        {products.map((p) => (
          <option key={p} value={p}>
            {p}
          </option>
        ))}
      </select>
      <input
        type="search"
        placeholder="Материал"
        value={filters.materialCode ?? ''}
        onChange={(e) => setFilters({ materialCode: e.target.value || null })}
        title="Код материала"
        style={{ minWidth: 130 }}
      />
      <select value={filters.plantCode ?? ''} onChange={(e) => setFilters({ plantCode: e.target.value || null })} title="Завод">
        <option value="">Все заводы</option>
        {plants.map((l) => (
          <option key={l.code} value={l.code}>
            {l.code} — {l.name}
          </option>
        ))}
      </select>
      <select
        value={filters.warehouseCode ?? ''}
        onChange={(e) => setFilters({ warehouseCode: e.target.value || null })}
        title="Склад"
      >
        <option value="">Все склады</option>
        {warehouses.map((l) => (
          <option key={l.code} value={l.code}>
            {l.code} — {l.name}
          </option>
        ))}
      </select>
      <input
        type="search"
        placeholder="Отправитель"
        value={filters.senderCode ?? ''}
        onChange={(e) => setFilters({ senderCode: e.target.value || null })}
        title="Подразделение-отправитель (XXYYY)"
        style={{ minWidth: 130 }}
      />
      <input
        type="search"
        placeholder="Получатель"
        value={filters.receiverCode ?? ''}
        onChange={(e) => setFilters({ receiverCode: e.target.value || null })}
        title="Подразделение-получатель (XXYYY)"
        style={{ minWidth: 130 }}
      />
      <select value={filters.status ?? ''} onChange={(e) => setFilters({ status: e.target.value || null })} title="Статус">
        {STATUS_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <select
        value={filters.qualityStatus ?? ''}
        onChange={(e) => setFilters({ qualityStatus: e.target.value || null })}
        title="Статус качества данных"
      >
        {QUALITY_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <select
        value={filters.calendar}
        onChange={(e) => setFilters({ calendar: e.target.value as 'W8' | 'D5' | 'TAT' })}
        title="Календарь (просмотр/модельный эксперимент)"
      >
        <option value="W8">Календарь 7/7</option>
        <option value="D5">Календарь 5/2</option>
        <option value="TAT">Календарь Татарстан</option>
      </select>
      <select
        value={filters.level == null ? '' : String(filters.level)}
        onChange={(e) => setFilters({ level: e.target.value === '' ? null : Number(e.target.value) })}
        title="Производственный уровень"
      >
        <option value="">Все уровни</option>
        {[1, 2, 3, 4, 5].map((l) => (
          <option key={l} value={l}>
            Уровень {l}
          </option>
        ))}
      </select>
      <input
        type="date"
        value={filters.dateFrom ?? ''}
        onChange={(e) => setFilters({ dateFrom: e.target.value || null })}
        title="Дата с"
      />
      <input
        type="date"
        value={filters.dateTo ?? ''}
        onChange={(e) => setFilters({ dateTo: e.target.value || null })}
        title="Дата по"
      />
      <button className="btn sm" onClick={resetFilters}>
        Сбросить
      </button>

      <span className="spacer" />

      <span className="chip info">Источник: {source}</span>
      {activeChips.map((c) => (
        <span className="chip" key={c}>
          {c}
        </span>
      ))}
    </div>
  );
}
