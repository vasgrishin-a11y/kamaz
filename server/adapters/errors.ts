/** Ошибка адаптера: источник недоступен или не настроен. UI должен показать понятное состояние. */
export class AdapterUnavailableError extends Error {
  readonly adapter: string;
  readonly reason: string;
  constructor(adapter: string, reason: string) {
    super(`${adapter}: ${reason}`);
    this.name = 'AdapterUnavailableError';
    this.adapter = adapter;
    this.reason = reason;
  }
}

/** Ошибка запроса к источнику (не ошибка отсутствия данных). */
export class AdapterQueryError extends Error {
  readonly adapter: string;
  constructor(adapter: string, message: string) {
    super(`${adapter}: ${message}`);
    this.name = 'AdapterQueryError';
    this.adapter = adapter;
  }
}
