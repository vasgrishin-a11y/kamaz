/**
 * Диагностика подключений к PostgreSQL и ClickHouse In.Plan из командной строки.
 *
 * Запуск:   npm run db:probe
 * Поведение:
 *   - параметры берутся из .env (опционально) и/или спрашиваются интерактивно;
 *   - пароль вводится без отображения символов и нигде не сохраняется;
 *   - выполняются только запросы на чтение (SELECT / information_schema / system.tables / DESCRIBE);
 *   - результат пишется в db-probe-result.json — без паролей и секретов.
 *
 * Флаги:
 *   --no-env         не читать .env, спросить все параметры интерактивно;
 *   --prompt-password спросить пароль даже если он есть в окружении;
 *   --out <path>     путь к файлу отчёта (по умолчанию ./db-probe-result.json).
 */

import 'dotenv/config';
import readline from 'node:readline';
import { writeFile } from 'node:fs/promises';
import { config } from '../server/config.js';
import { pgPoolFromSession } from '../server/db/session.js';
import { runClickHouseDiagnostics, runPostgresDiagnostics } from '../server/db/diagnostics.js';
import { chConnectionFromConfig } from '../server/db/clickhouse.js';

/**
 * Ввод пароля без отображения символов.
 * На TTY эхо подавляется; при вводе из пайпа символы и так не отображаются.
 */
const isTTY = Boolean(process.stdin.isTTY);

/** Пайп/перенаправление: читаем все строки заранее, чтобы не зависеть от эхо терминала. */
let pipedLines: string[] | null = null;
async function preloadPiped(): Promise<void> {
  if (isTTY) return;
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  pipedLines = Buffer.concat(chunks)
    .toString('utf8')
    .split('\n')
    .map((x) => x.replace(/\r$/, '').trim());
}

function takePiped(): string {
  if (!pipedLines) return '';
  return pipedLines.shift() ?? '';
}

let rl: readline.Interface | null = null;
function getRl(): readline.Interface {
  if (!rl) rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  return rl;
}

function readLine(question: string): Promise<string> {
  if (pipedLines) return Promise.resolve(takePiped());
  process.stdout.write(`${question}: `);
  const iface = getRl();
  return new Promise((resolve) => {
    iface.question('', (answer) => {
      process.stdout.write('\n');
      resolve(answer.trim());
    });
  });
}

function readHidden(question: string): Promise<string> {
  if (pipedLines) {
    const v = takePiped();
    process.stdout.write(`${question} [скрыто]\n`);
    return Promise.resolve(v);
  }
  process.stdout.write(`${question} `);
  const iface = getRl();
  return new Promise((resolve) => {
    const writable = iface as unknown as { _writeToOutput: (s: string) => void };
    const original = writable._writeToOutput;
    // глушим эхо полностью; пароль не должен отображаться
    writable._writeToOutput = () => undefined;
    iface.question('', (answer) => {
      writable._writeToOutput = original;
      process.stdout.write('\n');
      resolve(answer.trim());
    });
  });
}

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const optValue = (name: string, dflt: string) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};

interface ProbeSettings {
  scenarioId: number;
  pg: {
    host: string;
    port: number;
    database: string;
    schema: string;
    user: string;
    password: string;
    ssl: 'auto' | 'off' | 'insecure' | 'strict';
    metaDatabase: string;
    processingDatabase: string;
  };
  ch: {
    url: string;
    user: string;
    password: string;
    database: string;
  };
}

function stripSecrets(s: ProbeSettings) {
  return {
    scenarioId: s.scenarioId,
    pg: { ...s.pg, password: s.pg.password ? '[hidden]' : '' },
    ch: { ...s.ch, password: s.ch.password ? '[hidden]' : '' },
  };
}

async function collectSettings(): Promise<ProbeSettings> {
  const noEnv = flag('--no-env');
  const askPassword = flag('--prompt-password') || noEnv;
  const ask = async (label: string, current: string) => {
    const v = await readLine(`${label} [${current}]: `);
    return v || current;
  };
  const pgHost = await ask('PostgreSQL host', config.pg.host);
  const pgPort = await ask('PostgreSQL port', String(config.pg.port));
  const pgDatabase = await ask('PostgreSQL database', config.pg.database);
  const pgSchema = await ask('PostgreSQL schema (public_NNNN)', config.pg.schema);
  const pgUser = await ask('PostgreSQL user', config.pg.user);
  const pgPassword = askPassword || !config.pg.password
    ? await readHidden('PostgreSQL password (ввод скрыт): ')
    : config.pg.password;
  const pgSsl = await ask('PostgreSQL ssl (auto|off|insecure|strict)', config.pg.ssl);
  const pgMeta = await ask('PostgreSQL metadata database', config.pg.metaDatabase);
  const pgProcessing = await ask('PostgreSQL processing database', config.pg.processingDatabase);
  const scenarioId = Number(await ask('Scenario id', String(config.scenarioId)));
  const chUrl = await ask('ClickHouse URL', config.ch.url);
  const chUser = await ask('ClickHouse user', config.ch.user);
  const chPassword = askPassword || !config.ch.password
    ? await readHidden('ClickHouse password (ввод скрыт): ')
    : config.ch.password;
  const chDatabase = await ask('ClickHouse database', config.ch.database);
  void noEnv;
  return {
    scenarioId,
    pg: {
      host: pgHost,
      port: Number(pgPort) || 5432,
      database: pgDatabase,
      schema: pgSchema,
      user: pgUser,
      password: pgPassword,
      ssl: (['auto', 'off', 'insecure', 'strict'].includes(pgSsl) ? pgSsl : 'off') as ProbeSettings['pg']['ssl'],
      metaDatabase: pgMeta,
      processingDatabase: pgProcessing,
    },
    ch: { url: chUrl, user: chUser, password: chPassword, database: chDatabase },
  };
}

function printPostgres(r: Awaited<ReturnType<typeof runPostgresDiagnostics>>) {
  console.log(`\n[${r.ok ? 'OK  ' : 'FAIL'}] PostgreSQL — ${r.message}`);
  if (!r.ok) return;
  console.log(`      версия: ${r.version ?? '—'}, база: ${r.database ?? '—'}`);
  console.log(`      схема ${r.schemaRequested}: ${r.schemaExists ? 'есть' : 'НЕТ'}; кандидаты: ${(r.schemas ?? []).join(', ') || '—'}`);
  const tables = r.tables ?? [];
  console.log(`      таблиц в схеме (детально): ${tables.length}`);
  for (const t of tables) {
    console.log(`        ${t.name}: строк ${t.rows ?? '—'}, ключ [${t.primaryKey.join(',') || '—'}], колонок ${t.columns.length}`);
  }
  console.log(`      SNP вход: ${(r.snpInTables ?? []).join(', ') || '—'}`);
  console.log(`      SNP выход: ${(r.snpOutTables ?? []).join(', ') || '—'}`);
  console.log(`      позаказная прослеживаемость: ${(r.traceabilityTables ?? []).join(', ') || '—'}`);
  console.log(`      ключевые колонки: ${(r.keyColumns ?? []).map((k) => `${k.table}.${k.column}`).join(', ') || '—'}`);
  console.log(`      метаданные (${config.pg.metaDatabase}): ${r.metadataDatabase?.message ?? '—'}`);
  if (r.metadataDatabase?.scenarios?.length) {
    console.log(`        версии: ${r.metadataDatabase.scenarios.map((s) => `${s.id} ${s.name}`).join(' | ')}`);
  }
  console.log(`      история запусков (${config.pg.processingDatabase}): ${r.processingDatabase?.message ?? '—'}`);
  if (r.processingDatabase?.tables?.length) {
    console.log(`        таблицы: ${r.processingDatabase.tables.join(', ')}`);
  }
}

function printClickHouse(r: Awaited<ReturnType<typeof runClickHouseDiagnostics>>) {
  console.log(`\n[${r.ok ? 'OK  ' : 'FAIL'}] ClickHouse — ${r.message}`);
  if (!r.ok) return;
  console.log(`      версия: ${r.version ?? '—'}, базы: ${(r.databases ?? []).join(', ') || '—'}`);
  console.log(`      база ${r.database}: ${r.databaseExists ? 'есть' : 'НЕТ'}`);
  for (const t of r.tables ?? []) {
    console.log(
      `        ${t.name}: строк ${t.rows ?? '—'}, движок ${t.engine}, колонок ${t.columns.length}${t.replacing ? ' (ReplacingMergeTree — нужен FINAL/ARG_MAX)' : ''}`,
    );
  }
  console.log(`      ключевые колонки: ${(r.keyColumns ?? []).map((k) => `${k.table}.${k.column}`).join(', ') || '—'}`);
  console.log(`      ReplacingMergeTree: ${(r.replacingMergeTables ?? []).join(', ') || '—'}`);
}

async function main() {
  console.log('=== Диагностика подключений КАМАЗ-дашборда ===');
  await preloadPiped();
  const settings = await collectSettings();
  console.log(`\nПараметры: PG=${settings.pg.user}@${settings.pg.host}:${settings.pg.port}/${settings.pg.database} schema=${settings.pg.schema} CH=${settings.ch.url}/${settings.ch.database}`);

  const pool = pgPoolFromSession({
    host: settings.pg.host,
    port: settings.pg.port,
    database: settings.pg.database,
    schema: settings.pg.schema,
    user: settings.pg.user,
    password: settings.pg.password,
    ssl: settings.pg.ssl,
    metaDatabase: settings.pg.metaDatabase,
    processingDatabase: settings.pg.processingDatabase,
  });
  const ch = chConnectionFromConfig();
  ch.url = settings.ch.url;
  ch.user = settings.ch.user;
  ch.password = settings.ch.password;
  ch.database = settings.ch.database;

  let pgReport: Awaited<ReturnType<typeof runPostgresDiagnostics>>;
  let chReport: Awaited<ReturnType<typeof runClickHouseDiagnostics>>;
  try {
    [pgReport, chReport] = await Promise.all([
      runPostgresDiagnostics(pool, {
        host: settings.pg.host,
        port: settings.pg.port,
        user: settings.pg.user,
        password: settings.pg.password,
        database: settings.pg.database,
      }, { schema: settings.pg.schema, detailed: true }),
      runClickHouseDiagnostics({ url: settings.ch.url, user: settings.ch.user, password: settings.ch.password, database: settings.ch.database, detailed: true }),
    ]);
  } finally {
    await pool.end().catch(() => undefined);
  }

  printPostgres(pgReport);
  printClickHouse(chReport);

  const report = {
    generatedAt: new Date().toISOString(),
    settings: stripSecrets(settings),
    postgres: pgReport,
    clickhouse: chReport,
  };
  const outPath = optValue('--out', 'db-probe-result.json');
  await writeFile(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(`\nОтчёт записан: ${outPath} (без паролей)`);
}

main().catch((e) => {
  console.error('Диагностика завершилась ошибкой:', e);
  process.exit(1);
});
