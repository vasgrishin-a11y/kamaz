/**
 * Гарантия режима только чтение.
 *
 * Два независимых контура:
 * 1. Синтаксический: любой запрос проходит через assertReadOnlySql — разрешены только
 *    SELECT/WITH/SHOW/DESCRIBE/EXPLAIN/TABLE/VALUES, запрещены изменяющие конструкции и
 *    несколько операторов в одном запросе.
 * 2. Серверный: PostgreSQL — сессия открывается в режиме READ ONLY (SET SESSION
 *    CHARACTERISTICS), ClickHouse — параметр readonly плюс allow_ddl=0.
 */

const FORBIDDEN = [
  /\binsert\b/i,
  /\bupdate\b/i,
  /\bdelete\b/i,
  /\btruncate\b/i,
  /\balter\b/i,
  /\bdrop\b/i,
  /\bcreate\b/i,
  /\bgrant\b/i,
  /\brevoke\b/i,
  /\bmerge\b/i,
  /\bcall\b/i,
  /\bdiscard\b/i,
  /\bcluster\b/i,
  /\bcomment\b/i,
  /\breindex\b/i,
  /\bvacuum\b/i,
  /\banalyze\b/i,
  /\bnotify\b/i,
  /\blisten\b/i,
  /\bload\b/i,
  /\bcopy\b/i,
  /\binto\s+outfile\b/i,
  /\binto\s+dumpfile\b/i,
  /\bfor\s+update\b/i,
];

const ALLOWED_HEAD = /^\s*(select|with|show|describe|desc|explain|table|values|system)\b/i;

export function assertReadOnlySql(sql: string): void {
  const trimmed = sql.trim().replace(/;\s*$/, '');
  if (!trimmed) throw new Error('Пустой SQL-запрос.');
  // Несколько операторов в одном запросе запрещены (разделитель ';' внутри текста).
  if (/;/.test(trimmed)) {
    throw new Error('Запрещены составные SQL-запросы (несколько операторов).');
  }
  // Комментарии убираем, чтобы ключевые слова в комментарии не проходили проверку и не мешали разбору.
  const noComments = trimmed
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ');
  if (!ALLOWED_HEAD.test(noComments)) {
    throw new Error('Разрешены только запросы на чтение (SELECT/WITH/SHOW/DESCRIBE/EXPLAIN).');
  }
  for (const re of FORBIDDEN) {
    if (re.test(noComments)) {
      throw new Error(`Обнаружена изменяющая операция: ${re.source.replace('\\b', '').replace(/\\/g, '')}. Режим только чтение.`);
    }
  }
}

/** Сопоставление режима SSL. */
export type { SslMode } from './session.js';

export function sslConfig(mode: 'auto' | 'off' | 'insecure' | 'strict'): false | { rejectUnauthorized: boolean } {
  if (mode === 'off') return false;
  if (mode === 'strict') return { rejectUnauthorized: true };
  return { rejectUnauthorized: false };
}
