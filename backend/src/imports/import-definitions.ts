/** §43: what can be imported, which columns each file has, and which permission it needs.
 *
 * There is no dedicated "import" permission in §11 except for the warehouse, so every other type
 * reuses the permission for creating the same thing by hand — importing is bulk creation, and
 * whoever may add one client may add a hundred. */

export const IMPORT_TYPES = [
  'clients',
  'legal_entities',
  'outlets',
  'products',
  'stocks',
  'initial_debt',
  'credit_limits',
  'bonuses',
  'production_use',
] as const;

export type ImportType = (typeof IMPORT_TYPES)[number];

export interface ImportColumn {
  key: string;
  /** Header text in the template and in the uploaded file. */
  header: string;
  required?: boolean;
  hint: string;
  example: string;
}

export interface ImportDefinition {
  type: ImportType;
  label: string;
  permission: string;
  columns: ImportColumn[];
  /** Nothing in the data itself would reveal a second upload of the same file (it would just
   * add the same amounts again), so the same file is refused outright for these types. */
  refuseSameFileTwice?: boolean;
}

const INN: ImportColumn = {
  key: 'inn',
  header: 'ИНН юрлица',
  required: true,
  hint: 'ИНН юридического лица, уже заведённого в CRM',
  example: '123456789',
};

const CLIENT_FOR_INN: ImportColumn = {
  key: 'client',
  header: 'Клиент',
  hint: 'Нужен, только если один ИНН заведён у нескольких клиентов',
  example: 'ООО Ромашка',
};

export const IMPORT_DEFINITIONS: Record<ImportType, ImportDefinition> = {
  clients: {
    type: 'clients',
    label: 'Клиенты',
    permission: 'clients.create',
    columns: [
      { key: 'name', header: 'Название', required: true, hint: 'Название клиента', example: 'ООО Ромашка' },
      { key: 'region', header: 'Регион', required: true, hint: 'Название региона из справочника CRM', example: 'Ташкент' },
      { key: 'manager', header: 'Менеджер', hint: 'Логин менеджера. Пусто — вы сами', example: 'manager1' },
      { key: 'contactPerson', header: 'Контактное лицо', hint: '', example: 'Иванов Иван' },
      { key: 'phone', header: 'Телефон', hint: '', example: '+998901234567' },
      { key: 'telegram', header: 'Telegram', hint: '', example: '@romashka' },
      { key: 'comment', header: 'Комментарий', hint: '', example: '' },
      { key: 'dealer', header: 'Дилер', hint: 'Если это клиент дилера — название дилера из CRM. Пусто — наш прямой клиент', example: '' },
    ],
  },
  legal_entities: {
    type: 'legal_entities',
    label: 'Юридические лица',
    permission: 'clients.create',
    columns: [
      { key: 'client', header: 'Клиент', required: true, hint: 'Название клиента, уже заведённого в CRM', example: 'ООО Ромашка' },
      { key: 'name', header: 'Название юрлица', required: true, hint: '', example: 'ООО «Ромашка Трейд»' },
      { key: 'inn', header: 'ИНН', required: true, hint: 'Только цифры, 9–14 знаков', example: '123456789' },
      { key: 'legalAddress', header: 'Юридический адрес', hint: '', example: 'г. Ташкент, ул. Навои, 1' },
      { key: 'bankAccount', header: 'Расчётный счёт', hint: '', example: '20208000900000000001' },
      { key: 'bank', header: 'Банк', hint: '', example: 'АКБ «Капиталбанк»' },
      { key: 'mfo', header: 'МФО', hint: '', example: '01088' },
      { key: 'contractNumber', header: 'Номер договора', hint: '', example: 'Д-15' },
      { key: 'contractDate', header: 'Дата договора', hint: 'ДД.ММ.ГГГГ', example: '15.01.2026' },
    ],
  },
  outlets: {
    type: 'outlets',
    label: 'Торговые точки',
    permission: 'clients.create',
    columns: [
      { key: 'client', header: 'Клиент', required: true, hint: 'Название клиента, уже заведённого в CRM', example: 'ООО Ромашка' },
      { key: 'name', header: 'Название точки', required: true, hint: '', example: 'Магазин на Чиланзаре' },
      { key: 'legalEntity', header: 'Юрлицо', hint: 'Название юрлица этого клиента', example: 'ООО «Ромашка Трейд»' },
      { key: 'region', header: 'Регион', hint: 'Пусто — регион клиента', example: 'Ташкент' },
      { key: 'manager', header: 'Менеджер', hint: 'Логин. Пусто — менеджер клиента', example: 'manager1' },
      { key: 'address', header: 'Адрес', hint: '', example: 'Чиланзар, 5-й квартал' },
      { key: 'contactPerson', header: 'Контактное лицо', hint: '', example: 'Петров Пётр' },
      { key: 'phone', header: 'Телефон', hint: '', example: '+998901112233' },
      { key: 'deliveryAddress', header: 'Адрес доставки', hint: '', example: '' },
      { key: 'comment', header: 'Комментарий', hint: '', example: '' },
    ],
  },
  products: {
    type: 'products',
    label: 'Товары',
    permission: 'products.create',
    columns: [
      { key: 'sku', header: 'Артикул', required: true, hint: 'Уникальный код товара', example: 'CEM-400' },
      { key: 'name', header: 'Название', required: true, hint: '', example: 'Цемент М400' },
      { key: 'unit', header: 'Единица', required: true, hint: 'тонна (готовая продукция — только тонна; штуки — только для мешков-сырья)', example: 'тонна' },
      { key: 'category', header: 'Категория', hint: '', example: 'Цемент' },
      { key: 'price', header: 'Цена', hint: 'Текущая цена за единицу', example: '650000' },
      { key: 'barcode', header: 'Штрихкод', hint: '', example: '' },
      { key: 'minOrderQty', header: 'Минимальный заказ', hint: 'В единицах товара', example: '1' },
      { key: 'minStock', header: 'Минимальный остаток', hint: 'Когда доступно меньше — товар в «Низких остатках»', example: '50' },
      { key: 'description', header: 'Описание', hint: '', example: '' },
    ],
  },
  stocks: {
    type: 'stocks',
    label: 'Начальные остатки',
    permission: 'warehouse.import',
    columns: [
      { key: 'warehouse', header: 'Склад', required: true, hint: 'Название склада из CRM', example: 'Главный склад' },
      { key: 'sku', header: 'Артикул', required: true, hint: 'Артикул товара из CRM', example: 'CEM-400' },
      { key: 'quantity', header: 'Количество', required: true, hint: 'Больше нуля', example: '120' },
      { key: 'comment', header: 'Комментарий', hint: '', example: '' },
    ],
  },
  production_use: {
    type: 'production_use',
    label: 'Расход сырья за смену',
    permission: 'warehouse.import',
    // each upload takes the material off the stock again — the same report twice would do it twice
    refuseSameFileTwice: true,
    columns: [
      { key: 'date', header: 'Дата', hint: 'ДД.ММ.ГГГГ. Пусто — сегодня', example: '10.11.2026' },
      { key: 'shift', header: 'Смена', hint: 'Номер или название смены', example: '1' },
      { key: 'warehouse', header: 'Склад', hint: 'Название склада. Можно не заполнять, если склад один', example: 'Склад 1' },
      { key: 'material', header: 'Сырьё', required: true, hint: 'Название или артикул сырья из CRM', example: 'Клинкер' },
      { key: 'quantity', header: 'Количество', required: true, hint: 'Сколько потратили, в единицах сырья (тонна; мешки — в штуках)', example: '42.5' },
      { key: 'comment', header: 'Комментарий', hint: '', example: '' },
    ],
  },
  initial_debt: {
    type: 'initial_debt',
    label: 'Начальная задолженность',
    permission: 'finance.debt.adjust',
    columns: [
      INN,
      CLIENT_FOR_INN,
      { key: 'amount', header: 'Сумма', required: true, hint: 'Сколько юрлицо должно, больше нуля', example: '15000000' },
      { key: 'date', header: 'Дата возникновения', hint: 'ДД.ММ.ГГГГ — от неё считается просрочка. Пусто — сегодня', example: '01.09.2026' },
      { key: 'comment', header: 'Комментарий', hint: '', example: 'Остаток из старой системы' },
    ],
  },
  credit_limits: {
    type: 'credit_limits',
    label: 'Кредитные лимиты',
    permission: 'finance.credit_limit.edit',
    refuseSameFileTwice: true,
    columns: [
      INN,
      CLIENT_FOR_INN,
      { key: 'amount', header: 'Лимит', required: true, hint: 'Сумма лимита, больше нуля', example: '50000000' },
      { key: 'startDate', header: 'Дата начала', hint: 'ДД.ММ.ГГГГ. Пусто — сегодня', example: '01.10.2026' },
      { key: 'endDate', header: 'Дата окончания', hint: 'ДД.ММ.ГГГГ. Пусто — бессрочно', example: '' },
      { key: 'comment', header: 'Комментарий', hint: '', example: '' },
    ],
  },
  bonuses: {
    type: 'bonuses',
    label: 'Бонусы',
    permission: 'bonuses.accrue',
    refuseSameFileTwice: true,
    columns: [
      { key: 'client', header: 'Клиент', required: true, hint: 'Название клиента, уже заведённого в CRM', example: 'ООО Ромашка' },
      { key: 'unit', header: 'Единица', required: true, hint: 'тонна, кг, штука, сум…', example: 'тонна' },
      { key: 'quantity', header: 'Количество', required: true, hint: 'Начисляемый бонус, больше нуля', example: '20' },
      { key: 'inn', header: 'ИНН юрлица', hint: 'Необязательно. Юрлицо этого клиента', example: '' },
      { key: 'reason', header: 'Причина', hint: 'Пусто — «Импорт бонусов»', example: 'Остаток из старой системы' },
      { key: 'comment', header: 'Комментарий', hint: '', example: '' },
    ],
  },
};

export function isImportType(value: string): value is ImportType {
  return (IMPORT_TYPES as readonly string[]).includes(value);
}

/** How a header is matched: case/space-insensitive and ignoring the `*` the template adds to
 * required columns. */
export function normalizeHeader(header: string): string {
  return header.replace(/\*/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}
