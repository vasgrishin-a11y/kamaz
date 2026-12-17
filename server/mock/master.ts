/**
 * Мастер-данные демо-модели КАМАЗ.
 *
 * Генерируются детерминированно из фиксированного seed: изделия, многоуровневые спецификации,
 * заводы/цеха/склады, маршруты перемещений, календари.
 *
 * Это НЕ фактические данные КАМАЗ и не результат In.Plan — это воспроизводимая демо-модель,
 * согласованная между всеми пятью вкладками (см. docs/limitations.md).
 */

import type {
  BomComponent,
  BomVariant,
  Location,
  Material,
  MaterialKind,
  PlanningCalendar,
  TransportLane,
} from '../../shared/types.js';
import { makeRng, hash32 } from './prng.js';
import { buildCalendarDays } from './time.js';

export const SEED = 20261101;
export const HORIZON_START = '2026-11-01';
export const HORIZON_END = '2026-12-31';

// ── Пул наименований ────────────────────────────────────────────────────────

const PRODUCTS: { code: string; name: string }[] = [
  { code: '54901', name: 'КАМАЗ-54901 Седельный тягач' },
  { code: '5490NE', name: 'КАМАЗ-5490 NEO Седельный тягач' },
  { code: '6565', name: 'КАМАЗ-6565 Самосвал 6x4' },
  { code: '65206', name: 'КАМАЗ-65206 Самосвал 8x4' },
  { code: '4350', name: 'КАМАЗ-4350 Бортовой автомобиль' },
  { code: '6560', name: 'КАМАЗ-6560 Шасси' },
  { code: '54905', name: 'КАМАЗ-54905 Лесовоз' },
];

const ASSEMBLIES = [
  'Кабина', 'Рама', 'Двигатель', 'Коробка передач', 'Главная передача', 'Мост передний',
  'Мост задний', 'Колёсная сборка', 'Топливная система', 'Электрооборудование',
  'Тормозная система', 'Рулевое управление', 'Платформа', 'Кузов', 'Сцепление',
  'Карданная передача', 'Система охлаждения', 'Система смазки', 'Задняя подвеска',
  'Передняя подвеска', 'Фары и освещение', 'Приборная панель', 'Сиденья', 'Обивка кабины',
];

const SUBNODES = [
  'Блок цилиндров', 'Головка блока', 'Коленчатый вал', 'Маховик', 'Поршневая группа',
  'Вкладыш', 'Ремень привода', 'Шестерня', 'Вал', 'Подшипник', 'Обод колеса', 'Шина',
  'Диск колеса', 'Ступица', 'Тормозной барабан', 'Тормозная колодка', 'Ротор', 'Статор',
  'Генератор', 'Стартер', 'Аккумуляторная батарея', 'Радиатор', 'Термостат', 'Насос',
  'Фильтр воздушный', 'Фильтр масляный', 'Фильтр топливный', 'Топливный бак', 'Трубка',
  'Шланг', 'Жгут проводов', 'Лампа', 'Датчик', 'Реле', 'Предохранитель', 'Тормозной цилиндр',
  'Редуктор', 'Дифференциал', 'Полуось', 'Рессора', 'Амортизатор', 'Стойка', 'Рычаг',
  'Тяга рулевая', 'Балка', 'Кронштейн', 'Опора', 'Фланец', 'Крышка', 'Мост сборка',
];

const PARTS = [
  'Болт', 'Гайка', 'Втулка', 'Кольцо', 'Шайба', 'Прокладка', 'Сальник', 'Подшипник шариковый',
  'Подшипник роликовый', 'Ремень', 'Цепь', 'Звёздочка', 'Вал-шестерня', 'Клемма', 'Разъём',
  'Свеча', 'Форсунка', 'Насос топливный', 'Компрессор', 'Датчик давления',
  'Датчик температуры', 'Датчик положения', 'Блок управления', 'Тяга', 'Кронштейн крепления',
  'Опора резиновая', 'Рычаг подвески', 'Стойка амортизатора', 'Крыло', 'Дверь', 'Капот',
  'Бампер', 'Решётка', 'Зеркало', 'Стекло', 'Уплотнитель', 'Замок', 'Петля', 'Ручка',
  'Пистон', 'Цилидр гидравлический', 'Распредвал', 'Шатун', 'Поршень', 'Кольцо поршневое',
  'Масляный насос', 'Водяной насос', 'Топливный насос', 'Турбокомпрессор', 'Глушитель',
  'Трещотка', 'Натяжитель', 'Успокоитель', 'Поперечина', 'Стойка кабины', 'Ограничитель',
];

const PURCHASE_FAMILIES = [
  'Крепёж', 'Подшипники', 'Уплотнения', 'Фильтроэлементы', 'Электрика', 'Пневматика',
  'Гидравлика', 'Ремкомплекты', 'Автохимия', 'Шины и диски', 'Стёкла', 'Пластмассы',
  'Резинотехника', 'Металлопрокат', 'Кабина и оперение', 'Освещение', 'Инструмент',
  'Смазки', 'Краски', 'Запчасти двигателя', 'Запчасти КПП', 'Запчасти мостов', 'Запчасти тормозов',
];
const PURCHASE_QUALIFIERS = [
  'основной', 'усиленный', 'с покрытием', 'в сборе', 'ремонтный', 'высокой точности',
  'термостойкий', 'износостойкий', 'стандарт', 'прецизионный', 'с гальваникой', 'морозостойкий',
];
const RAW_MATERIALS = [
  'Сталь конструкционная', 'Сталь листовая', 'Чугун', 'Алюминий', 'Медь', 'Латунь',
  'Резина техническая', 'Пластик АБС', 'Полиэтилен', 'Масло моторное', 'Масло трансмиссионное',
  'Краска автомобильная', 'Стекло бронированное', 'Смазка', 'Охлаждающая жидкость',
  'Топливо дизельное', 'Герметик', 'Прокладка паронитовая', 'Провод медный', 'Лента изоляционная',
];

const UOMS: Record<MaterialKind, string> = {
  finished: 'шт',
  assembly: 'шт',
  semifinished: 'шт',
  component: 'шт',
  raw: 'кг',
  phantom: 'шт',
};

export interface MasterData {
  materials: Map<string, Material>;
  locations: Location[];
  products: BomVariant[];
  calendars: PlanningCalendar[];
  lanes: TransportLane[];
  holidays: Set<string>;
}

function material(code: string, name: string, kind: MaterialKind, phantom = false, purchase = false): Material {
  return { code, name, kind, uom: UOMS[kind], phantom, purchase, source: 'mock' };
}

/** Коды покупных позиций: PK-0001..PK-0800. */
function purchaseCode(i: number): string {
  return `PK-${String(i + 1).padStart(4, '0')}`;
}
function rawCode(i: number): string {
  return `MT-${String(i + 1).padStart(4, '0')}`;
}

export const PURCHASE_COUNT = 800;
export const RAW_COUNT = 300;

function purchaseName(i: number): string {
  const fam = PURCHASE_FAMILIES[i % PURCHASE_FAMILIES.length];
  const q = PURCHASE_QUALIFIERS[Math.floor(i / PURCHASE_FAMILIES.length) % PURCHASE_QUALIFIERS.length];
  return `${fam} ${q} (${String(i + 1).padStart(3, '0')})`;
}
function rawName(i: number): string {
  const base = RAW_MATERIALS[i % RAW_MATERIALS.length];
  const grade = Math.floor(i / RAW_MATERIALS.length) + 1;
  return `${base} ${grade > 1 ? `марка ${String.fromCharCode(64 + Math.min(grade, 26))}` : ''}`.trim();
}

// ── Локации ─────────────────────────────────────────────────────────────────

const PLANTS: Location[] = [
  { code: 'KAMZ', name: 'Камский автомобильный завод', type: 'plant', parentCode: null, region: 'Татарстан', source: 'mock' },
  { code: 'KAMZ-M', name: 'Металлургическое производство', type: 'plant', parentCode: 'KAMZ', region: 'Татарстан', source: 'mock' },
  { code: 'KAMZ-D', name: 'Производство двигателей', type: 'plant', parentCode: 'KAMZ', region: 'Татарстан', source: 'mock' },
  { code: 'KAMZ-K', name: 'Кузнечно-прессовое производство', type: 'plant', parentCode: 'KAMZ', region: 'Татарстан', source: 'mock' },
  { code: 'KAMZ-S', name: 'Сборочное производство', type: 'plant', parentCode: 'KAMZ', region: 'Татарстан', source: 'mock' },
  { code: 'KAMZ-R', name: 'Ремонтно-инструментальное производство', type: 'plant', parentCode: 'KAMZ', region: 'Татарстан', source: 'mock' },
];

const WAREHOUSES: Location[] = [
  { code: 'SKL-01', name: 'Центральный склад готовой продукции', type: 'warehouse', parentCode: 'KAMZ', region: 'Татарстан', source: 'mock' },
  { code: 'SKL-02', name: 'Склад агрегатов', type: 'warehouse', parentCode: 'KAMZ-S', region: 'Татарстан', source: 'mock' },
  { code: 'SKL-03', name: 'Склад кузовов и платформ', type: 'warehouse', parentCode: 'KAMZ-S', region: 'Татарстан', source: 'mock' },
  { code: 'SKL-04', name: 'Склад покупных комплектующих', type: 'warehouse', parentCode: 'KAMZ', region: 'Татарстан', source: 'mock' },
  { code: 'SKL-05', name: 'Склад двигателей', type: 'warehouse', parentCode: 'KAMZ-D', region: 'Татарстан', source: 'mock' },
  { code: 'SKL-06', name: 'Склад металла', type: 'warehouse', parentCode: 'KAMZ-M', region: 'Татарстан', source: 'mock' },
  { code: 'SKL-07', name: 'Склад шин и дисков', type: 'warehouse', parentCode: 'KAMZ', region: 'Татарстан', source: 'mock' },
  { code: 'SKL-08', name: 'Склад автохимии и расходных материалов', type: 'warehouse', parentCode: 'KAMZ', region: 'Татарстан', source: 'mock' },
];

const SHOPS: Location[] = [
  { code: 'CEH-01', name: 'Цех окончательной сборки', type: 'shop', parentCode: 'KAMZ-S', region: 'Татарстан', source: 'mock' },
  { code: 'CEH-02', name: 'Сборочный цех агрегатов', type: 'shop', parentCode: 'KAMZ-S', region: 'Татарстан', source: 'mock' },
  { code: 'CEH-03', name: 'Сварочный цех', type: 'shop', parentCode: 'KAMZ-S', region: 'Татарстан', source: 'mock' },
  { code: 'CEH-04', name: 'Кузнечный цех', type: 'shop', parentCode: 'KAMZ-K', region: 'Татарстан', source: 'mock' },
  { code: 'CEH-05', name: 'Литейный цех', type: 'shop', parentCode: 'KAMZ-M', region: 'Татарстан', source: 'mock' },
  { code: 'CEH-06', name: 'Цех механической обработки', type: 'shop', parentCode: 'KAMZ-M', region: 'Татарстан', source: 'mock' },
  { code: 'CEH-07', name: 'Термический цех', type: 'shop', parentCode: 'KAMZ-M', region: 'Татарстан', source: 'mock' },
  { code: 'CEH-08', name: 'Малярный цех', type: 'shop', parentCode: 'KAMZ-S', region: 'Татарстан', source: 'mock' },
  { code: 'CEH-09', name: 'Цех испытаний', type: 'shop', parentCode: 'KAMZ-S', region: 'Татарстан', source: 'mock' },
  { code: 'CEH-10', name: 'Цех двигателей', type: 'shop', parentCode: 'KAMZ-D', region: 'Татарстан', source: 'mock' },
  { code: 'CEH-11', name: 'Цех коробок передач', type: 'shop', parentCode: 'KAMZ-D', region: 'Татарстан', source: 'mock' },
  { code: 'CEH-12', name: 'Складской цех комплектации', type: 'shop', parentCode: 'KAMZ-S', region: 'Татарстан', source: 'mock' },
];

// ── Спецификации ────────────────────────────────────────────────────────────

function buildProductBom(
  product: { code: string; name: string },
  variantIndex: number,
  materials: Map<string, Material>,
): BomVariant {
  const rng = makeRng(SEED + variantIndex * 7919 + hash32(product.code));
  const components: BomComponent[] = [];

  const register = (code: string, name: string, kind: MaterialKind, phantom = false, purchase = false) => {
    if (!materials.has(code)) materials.set(code, material(code, name, kind, phantom, purchase));
  };

  // Изделие как материал
  register(product.code, product.name, 'finished');

  const assemblies = rng.shuffle(ASSEMBLIES).slice(0, 10);
  const usedPurchase = new Set<number>();
  const usedRaw = new Set<number>();

  const nextPurchase = (): number => {
    let i = rng.int(0, PURCHASE_COUNT - 1);
    let guard = 0;
    while (usedPurchase.has(i) && guard++ < PURCHASE_COUNT) i = (i + 1) % PURCHASE_COUNT;
    usedPurchase.add(i);
    return i;
  };
  const nextRaw = (): number => {
    let i = rng.int(0, RAW_COUNT - 1);
    let guard = 0;
    while (usedRaw.has(i) && guard++ < RAW_COUNT) i = (i + 1) % RAW_COUNT;
    usedRaw.add(i);
    return i;
  };

  const addComponent = (
    parentCode: string,
    componentCode: string,
    componentName: string,
    qtyPer: number,
    kind: MaterialKind,
    phantom: boolean,
    offsetMin: number,
    operationName: string,
  ) => {
    register(componentCode, componentName, kind, phantom, kind === 'component' || kind === 'raw');
    components.push({
      parentCode,
      componentCode,
      componentName,
      qtyPer,
      uom: UOMS[kind],
      phantom,
      operationCode: operationName,
      operationName,
      offsetMin,
      alternativeGroup: null,
      source: 'mock',
    });
  };

  // Уровень 1: агрегаты
  assemblies.forEach((asmName, ai) => {
    const asmCode = `ASM-${product.code}-${String(ai + 1).padStart(2, '0')}`;
    const qty = asmName === 'Колёсная сборка' ? 6 : asmName === 'Мост передний' ? 2 : 1;
    addComponent(product.code, asmCode, asmName, qty, 'assembly', false, 6 * 1440, 'Сборка агрегата');

    // Уровень 2: узлы
    const subCount = rng.int(2, 4);
    const subs = rng.shuffle(SUBNODES).slice(0, subCount);
    subs.forEach((subName, si) => {
      const subCode = `UZ-${asmCode}-${String(si + 1).padStart(2, '0')}`;
      const subQty = rng.int(1, 3);
      addComponent(asmCode, subCode, subName, subQty, 'semifinished', rng.chance(0.04), 4 * 1440, 'Изготовление узла');

      // Уровень 3: детали
      const partCount = rng.int(1, 3);
      const parts = rng.shuffle(PARTS).slice(0, partCount);
      parts.forEach((partName, pi) => {
        const partCode = `DT-${subCode}-${String(pi + 1).padStart(2, '0')}`;
        const partQty = rng.int(1, 4);
        addComponent(subCode, partCode, partName, partQty, 'component', rng.chance(0.02), 2 * 1440, 'Изготовление детали');

        // Уровень 4: покупная комплектация
        const purIdx = nextPurchase();
        const purCode = purchaseCode(purIdx);
        const purQty = rng.int(1, 5);
        addComponent(partCode, purCode, purchaseName(purIdx), purQty, 'component', false, 1440, 'Комплектация');

        // Уровень 5: сырьё
        const rawIdx = nextRaw();
        const rc = rawCode(rawIdx);
        addComponent(purCode, rc, rawName(rawIdx), +(purQty * (0.2 + rng.next() * 0.6)).toFixed(2), 'raw', false, 2 * 1440, 'Заготовка');
      });
    });
  });

  // Фантомный узел-«передел»: участвует в раскрытии BOM, но не является
  // отдельным физическим производственным заказом (см. docs/business-rules.md).
  addComponent(product.code, `PH-${product.code}-01`, 'Фантомный передел «Контроль сборки»', 1, 'phantom', true, 1440, 'Контроль');

  return {
    productCode: product.code,
    productName: product.name,
    variantCode: `V${variantIndex + 1}`,
    components,
    source: 'mock',
  };
}

// ── Маршруты ────────────────────────────────────────────────────────────────

function buildLanes(locations: Location[]): TransportLane[] {
  const rng = makeRng(SEED + 4242);
  const lanes: TransportLane[] = [];
  const plants = locations.filter((l) => l.type === 'plant');
  const whs = locations.filter((l) => l.type === 'warehouse');
  let id = 0;
  const push = (from: string, to: string, confirmed: boolean, durationMin: number, mode: string) => {
    lanes.push({
      id: `LN-${String(++id).padStart(3, '0')}`,
      fromCode: from,
      toCode: to,
      materialCode: null,
      quantity: null,
      uom: null,
      durationMin,
      mode,
      confirmed,
      source: 'mock',
    });
  };
  for (const w of whs) {
    const parent = w.parentCode && plants.find((p) => p.code === w.parentCode) ? w.parentCode : 'KAMZ';
    push(parent, w.code, true, 1440, 'автомобиль');
    push(w.code, parent, true, 1440, 'автомобиль');
  }
  // межзаводские перемещения
  const pairs: [string, string][] = [
    ['KAMZ-M', 'KAMZ-K'], ['KAMZ-K', 'KAMZ-M'], ['KAMZ-K', 'KAMZ-S'], ['KAMZ-D', 'KAMZ-S'],
    ['KAMZ-S', 'KAMZ'], ['KAMZ', 'SKL-01'], ['KAMZ-M', 'KAMZ-D'], ['KAMZ-D', 'KAMZ-S'],
  ];
  for (const [a, b] of pairs) push(a, b, true, 1440, 'автомобиль');
  // несколько предполагаемых (вычисленных) связей — для демонстрации стиля «пунктир»
  const dashed: [string, string][] = [['SKL-04', 'CEH-12'], ['SKL-07', 'CEH-02'], ['SKL-05', 'CEH-10'], ['SKL-06', 'CEH-05']];
  for (const [a, b] of dashed) push(a, b, false, 1440, 'автомобиль');
  // одно нарушение качества:  lane без длительности
  lanes.push({
    id: `LN-${String(++id).padStart(3, '0')}`,
    fromCode: 'KAMZ-R',
    toCode: 'CEH-09',
    materialCode: null,
    quantity: null,
    uom: null,
    durationMin: null,
    mode: 'автомобиль',
    confirmed: false,
    source: 'mock',
  });
  void rng;
  return lanes;
}

// ── Сборка мастер-данных ───────────────────────────────────────────────────

let cached: MasterData | null = null;

export function getMaster(): MasterData {
  if (cached) return cached;
  const materials = new Map<string, Material>();
  const products = PRODUCTS.map((p, i) => buildProductBom(p, i, materials));
  const locations = [...PLANTS, ...WAREHOUSES, ...SHOPS];

  const holidays = new Set<string>(); // праздники Татарстана не загружены — см. docs/limitations.md
  const calendars: PlanningCalendar[] = [
    {
      code: 'W8',
      name: 'W8 — календарь 7/7 (все дни рабочие)',
      days: buildCalendarDays('W8', HORIZON_START, HORIZON_END, holidays),
      dayStartMinute: 420,
      confirmed: true,
      note: 'Рабочие окна непрерывны, граница производственных суток 07:00–06:59.',
    },
    {
      code: 'D5',
      name: 'D5 — календарь 5/2 (пн–пт)',
      days: buildCalendarDays('D5', HORIZON_START, HORIZON_END, holidays),
      dayStartMinute: 420,
      confirmed: true,
      note: 'Выходные — суббота и воскресенье. Окна: пн 07:00 → сб 07:00.',
    },
    {
      code: 'TAT',
      name: 'Татарстан — производственный календарь',
      days: buildCalendarDays('TAT', HORIZON_START, HORIZON_END, holidays),
      dayStartMinute: 420,
      confirmed: false,
      note:
        'Праздничные дни Татарстана не загружены: календарь совпадает с 5/2 и не подтверждён. ' +
        'Не объявлять его полным производственным календарём региона.',
    },
  ];

  cached = {
    materials,
    locations,
    products,
    calendars,
    lanes: buildLanes(locations),
    holidays,
  };
  return cached;
}
