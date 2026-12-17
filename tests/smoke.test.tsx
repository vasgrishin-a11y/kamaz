import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import App from '../src/App.js';

/**
 * Дымовой тест: приложение монтируется без исключений и содержит ключевые сущности.
 * Полная интерактивность проверяется в браузере (см. docs/demo-script.md).
 */
describe('дымовой тест frontend', () => {
  it('App рендерится без ошибок', () => {
    const html = renderToString(<App />);
    expect(html).toContain('КАМАЗ');
    expect(html).toContain('Обзор планирования');
    expect(html).toContain('Производственная цепочка');
    expect(html).toContain('Позаказная детализация');
    expect(html).toContain('Календарное планирование');
    expect(html).toContain('Производительность');
  });
});
