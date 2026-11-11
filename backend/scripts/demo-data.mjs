// Demo data for the CRM: fills a running backend through its own API, so every debt, stock
// movement, status and notification is produced by the real business logic.
//
//   node scripts/demo-data.mjs            (backend at http://localhost:4100)
//   API_URL=http://localhost:4199/api/v1 node scripts/demo-data.mjs
//
// The API always stamps "now", so the script simulates ~60 past days one after another and
// writes down the clock window of each simulated day to scripts/demo-data-windows.json.
// `scripts/demo-data-backdate.mjs` then moves every row created inside a window onto its day.

import { writeFileSync } from 'node:fs';

const API = process.env.API_URL ?? 'http://localhost:4100/api/v1';
const DAYS = Number(process.env.DEMO_DAYS ?? 60);

// --- deterministic random, so a rerun produces the same story -----------------------------
let seed = 20261110;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const chance = (p) => rnd() < p;
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (list) => list[Math.floor(rnd() * list.length)];
const round = (x, step) => Math.round(x / step) * step;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- API -----------------------------------------------------------------------------------
async function login(loginName, password) {
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ login: loginName, password }),
  });
  if (!res.ok) throw new Error(`login ${loginName}: ${res.status} ${await res.text()}`);
  return (await res.json()).accessToken;
}

let token;
async function call(method, path, body, as = token) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${as}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}
const get = (p) => call('GET', p);
const post = (p, b, as) => call('POST', p, b, as);

// --- reference data ------------------------------------------------------------------------
const REGIONS = ['Ташкент', 'Самарканд', 'Фергана', 'Бухара'];

const MANAGERS = [
  { login: 'manager1', fullName: 'Бахтиёр Каримов', phone: '+998 90 111 22 33', regions: ['Ташкент'] },
  { login: 'manager2', fullName: 'Дилноза Юсупова', phone: '+998 91 222 33 44', regions: ['Самарканд', 'Бухара'] },
  { login: 'manager3', fullName: 'Шохрух Рахимов', phone: '+998 93 333 44 55', regions: ['Фергана', 'Ташкент'] },
];

// payer: how quickly they pay (share of debt paid per visit, chance per day); limit in сум or null
const CLIENTS = [
  { name: 'ООО «Бетон Сервис Ташкент»', type: 'CONCRETE_PLANT', region: 'Ташкент', contact: 'Алишер Усманов', payer: 'good', limit: 150_000_000, size: 'big' },
  { name: 'ООО «Ташкент Курилиш Инвест»', type: 'CONSTRUCTION', region: 'Ташкент', contact: 'Рустам Ахмедов', payer: 'slow', limit: 80_000_000, size: 'mid' },
  { name: 'ЧП «Достон Савдо»', type: 'DEALER', region: 'Ташкент', contact: 'Достон Холматов', payer: 'good', limit: null, size: 'mid' },
  { name: 'ООО «Самарканд ЖБИ»', type: 'PRECAST_PLANT', region: 'Самарканд', contact: 'Фарход Назаров', payer: 'good', limit: 120_000_000, size: 'big' },
  { name: 'ООО «Мега Строй Самарканд»', type: 'CONSTRUCTION', region: 'Самарканд', contact: 'Жасур Тошев', payer: 'bad', limit: 40_000_000, size: 'mid' },
  { name: 'ЧП «Фаррух Цемент»', type: 'DEALER', region: 'Фергана', contact: 'Фаррух Мирзаев', payer: 'good', limit: null, size: 'small' },
  { name: 'ООО «Фергана Бетон»', type: 'CONCRETE_PLANT', region: 'Фергана', contact: 'Ойбек Салимов', payer: 'slow', limit: 90_000_000, size: 'big' },
  { name: 'ООО «Бухоро Курилиш»', type: 'CONSTRUCTION', region: 'Бухара', contact: 'Нодира Абдуллаева', payer: 'slow', limit: 50_000_000, size: 'mid' },
  { name: 'ЧП «Нодир Стройматериалы»', type: 'DEALER', region: 'Ташкент', contact: 'Нодир Исмоилов', payer: 'good', limit: null, size: 'small' },
  { name: 'ООО «Чирчик ЖБК»', type: 'PRECAST_PLANT', region: 'Ташкент', contact: 'Санжар Юлдашев', payer: 'good', limit: 100_000_000, size: 'big' },
  { name: 'ООО «Голден Хаус Девелопмент»', type: 'CONSTRUCTION', region: 'Ташкент', contact: 'Тимур Каримов', payer: 'bad', limit: 30_000_000, size: 'mid' },
  { name: 'ЧП «Шерзод Бизнес»', type: 'DEALER', region: 'Бухара', contact: 'Шерзод Раджабов', payer: 'good', limit: null, size: 'small' },
  { name: 'ООО «Ангрен Бетон»', type: 'CONCRETE_PLANT', region: 'Ташкент', contact: 'Бобур Эргашев', payer: 'slow', limit: 70_000_000, size: 'mid' },
  { name: 'ООО «Экспорт Трейд Групп»', type: 'EXCHANGE', region: 'Ташкент', contact: 'Акмал Валиев', payer: 'good', limit: 200_000_000, size: 'big' },
  { name: 'ООО «Навбахор Строй»', type: 'CONSTRUCTION', region: 'Самарканд', contact: 'Гулноза Хасанова', payer: 'slow', limit: 35_000_000, size: 'small' },
];

const NEW_PRODUCTS = [
  { sku: 'BAG-400', name: 'М400 в мешках 50 кг', unit: 'мешок', kind: 'FINISHED', category: 'Цемент', prices: [21_000, 22_000] },
  { sku: 'SR-400', name: 'ССПЦ 400 сульфатостойкий', unit: 'тонна', kind: 'FINISHED', category: 'Цемент', prices: [440_000, 460_000] },
  { sku: 'RAW-CLK', name: 'Клинкер', unit: 'тонна', kind: 'RAW', category: 'Сырьё' },
  { sku: 'RAW-GYP', name: 'Гипс', unit: 'тонна', kind: 'RAW', category: 'Сырьё' },
  { sku: 'RAW-BAG', name: 'Мешки бумажные', unit: 'штука', kind: 'RAW', category: 'Сырьё' },
];

const SUPPLIERS = [
  { name: 'ООО «Клинкер Трейд»', supplies: 'клинкер', inn: '305112233', phone: '+998 71 200 10 10', sku: 'RAW-CLK', qty: [300, 800], price: 310_000, every: 6 },
  { name: 'ООО «Гипс Азия»', supplies: 'гипс', inn: '306223344', phone: '+998 71 200 20 20', sku: 'RAW-GYP', qty: [40, 120], price: 180_000, every: 12 },
  { name: 'ЧП «Пакет Плюс»', supplies: 'мешки бумажные', inn: '307334455', phone: '+998 90 300 30 30', sku: 'RAW-BAG', qty: [10_000, 30_000], price: 1_400, every: 15 },
  { name: 'АО «Энергосбыт»', supplies: 'электроэнергия', inn: '200445566', phone: '+998 71 239 00 00', sku: null, every: 30 },
];

const EXPENSES = [
  { category: 'Зарплата', amount: [180_000_000, 195_000_000], method: 'TRANSFER', day: 5 },
  { category: 'Топливо', amount: [8_000_000, 15_000_000], method: 'CASH', every: 7 },
  { category: 'Ремонт оборудования', amount: [3_000_000, 25_000_000], method: 'TRANSFER', every: 13 },
  { category: 'Налоги', amount: [60_000_000, 75_000_000], method: 'TRANSFER', day: 20 },
  { category: 'Аренда спецтехники', amount: [12_000_000, 18_000_000], method: 'TRANSFER', every: 15 },
  { category: 'Хозрасходы', amount: [500_000, 2_500_000], method: 'CASH', every: 5 },
];

const PLATES = () => `${pick(['01', '10', '30', '40', '80'])} ${pick('ABCDEHKMOPTX')} ${int(100, 999)} ${pick(['AA', 'BA', 'CA', 'DA', 'EA'])}`;
const DRIVERS = ['Анвар', 'Бекзод', 'Улугбек', 'Азиз', 'Жамшид', 'Сардор', 'Отабек', 'Ильхом', 'Мурод', 'Кахрамон'];
const inn = () => String(int(300_000_000, 309_999_999));

// --- simulation ----------------------------------------------------------------------------
const windows = [];
const ref = { regions: {}, users: {}, products: {}, warehouses: {}, clients: [] };
const orders = []; // { id, items: [{id, quantity, shipped, price}], client, le, status, createdDay }

function warehouseFor(client) {
  return client.region === 'Самарканд' || client.region === 'Бухара' ? ref.warehouses.sam : ref.warehouses.main;
}

async function setup() {
  token = await login('admin', process.env.ADMIN_PASSWORD ?? 'admin12345');

  for (const r of await get('/regions')) ref.regions[r.name] = r.id;
  for (const name of REGIONS) if (!ref.regions[name]) ref.regions[name] = (await post('/regions', { name })).id;

  const roles = Object.fromEntries((await get('/roles')).map((r) => [r.name, r.id]));
  const users = Object.fromEntries((await get('/users')).map((u) => [u.login, u]));
  for (const m of MANAGERS) {
    ref.users[m.login] =
      users[m.login]?.id ??
      (await post('/users', { fullName: m.fullName, login: m.login, password: `${m.login}12345`, phone: m.phone, regionId: ref.regions[m.regions[0]], roleId: roles['Менеджер'] })).id;
  }
  if (!users.weigher && roles['Оператор весов']) {
    await post('/users', { fullName: 'Улугбек Назаров', login: 'weigher', password: 'weigher12345', regionId: ref.regions['Ташкент'], roleId: roles['Оператор весов'] });
  }

  const products = await get('/products');
  const bySku = Object.fromEntries(products.map((p) => [p.sku, p]));
  ref.products.m500 = bySku['001'] ?? products.find((p) => p.name === 'M500');
  ref.products.m400 = bySku['002'] ?? products.find((p) => p.name === 'М400');
  for (const p of NEW_PRODUCTS) {
    let product = bySku[p.sku];
    if (!product) {
      product = await post('/products', { sku: p.sku, name: p.name, unit: p.unit, kind: p.kind, category: p.category });
      if (p.prices) await post(`/products/${product.id}/prices`, { price: p.prices[0] });
    }
    ref.products[p.sku] = product;
  }

  const warehouses = await get('/warehouses');
  ref.warehouses.main = warehouses.find((w) => w.name === 'Склад 1') ?? (await post('/warehouses', { name: 'Склад 1', regionId: ref.regions['Ташкент'] }));
  ref.warehouses.sam =
    warehouses.find((w) => w.name === 'Склад Самарканд') ?? (await post('/warehouses', { name: 'Склад Самарканд', regionId: ref.regions['Самарканд'], address: 'Самарканд, промзона' }));

  const initial = [
    [ref.warehouses.main, ref.products.m500, 2500],
    [ref.warehouses.main, ref.products.m400, 3500],
    [ref.warehouses.main, ref.products['BAG-400'], 60_000],
    [ref.warehouses.main, ref.products['SR-400'], 900],
    [ref.warehouses.sam, ref.products.m500, 1200],
    [ref.warehouses.sam, ref.products.m400, 1800],
    [ref.warehouses.sam, ref.products['BAG-400'], 25_000],
    [ref.warehouses.sam, ref.products['SR-400'], 400],
    [ref.warehouses.main, ref.products['RAW-CLK'], 1500],
    [ref.warehouses.main, ref.products['RAW-GYP'], 150],
    [ref.warehouses.main, ref.products['RAW-BAG'], 40_000],
  ];
  for (const [w, p, quantity] of initial) {
    await post('/stock-adjustments', { warehouseId: w.id, productId: p.id, type: 'RECEIPT', quantity, comment: 'Остаток на начало (демо)' });
  }

  const existing = Object.fromEntries((await get('/clients')).map((c) => [c.name, c]));
  for (const c of CLIENTS) {
    const manager = MANAGERS.find((m) => m.regions.includes(c.region)) ?? MANAGERS[0];
    const client =
      existing[c.name] ??
      (await post('/clients', {
        name: c.name,
        regionId: ref.regions[c.region],
        assignedManagerId: ref.users[manager.login],
        clientType: c.type,
        contactPerson: c.contact,
        phone: `+998 9${int(0, 9)} ${int(100, 999)} ${int(10, 99)} ${int(10, 99)}`,
      }));
    const les = await get(`/clients/${client.id}/legal-entities`);
    const le =
      les[0] ??
      (await post(`/clients/${client.id}/legal-entities`, {
        name: c.name,
        inn: inn(),
        legalAddress: `${c.region}, ул. ${pick(['Амира Темура', 'Навои', 'Бабура', 'Мустакиллик', 'Шота Руставели'])}, ${int(1, 120)}`,
        bank: pick(['АКБ «Капиталбанк»', 'АО «Узпромстройбанк»', 'АКБ «Ипак Йули»', 'АО «Асакабанк»']),
        bankAccount: `2020 8000 ${int(1000, 9999)} ${int(1000, 9999)} ${int(1000, 9999)}`,
        mfo: String(int(10_000, 99_999)).padStart(5, '0'),
        contractNumber: `Д-${int(100, 999)}/26`,
        contractDate: '2026-01-15',
      }));
    if (c.limit) await post(`/legal-entities/${le.id}/credit-limits`, { amount: c.limit, comment: 'Лимит по договору (демо)' });
    if (c.type !== 'EXCHANGE' && chance(0.6)) {
      await post('/outlets', {
        clientId: client.id,
        legalEntityId: le.id,
        regionId: ref.regions[c.region],
        name: c.type === 'DEALER' ? `Магазин ${c.contact.split(' ')[0]}а` : `Объект ${pick(['№1', '«Центр»', '«Север»', '«Ракат»'])}`,
        address: `${c.region}, ${pick(['махалля Ширин', 'массив Юнусабад', 'улица Фуркат', 'промзона'])}`,
        contactPerson: c.contact,
        deliveryAddress: `${c.region}, склад клиента`,
      });
    }
    ref.clients.push({ ...c, id: client.id, le: le.id, debt: 0 });
  }
}

const SIZE = { small: [15, 40], mid: [30, 80], big: [60, 160] };

async function newOrder(day, { confirm = true } = {}) {
  const weights = ref.clients.map((c) => (c.size === 'big' ? 3 : c.size === 'mid' ? 2 : 1));
  let x = rnd() * weights.reduce((a, b) => a + b, 0);
  const client = ref.clients[weights.findIndex((w) => (x -= w) < 0)];
  const items = [];
  const bag = client.type === 'DEALER' && chance(0.6);
  if (bag) items.push({ productId: ref.products['BAG-400'].id, quantity: round(int(400, 2400), 50) });
  else {
    const [a, b] = SIZE[client.size];
    const main = client.type === 'PRECAST_PLANT' || client.type === 'CONCRETE_PLANT' ? ref.products.m500 : pick([ref.products.m400, ref.products.m500]);
    items.push({ productId: main.id, quantity: round(int(a, b), 5) });
    if (chance(0.2)) items.push({ productId: ref.products['SR-400'].id, quantity: round(int(10, 40), 5) });
  }
  const order = await post('/orders', {
    clientId: client.id,
    legalEntityId: client.le,
    warehouseId: warehouseFor(client).id,
    packaging: bag ? 'BAG' : 'BULK',
    comment: chance(0.3) ? pick(['Срочно', 'Доставка на объект', 'Самовывоз', 'Созвониться перед отгрузкой']) : undefined,
    items,
  });
  const rec = { id: order.id, client, status: order.status, createdDay: day, items: order.items.map((i) => ({ id: i.id, quantity: Number(i.quantity), shipped: 0, price: Number(i.price) })) };
  orders.push(rec);
  if (confirm) rec.status = (await post(`/orders/${order.id}/confirm`, {})).status;
  return rec;
}

async function ship(order, share) {
  const items = order.items
    .map((i) => {
      const left = i.quantity - i.shipped;
      const q = share >= 1 ? left : Math.min(left, round(i.quantity * share, i.quantity >= 1000 ? 50 : 5));
      return { orderItemId: i.id, quantity: q };
    })
    .filter((i) => i.quantity > 0);
  if (!items.length) return;
  await post(`/orders/${order.id}/shipments`, { items, vehicleNumber: PLATES(), driverName: pick(DRIVERS), driverPhone: `+998 9${int(0, 9)} ${int(100, 999)} ${int(10, 99)} ${int(10, 99)}` });
  for (const s of items) {
    const it = order.items.find((i) => i.id === s.orderItemId);
    it.shipped += s.quantity;
    order.client.debt += s.quantity * it.price;
  }
  order.status = order.items.every((i) => i.shipped >= i.quantity) ? 'CLOSED' : 'PARTIALLY_SHIPPED';
}

async function simulateDay(d, date) {
  // once-per-period events run even on Sundays' neighbours: each fires on the first day it is due
  if (d >= 30 && !flags.accrual1) { flags.accrual1 = true; await accrue(); }
  if (d >= DAYS - 1 && !flags.accrual2) { flags.accrual2 = true; await accrue(); }
  if (d >= 45 && !flags.bonusUse) {
    flags.bonusUse = true;
    const c = ref.clients.find((x) => x.size === 'big');
    await post('/bonus-operations', { clientId: c.id, legalEntityId: c.le, unit: 'тонна', type: 'USE', quantity: 5, reason: 'Списано в счёт заказа' });
  }
  if (d >= 35 && !flags.priceRise) {
    flags.priceRise = true;
    for (const p of NEW_PRODUCTS.filter((x) => x.prices)) await post(`/products/${ref.products[p.sku].id}/prices`, { price: p.prices[1] });
  }

  const weekday = date.getUTCDay();
  if (weekday === 0) return; // воскресенье — завод не грузит

  // new orders
  const n = weekday === 6 ? int(0, 1) : int(0, 2);
  for (let k = 0; k < n; k++) await newOrder(d).catch((err) => console.warn('\nзаказ пропущен:', err.message.slice(0, 160)));

  // shipments: confirmed orders from earlier days
  for (const o of orders) {
    if (!['CONFIRMED', 'PARTIALLY_SHIPPED'].includes(o.status) || o.createdDay >= d) continue;
    if (d > DAYS - 3 && chance(0.6)) continue; // last days: leave some unshipped
    if (chance(0.55)) await ship(o, o.status === 'CONFIRMED' && chance(0.4) ? 0.5 : 1);
  }

  // director decides pending approvals a couple of days later
  for (const o of orders.filter((x) => x.status === 'PENDING_APPROVAL' && d - x.createdDay >= 2 && d < DAYS - 2)) {
    const approvals = await call('GET', '/approvals?status=PENDING', undefined, directorToken);
    const list = Array.isArray(approvals) ? approvals : approvals.items ?? [];
    const a = list.find((x) => x.resourceId === o.id);
    if (!a) continue;
    if (chance(0.8)) {
      await post(`/approvals/${a.id}/approve`, { comment: 'Клиент обещал оплату на этой неделе' }, directorToken);
      o.status = 'CONFIRMED';
    } else {
      await post(`/approvals/${a.id}/reject`, { comment: 'Сначала погасить долг' }, directorToken);
      o.status = 'REJECTED';
    }
  }

  // client payments
  for (const c of ref.clients) {
    if (c.debt <= 0) continue;
    const p = { good: 0.35, slow: 0.15, bad: 0.06 }[c.payer];
    if (!chance(p)) continue;
    const share = c.payer === 'good' ? (chance(0.7) ? 1 : 0.6) : c.payer === 'slow' ? 0.5 : 0.3;
    const amount = round(c.debt * share, 100_000);
    if (amount <= 0) continue;
    await post('/payments', { legalEntityId: c.le, amount, method: chance(0.8) ? 'Перечисление' : 'Наличные', comment: chance(0.3) ? `п/п №${int(100, 999)}` : undefined });
    c.debt -= amount;
  }

  // cancellations
  if (chance(0.04)) {
    const o = orders.find((x) => x.status === 'CONFIRMED' && x.items.every((i) => i.shipped === 0));
    if (o) {
      const r = await post(`/orders/${o.id}/cancel`, { reason: pick(['Клиент передумал', 'Нашли дешевле', 'Объект заморожен']) });
      o.status = r.status;
    }
  }

  // suppliers and expenses
  for (const s of SUPPLIERS) {
    if ((d + s.name.length) % s.every !== 0) continue;
    if (s.sku) {
      const quantity = round(int(s.qty[0], s.qty[1]), s.sku === 'RAW-BAG' ? 1000 : 10);
      await post(`/suppliers/${s.id}/purchases`, { productId: ref.products[s.sku].id, warehouseId: ref.warehouses.main.id, quantity, amount: quantity * s.price });
      s.debt = (s.debt ?? 0) + quantity * s.price;
    } else {
      const amount = round(int(140_000_000, 175_000_000), 1000);
      await post(`/suppliers/${s.id}/purchases`, { material: 'Электроэнергия за месяц', amount });
      s.debt = (s.debt ?? 0) + amount;
    }
  }
  for (const s of SUPPLIERS) {
    if (!s.debt || !chance(0.12)) continue;
    const amount = round(s.debt * pick([0.5, 1, 1]), 1000);
    await post(`/suppliers/${s.id}/payments`, { amount, method: 'TRANSFER', comment: `п/п №${int(1000, 9999)}` });
    s.debt -= amount;
  }
  for (const e of EXPENSES) {
    const due = e.day ? date.getUTCDate() === e.day : (d + e.category.length) % e.every === 0;
    if (!due) continue;
    await post('/expenses', { category: e.category, amount: round(int(e.amount[0], e.amount[1]), 1000), method: e.method });
  }

}

const flags = {};

/** Monthly volume bonus for the biggest buyers. */
async function accrue() {
  for (const c of ref.clients.filter((x) => x.size === 'big')) {
    await post('/bonus-operations', { clientId: c.id, legalEntityId: c.le, unit: 'тонна', type: 'ACCRUAL', quantity: int(5, 20), reason: 'Бонус за объём за месяц' });
  }
}

let directorToken;

async function today() {
  // Today stays at real time: a few fresh orders, two drafts, and trucks at the weighing station.
  const fresh = [];
  for (let k = 0; k < 3; k++) fresh.push(await newOrder(DAYS));
  for (let k = 0; k < 2; k++) await newOrder(DAYS, { confirm: false });

  const operator = await login('weigher', 'weigher12345').catch(() => token);
  for (const o of fresh.filter((x) => x.status === 'CONFIRMED' && x.items[0].quantity >= 5 && x.items[0].quantity < 1000)) {
    try {
      // the guard at the gate registers arrivals (weighing.arrive); admin has every right
      const w = await post('/weighings', { orderItemId: o.items[0].id, vehicleNumber: PLATES() });
      if (chance(0.7)) {
        await post(`/weighings/${w.id}/tare`, { tareWeight: int(14, 17) + int(0, 9) / 10 }, operator);
      }
    } catch (err) {
      console.warn('weighing skipped:', err.message.slice(0, 160));
    }
  }
}

async function main() {
  await setup();
  directorToken = await login('director', 'director12345');
  for (const s of SUPPLIERS) {
    const list = await get('/suppliers');
    s.id = list.find((x) => x.name === s.name)?.id ?? (await post('/suppliers', { name: s.name, supplies: s.supplies, inn: s.inn, phone: s.phone })).id;
  }

  // setup rows belong to the first day
  windows.push({ day: 0, start: new Date(Date.now() - 60_000).toISOString(), end: new Date().toISOString() });
  await sleep(1100);

  const now = new Date();
  for (let d = 1; d < DAYS; d++) {
    const date = new Date(now.getTime() - (DAYS - d) * 86_400_000);
    const start = new Date();
    await simulateDay(d, date);
    const end = new Date();
    windows.push({ day: d, start: start.toISOString(), end: end.toISOString() });
    process.stdout.write(`\rдень ${d}/${DAYS - 1}, заказов: ${orders.length}   `);
    await sleep(1100); // keep windows apart
  }
  writeFileSync(new URL('./demo-data-windows.json', import.meta.url), JSON.stringify({ days: DAYS, now: now.toISOString(), windows }, null, 1));
  console.log('\nпрошлые дни готовы, окна записаны в scripts/demo-data-windows.json');

  await today();
  const byStatus = orders.reduce((m, o) => ((m[o.status] = (m[o.status] ?? 0) + 1), m), {});
  console.log('заказы по статусам:', byStatus);
}

main().catch((err) => {
  console.error('\n', err.message);
  writeFileSync(new URL('./demo-data-windows.json', import.meta.url), JSON.stringify({ days: DAYS, windows, failed: err.message }, null, 1));
  process.exit(1);
});
