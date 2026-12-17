import React, { useMemo, useState } from 'react';

interface Props<T> {
  items: T[];
  rowHeight: number;
  height: number;
  renderRow: (item: T, index: number) => React.ReactNode;
  overscan?: number;
}

/**
 * Простая виртуализация вертикального списка: рендерим только видимые строки.
 * Для таблиц потребностей на 12 000 заказах это обязательно.
 */
export function VirtualRows<T>({ items, rowHeight, height, renderRow, overscan = 8 }: Props<T>) {
  const [top, setTop] = useState(0);
  const start = Math.max(0, Math.floor(top / rowHeight) - overscan);
  const end = Math.min(items.length, Math.ceil((top + height) / rowHeight) + overscan);
  const slice = useMemo(() => items.slice(start, end), [items, start, end]);

  return (
    <div
      style={{ height, overflow: 'auto', position: 'relative' }}
      onScroll={(e) => setTop((e.target as HTMLDivElement).scrollTop)}
    >
      <div style={{ height: items.length * rowHeight, position: 'relative' }}>
        <div style={{ position: 'absolute', top: start * rowHeight, left: 0, right: 0 }}>
          {slice.map((it, i) => renderRow(it, start + i))}
        </div>
      </div>
    </div>
  );
}
