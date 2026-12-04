// Fixed catalog of permission codes the application understands (спецификация §11).
// This list is NOT editable at runtime — only *which* codes a given Role holds, and at
// what scope, is admin-configurable (see Role / RolePermission in schema.prisma, §9).

export const PERMISSION_RESOURCES = [
  'CLIENTS',
  'ORDERS',
  'FINANCE',
  'BONUSES',
  'WAREHOUSE',
  'WEIGHING',
  'PRODUCTS',
  'APPROVALS',
  'SUPPLIERS',
  'SYSTEM',
] as const;

export type PermissionResource = (typeof PERMISSION_RESOURCES)[number];

export interface PermissionDefinition {
  code: string;
  resource: PermissionResource;
  label: string;
  /** Whether §10 access scope (own/region/business unit/company) applies to this permission. */
  scopable: boolean;
}

export const PERMISSION_CATALOG: PermissionDefinition[] = [
  // Клиенты
  { code: 'clients.view', resource: 'CLIENTS', label: 'Просмотр', scopable: true },
  { code: 'clients.create', resource: 'CLIENTS', label: 'Создание', scopable: true },
  { code: 'clients.edit', resource: 'CLIENTS', label: 'Изменение', scopable: true },
  // План продаж клиенту (дилеру) — решение руководства.
  { code: 'clients.plan.edit', resource: 'CLIENTS', label: 'План продаж', scopable: false },
  { code: 'clients.archive', resource: 'CLIENTS', label: 'Архивирование', scopable: true },
  { code: 'clients.export', resource: 'CLIENTS', label: 'Экспорт', scopable: true },

  // Заказы
  { code: 'orders.view', resource: 'ORDERS', label: 'Просмотр', scopable: true },
  { code: 'orders.create', resource: 'ORDERS', label: 'Создание', scopable: true },
  { code: 'orders.edit', resource: 'ORDERS', label: 'Изменение', scopable: true },
  { code: 'orders.cancel', resource: 'ORDERS', label: 'Отмена', scopable: true },
  { code: 'orders.confirm', resource: 'ORDERS', label: 'Подтверждение', scopable: true },
  { code: 'orders.export', resource: 'ORDERS', label: 'Экспорт', scopable: true },

  // Финансы
  { code: 'finance.debt.view', resource: 'FINANCE', label: 'Просмотр задолженности', scopable: true },
  { code: 'finance.payment.create', resource: 'FINANCE', label: 'Добавление оплаты', scopable: true },
  { code: 'finance.debt.adjust', resource: 'FINANCE', label: 'Корректировка задолженности', scopable: true },
  // Касса: остатки наличных и расчётного счёта, все движения денег завода.
  { code: 'cash.view', resource: 'FINANCE', label: 'Касса: просмотр', scopable: false },
  { code: 'cash.edit', resource: 'FINANCE', label: 'Касса: операции', scopable: false },
  { code: 'finance.credit_limit.edit', resource: 'FINANCE', label: 'Изменение кредитного лимита', scopable: true },

  // Бонусы
  { code: 'bonuses.view', resource: 'BONUSES', label: 'Просмотр', scopable: true },
  { code: 'bonuses.accrue', resource: 'BONUSES', label: 'Начисление', scopable: true },
  { code: 'bonuses.use', resource: 'BONUSES', label: 'Использование', scopable: true },
  { code: 'bonuses.writeoff', resource: 'BONUSES', label: 'Списание', scopable: true },
  { code: 'bonuses.adjust', resource: 'BONUSES', label: 'Корректировка', scopable: true },

  // Склад. Not scoped: stock belongs to a warehouse, not to a manager, and nothing filters
  // warehouses by region yet — offering "только свои" here would be a promise the code can't keep.
  { code: 'warehouse.view', resource: 'WAREHOUSE', label: 'Просмотр', scopable: false },
  { code: 'warehouse.stock.edit', resource: 'WAREHOUSE', label: 'Изменение остатков', scopable: false },
  { code: 'warehouse.import', resource: 'WAREHOUSE', label: 'Импорт', scopable: false },
  { code: 'warehouse.export', resource: 'WAREHOUSE', label: 'Экспорт', scopable: false },

  // Весовая. Отгрузку на заводе оформляет оператор весов, а не менеджер: он видит все заказы,
  // готовые к отгрузке (без цен), поэтому права не делятся на «свои / регион».
  // Приезд отмечает охрана (только она видит машину на въезде), взвешивает оператор весов,
  // пустить машину с долгом или сверх лимита может только руководство.
  { code: 'weighing.view', resource: 'WEIGHING', label: 'Просмотр', scopable: false },
  { code: 'weighing.arrive', resource: 'WEIGHING', label: 'Отметка приезда машины (охрана)', scopable: false },
  { code: 'weighing.manage', resource: 'WEIGHING', label: 'Взвешивание и отгрузка', scopable: false },
  { code: 'weighing.release', resource: 'WEIGHING', label: 'Разрешение погрузки при долге или превышении лимита', scopable: false },

  // Товары — §15/§16. Not enumerated in §11's own catalog (it only lists "Товары" under the
  // Склад menu group, §48, with no dedicated permission row); added here because product CRUD
  // genuinely needs its own gate once products exist. Not scoped — a product catalog is
  // company-wide, not per-client/region like Клиенты.
  { code: 'products.view', resource: 'PRODUCTS', label: 'Просмотр', scopable: false },
  { code: 'products.create', resource: 'PRODUCTS', label: 'Создание', scopable: false },
  { code: 'products.edit', resource: 'PRODUCTS', label: 'Изменение', scopable: false },
  // Цена — решение руководства, а не склада: кто заводит товары (завсклад), не должен менять цену.
  { code: 'products.price.edit', resource: 'PRODUCTS', label: 'Изменение цен', scopable: false },

  // Согласования. Not scoped: §36's "один согласующий достаточно" means any holder of
  // approvals.approve decides any request; an approval has no region or manager of its own.
  { code: 'approvals.create', resource: 'APPROVALS', label: 'Создание запроса', scopable: false },
  { code: 'approvals.view', resource: 'APPROVALS', label: 'Просмотр', scopable: false },
  { code: 'approvals.approve', resource: 'APPROVALS', label: 'Согласование', scopable: false },

  // Поставщики и расходы: деньги завода, а не клиентов — отдельно от «Финансов» клиентов.
  { code: 'suppliers.view', resource: 'SUPPLIERS', label: 'Просмотр поставщиков, расходов и прибыли', scopable: false },
  { code: 'suppliers.edit', resource: 'SUPPLIERS', label: 'Приход сырья, оплаты поставщикам и расходы', scopable: false },

  // Система
  { code: 'system.users', resource: 'SYSTEM', label: 'Пользователи', scopable: false },
  { code: 'system.roles', resource: 'SYSTEM', label: 'Роли', scopable: false },
  { code: 'system.settings', resource: 'SYSTEM', label: 'Настройки', scopable: false },
  { code: 'system.audit', resource: 'SYSTEM', label: 'История действий', scopable: false },
];

export const PERMISSION_CODES = PERMISSION_CATALOG.map((p) => p.code);

export function isValidPermissionCode(code: string): boolean {
  return PERMISSION_CODES.includes(code);
}
