const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4100/api/v1";

export interface AuthUser {
  id: string;
  organizationId: string;
  fullName: string;
  login: string;
}

export interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  user: AuthUser;
}

export interface RoleRef {
  id: string;
  name: string;
  /** Present on `GET /auth/me` only — what the signed-in user may do (drives the menu). */
  permissions?: { permissionCode: string; scope: string }[];
}

export interface UserRecord {
  id: string;
  organizationId: string;
  fullName: string;
  login: string;
  phone: string | null;
  regionId: string | null;
  roleId: string | null;
  role: RoleRef | null;
  /** Present on user lists (`GET /users`); `GET /auth/me` returns only `regionId`. */
  region?: { id: string; name: string } | null;
  status: "ACTIVE" | "BLOCKED" | "ARCHIVED";
  telegramId: string | null;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface Region {
  id: string;
  organizationId: string;
  name: string;
  createdAt: string;
}

export type ClientStatus = "ACTIVE" | "TEMPORARILY_INACTIVE" | "BLOCKED" | "ARCHIVED";

export interface ClientRecord {
  id: string;
  organizationId: string;
  name: string;
  regionId: string;
  assignedManagerId: string;
  status: ClientStatus;
  clientType: ClientType | null;
  contactPerson: string | null;
  phone: string | null;
  telegram: string | null;
  comment: string | null;
  createdAt: string;
  updatedAt: string;
  region: { id: string; name: string };
  assignedManager: { id: string; fullName: string; login: string };
  dealerId: string | null;
  /** The dealer this client buys through — everything (orders, money) goes via the dealer. */
  dealer: { id: string; name: string } | null;
  _count: { legalEntities: number; dealerClients: number };
  legalEntities?: LegalEntityRecord[];
  /** Only on the single-client read: the dealer's own customers. */
  dealerClients?: { id: string; name: string; phone: string | null; status: ClientStatus; clientType: ClientType | null; region: { id: string; name: string } }[];
}

/** What kind of buyer — reports group sales by it. */
export type ClientType = "DEALER" | "CONCRETE_PLANT" | "PRECAST_PLANT" | "CONSTRUCTION" | "EXCHANGE" | "OTHER";

export const CLIENT_TYPE_LABELS: Record<ClientType, string> = {
  DEALER: "Дилер",
  CONCRETE_PLANT: "Бетонный узел (РБУ)",
  PRECAST_PLANT: "Завод ЖБИ",
  CONSTRUCTION: "Стройобъект",
  EXCHANGE: "Биржа",
  OTHER: "Другое",
};

export type LegalEntityStatus = "ACTIVE" | "ARCHIVED";

export interface LegalEntityRecord {
  id: string;
  clientId: string;
  name: string;
  inn: string;
  legalAddress: string | null;
  bankAccount: string | null;
  bank: string | null;
  mfo: string | null;
  status: LegalEntityStatus;
  contractNumber: string | null;
  contractDate: string | null;
  contractFileUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateClientInput {
  name: string;
  regionId: string;
  clientType?: ClientType;
  assignedManagerId?: string;
  contactPerson?: string;
  phone?: string;
  telegram?: string;
  comment?: string;
  /** null unlinks the client from its dealer */
  dealerId?: string | null;
}

export type OutletStatus = "ACTIVE" | "ARCHIVED";

export interface OutletRecord {
  id: string;
  clientId: string;
  legalEntityId: string | null;
  regionId: string;
  assignedManagerId: string;
  name: string;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  contactPerson: string | null;
  phone: string | null;
  telegram: string | null;
  deliveryAddress: string | null;
  comment: string | null;
  status: OutletStatus;
  createdAt: string;
  updatedAt: string;
  client: { id: string; name: string };
  region: { id: string; name: string };
  assignedManager: { id: string; fullName: string; login: string };
  legalEntity: { id: string; name: string } | null;
}

export interface CreateOutletInput {
  clientId: string;
  legalEntityId?: string;
  regionId: string;
  name: string;
  assignedManagerId?: string;
  address?: string;
  latitude?: number;
  longitude?: number;
  contactPerson?: string;
  phone?: string;
  telegram?: string;
  deliveryAddress?: string;
  comment?: string;
}

export type ProductStatus = "ACTIVE" | "ARCHIVED";

export interface ProductPriceRecord {
  id: string;
  productId: string;
  price: string;
  effectiveFrom: string;
  createdByUserId: string | null;
  createdAt: string;
}

/** FINISHED — sold (цемент); RAW — сырьё: in stock, bought from suppliers, never sold. */
export type ProductKind = "FINISHED" | "RAW";

export interface ProductRecord {
  id: string;
  organizationId: string;
  sku: string;
  name: string;
  unit: string;
  kind: ProductKind;
  status: ProductStatus;
  category: string | null;
  description: string | null;
  photoUrl: string | null;
  barcode: string | null;
  costPrice: string | null;
  minOrderQty: string | null;
  minStock: string | null;
  leadTimeDays: number | null;
  createdAt: string;
  updatedAt: string;
  prices: ProductPriceRecord[];
}

export interface CreateProductInput {
  sku: string;
  name: string;
  unit: string;
  kind?: ProductKind;
  category?: string;
  description?: string;
  costPrice?: number;
  minOrderQty?: number;
  minStock?: number;
  price?: number;
}

export type WarehouseStatus = "ACTIVE" | "ARCHIVED";

export interface WarehouseRecord {
  id: string;
  organizationId: string;
  name: string;
  regionId: string | null;
  address: string | null;
  status: WarehouseStatus;
  comment: string | null;
  createdAt: string;
  updatedAt: string;
  region: { id: string; name: string } | null;
}

export interface CreateWarehouseInput {
  name: string;
  regionId?: string;
  address?: string;
  comment?: string;
}

export interface StockRecord {
  id: string;
  warehouseId: string;
  productId: string;
  quantityOnHand: string;
  quantityReserved: string;
  quantityAvailable: string;
  updatedAt: string;
  warehouse: { id: string; name: string };
  product: { id: string; sku: string; name: string; unit: string; minStock?: string | null; kind?: ProductKind };
}

export type StockMovementType = "INITIAL" | "RECEIPT" | "SHIPMENT" | "ADJUSTMENT" | "WRITE_OFF" | "PRODUCTION_USE";

export interface StockMovementRecord {
  id: string;
  warehouseId: string;
  productId: string;
  type: StockMovementType;
  quantity: string;
  comment: string | null;
  createdByUserId: string | null;
  createdAt: string;
  warehouse: { id: string; name: string };
  product: { id: string; sku: string; name: string; unit: string };
}

export interface StockAdjustmentInput {
  warehouseId: string;
  productId: string;
  type: "INITIAL" | "RECEIPT" | "ADJUSTMENT" | "WRITE_OFF" | "PRODUCTION_USE";
  quantity: number;
  comment?: string;
}

export type OrderStatus =
  | "DRAFT"
  | "PENDING_APPROVAL"
  | "CONFIRMED"
  | "READY_TO_SHIP"
  | "PARTIALLY_SHIPPED"
  | "CLOSED"
  | "REJECTED"
  | "CANCELLED";

export interface OrderItemRecord {
  id: string;
  orderId: string;
  productId: string;
  quantity: string;
  unit: string;
  price: string;
  /** The price-list price at order time; differs from `price` when the manager set the client's own. */
  listPrice: string | null;
  amount: string;
  product: { id: string; sku: string; name: string };
}

export interface OrderRecord {
  id: string;
  organizationId: string;
  orderNumber: string;
  clientId: string;
  legalEntityId: string;
  assignedManagerId: string;
  warehouseId: string;
  outletId: string | null;
  regionId: string;
  status: OrderStatus;
  comment: string | null;
  /** The truck that comes for the goods, named when the order is taken. */
  vehicleNumber: string | null;
  packaging: OrderPackaging | null;
  desiredShipmentDate: string | null;
  useBonus: boolean;
  createdAt: string;
  updatedAt: string;
  client: { id: string; name: string };
  legalEntity: { id: string; name: string; inn: string };
  assignedManager: { id: string; fullName: string; login: string };
  warehouse: { id: string; name: string };
  outlet: { id: string; name: string } | null;
  region: { id: string; name: string };
  items: OrderItemRecord[];
}

/** Навал или мешок. */
export type OrderPackaging = "BULK" | "BAG";

export const PACKAGING_LABELS: Record<OrderPackaging, string> = { BULK: "Навал", BAG: "Мешок" };

export interface CreateOrderInput {
  clientId: string;
  legalEntityId: string;
  warehouseId: string;
  outletId?: string;
  assignedManagerId?: string;
  comment?: string;
  vehicleNumber?: string;
  packaging?: OrderPackaging;
  desiredShipmentDate?: string;
  useBonus?: boolean;
  items: { productId: string; quantity: number; price?: number }[];
}

export type CreditLimitStatus = "ACTIVE" | "ARCHIVED";

export interface CreditLimitRecord {
  id: string;
  legalEntityId: string;
  amount: string;
  startDate: string;
  endDate: string | null;
  comment: string | null;
  createdByUserId: string;
  status: CreditLimitStatus;
  createdAt: string;
  createdBy: { id: string; fullName: string; login: string };
}

export interface CreateCreditLimitInput {
  amount: number;
  startDate?: string;
  endDate?: string;
  comment?: string;
}

export type ApprovalType =
  | "CREDIT_LIMIT_EXCEEDED"
  | "ORDER_EDIT"
  | "ORDER_CANCEL"
  | "BONUS_ADJUSTMENT"
  | "DEBT_ADJUSTMENT"
  | "OTHER";

export type ApprovalStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface ApprovalRecord {
  id: string;
  organizationId: string;
  type: ApprovalType;
  status: ApprovalStatus;
  requestedById: string;
  reason: string;
  resource: string;
  resourceId: string;
  payload: Record<string, unknown> | null;
  approverId: string | null;
  decidedAt: string | null;
  decisionComment: string | null;
  createdAt: string;
  requestedBy: { id: string; fullName: string; login: string };
  approver: { id: string; fullName: string; login: string } | null;
}

export type ShipmentStatus = "COMPLETED";

export interface ShipmentItemRecord {
  id: string;
  shipmentId: string;
  orderItemId: string;
  quantity: string;
  orderItem: { id: string; productId: string; product: { id: string; sku: string; name: string } };
}

export interface ShipmentRecord {
  id: string;
  orderId: string;
  shippedAt: string;
  status: ShipmentStatus;
  comment: string | null;
  vehicleNumber: string | null;
  driverName: string | null;
  driverPhone: string | null;
  createdByUserId: string;
  createdAt: string;
  items: ShipmentItemRecord[];
  /** Set when the shipment came from the weighbridge. Weights in tonnes. */
  weighing: { id: string; tareWeight: string; grossWeight: string | null; netWeight: string | null; tareAt: string; grossAt: string | null } | null;
}

export type WeighingStatus = "QUEUED" | "LOADING" | "COMPLETED" | "CANCELLED";

/** A truck's pass over the weighbridge. Weights in tonnes. */
export interface WeighingRecord {
  id: string;
  status: WeighingStatus;
  vehicleNumber: string;
  driverName: string | null;
  driverPhone: string | null;
  /** Null while the truck waits on the parking lot. */
  tareWeight: string | null;
  grossWeight: string | null;
  netWeight: string | null;
  arrivedAt: string;
  tareAt: string | null;
  grossAt: string | null;
  comment: string | null;
  cancelReason: string | null;
  shipmentId: string | null;
  /** For trucks still on site: may the client's truck go onto the scale? */
  payment: WeighingPaymentCheck | null;
  releasedAt: string | null;
  releaseComment: string | null;
  order: {
    id: string;
    orderNumber: string;
    status: OrderStatus;
    packaging: OrderPackaging | null;
    client: { id: string; name: string };
    legalEntity: { id: string; name: string };
    warehouse: { id: string; name: string };
  };
  orderItem: { id: string; quantity: string; unit: string; product: { id: string; sku: string; name: string } };
}

/** DEBT: no credit limit and the client owes money. LIMIT: debt plus unshipped orders exceed
 * the credit limit. null: the truck may go onto the scale. */
export interface WeighingPaymentCheck {
  blocked: "DEBT" | "LIMIT" | null;
  debt: number;
  limit: number | null;
  exposure: number | null;
}

/** An order line a truck can still be loaded for — what the operator picks from. */
export interface WeighingOrderLine {
  orderItemId: string;
  orderId: string;
  orderNumber: string;
  /** From the order; null when the manager named no truck. */
  vehicleNumber: string | null;
  packaging: OrderPackaging | null;
  clientName: string;
  legalEntityName: string;
  warehouseName: string;
  productName: string;
  sku: string;
  unit: string;
  ordered: number;
  remaining: number;
  remainingTonnes: number;
}

export interface ArriveInput {
  orderItemId: string;
  /** Only when the order names no truck. */
  vehicleNumber?: string;
  comment?: string;
}

export interface CreateShipmentInput {
  items: { orderItemId: string; quantity: number }[];
  comment?: string;
}

/** What the printed waybill ("накладная") shows. */
export interface WaybillData {
  number: string;
  organizationName: string;
  shipment: ShipmentRecord;
  order: OrderRecord;
}

export type FinancialTransactionType = "INITIAL_DEBT" | "SHIPMENT_DEBT" | "PAYMENT" | "ADJUSTMENT" | "WRITE_OFF";

export interface FinancialTransactionRecord {
  id: string;
  organizationId: string;
  legalEntityId: string;
  type: FinancialTransactionType;
  amount: string;
  relatedResource: string | null;
  relatedResourceId: string | null;
  comment: string | null;
  createdByUserId: string | null;
  createdAt: string;
}

export interface DebtRecord {
  legalEntityId: string;
  totalDebt: string;
  overdueDebt: string;
  daysOverdue: number;
}

export interface DebtListEntry extends DebtRecord {
  legalEntity: {
    id: string;
    name: string;
    inn: string;
    client: { id: string; name: string; region: { id: string; name: string } };
  };
}

export interface PaymentRecord {
  id: string;
  legalEntityId: string;
  amount: string;
  paymentDate: string;
  method: string;
  comment: string | null;
  createdByUserId: string;
  createdAt: string;
  legalEntity: { id: string; name: string; client: { id: string; name: string } };
}

export interface CreatePaymentInput {
  legalEntityId: string;
  amount: number;
  method: string;
  paymentDate?: string;
  comment?: string;
}

export interface CreateDebtAdjustmentInput {
  legalEntityId: string;
  amount: number;
  comment: string;
}

export interface CreateLegalEntityInput {
  name: string;
  inn: string;
  legalAddress?: string;
  bankAccount?: string;
  bank?: string;
  mfo?: string;
  contractNumber?: string;
  contractDate?: string;
  contractFileUrl?: string;
}

export type BonusOperationType = "ACCRUAL" | "USE" | "ADJUSTMENT" | "WRITE_OFF" | "EXPIRATION";

export interface BonusBalanceEntry {
  clientId: string;
  clientName: string;
  unit: string;
  balance: string;
  lastOperation: { type: BonusOperationType; quantity: string; createdAt: string } | null;
}

export interface ClientBonusBalance {
  unit: string;
  balance: string;
}

export interface BonusTransactionRecord {
  id: string;
  clientId: string;
  legalEntityId: string | null;
  unit: string;
  type: BonusOperationType;
  quantity: string;
  relatedOrderId: string | null;
  reason: string;
  comment: string | null;
  createdByUserId: string;
  createdByName: string | null;
  createdAt: string;
  legalEntity: { id: string; name: string } | null;
  relatedOrder: { id: string; orderNumber: string } | null;
}

export interface CreateBonusOperationInput {
  clientId: string;
  legalEntityId?: string;
  unit: string;
  type: BonusOperationType;
  quantity: number;
  relatedOrderId?: string;
  reason: string;
  comment?: string;
}

export interface NotificationRecord {
  id: string;
  type: string;
  title: string;
  message: string;
  resource: string | null;
  resourceId: string | null;
  isRead: boolean;
  createdAt: string;
}

export type PermissionScope = "OWN" | "REGION" | "BUSINESS_UNIT" | "COMPANY";

/** One entry of the fixed permission catalog (`GET /permissions`). */
export interface PermissionDefinition {
  code: string;
  resource: string;
  label: string;
  /** Whether an access scope (свои / регион / вся компания) applies to it. */
  scopable: boolean;
}

export interface RoleRecord {
  id: string;
  name: string;
  permissions: { permissionCode: string; scope: PermissionScope }[];
  _count: { users: number };
}

export interface RoleInput {
  name: string;
  permissions: { code: string; scope?: PermissionScope }[];
}

export interface CreateUserInput {
  fullName: string;
  login: string;
  password: string;
  phone?: string;
  roleId?: string;
  regionId?: string;
}

export interface UpdateUserInput {
  fullName?: string;
  roleId?: string | null;
  regionId?: string | null;
  status?: UserRecord["status"];
  password?: string;
}

export interface AuditLogRecord {
  id: string;
  action: string;
  resource: string;
  resourceId: string | null;
  createdAt: string;
  user: { id: string; fullName: string; login: string } | null;
}

/** `GET /telegram/status` — the signed-in user's own Telegram link. */
export interface TelegramStatus {
  /** false = no bot token on the server; nothing can be linked. */
  enabled: boolean;
  botUsername: string | null;
  linked: boolean;
  /** Keys of the event kinds copied to Telegram. */
  events: string[];
  availableEvents: { key: string; label: string }[];
}

export interface SearchResults {
  clients: { id: string; name: string; region: string }[];
  orders: { id: string; orderNumber: string; status: OrderStatus; clientName: string }[];
  products: { id: string; sku: string; name: string }[];
}

/** `POST /orders/credit-preview` — "would this order fit the credit limit?", before it exists. */
export interface CreditPreview {
  orderTotal: number;
  needsApproval: boolean;
  /** null when the user may not see this legal entity's debt. */
  finance: {
    debt: number;
    /** confirmed but not yet shipped orders — already counted against the limit */
    reserved: number;
    limit: number | null;
    available: number | null;
    shortfall: number;
  } | null;
}

export type ClientState = "limit_exceeded" | "overdue" | "idle" | "ok" | "inactive";

export interface ClientOverviewRow {
  id: string;
  name: string;
  status: ClientStatus;
  phone: string | null;
  clientType: ClientType | null;
  dealer: { id: string; name: string } | null;
  dealerClientCount: number;
  inns: string[];
  /** All-time value and tonnes shipped to the client; null without orders.view. */
  bought: number | null;
  boughtTonnes: number | null;
  /** All-time payments; null when the user may not see this client's money. */
  paid: number | null;
  /** Sum of the legal entities' current credit limits; null — no limit set (or not visible). */
  creditLimit: number | null;
  region: { id: string; name: string };
  assignedManager: { id: string; fullName: string };
  legalEntityCount: number;
  outletCount: number;
  /** null = the user may not see this client's debt */
  debt: number | null;
  overdue: number | null;
  bonuses: { unit: string; balance: number }[] | null;
  daysSinceLastOrder: number | null;
  state: ClientState;
}

export interface ClientOverview {
  items: ClientOverviewRow[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  totals: { legalEntities: number; outlets: number };
  /** Everything the region / manager pickers can offer. */
  filters: { regions: { id: string; name: string }[]; managers: { id: string; fullName: string }[] };
}

export interface ClientOverviewParams {
  page?: number;
  /** "all": the whole list, for screens that filter by every column themselves. */
  pageSize?: number | "all";
  regionId?: string;
  assignedManagerId?: string;
  status?: string;
  hasDebt?: boolean;
  hasOverdue?: boolean;
}

export interface ChartPoint {
  label: string;
  value: number;
}

/** `GET /dashboard`. A block is null when the user lacks the permission for the matching screen. */
export interface DashboardData {
  today: string;
  sales: {
    today: number;
    month: number;
    ordersToday: number;
    ordersMonth: number;
    ordersInProgress: number;
    shippedToday: number;
    shippedMonth: number;
  } | null;
  charts: {
    salesByDay: ChartPoint[];
    salesByRegion: ChartPoint[];
    salesByManager: ChartPoint[];
    salesByProduct: ChartPoint[];
  } | null;
  finance: { totalDebt: number; overdueDebt: number; overdueLegalEntities: number } | null;
  clients: { active: number } | null;
  /** Per product, summed over all warehouses; out-of-stock and low positions first. */
  stock: {
    products: number;
    running: number;
    rows: {
      productId: string;
      sku: string;
      productName: string;
      unit: string;
      onHand: number;
      reserved: number;
      available: number;
      warehouses: number;
      state: "OUT" | "LOW" | "OK";
    }[];
  } | null;
  approvals: { pending: number | null; myPendingRequests: number };
  attention: {
    overdue:
      | { legalEntityId: string; clientId: string; clientName: string; legalEntityName: string; overdueDebt: number; daysOverdue: number }[]
      | null;
    creditLimits:
      | { legalEntityId: string; clientId: string; clientName: string; legalEntityName: string; limit: number; used: number; percent: number }[]
      | null;
    approvals: { id: string; type: ApprovalType; reason: string; createdAt: string; requestedBy: { fullName: string } }[] | null;
    lowStocks:
      | {
          warehouseId: string;
          warehouseName: string;
          productId: string;
          sku: string;
          productName: string;
          unit: string;
          available: number;
          minStock: number;
        }[]
      | null;
  };
}

/** Обзор: money and tonnes for a period. A block is null without its permission. */
export interface OverviewData {
  period: { from: string; to: string };
  sales: {
    groupedBy: "day" | "month";
    dynamics: { label: string; tonnes: number; amount: number }[];
    turnover: number;
    tonnes: number;
    shipments: number;
    topClients: { name: string; tonnes: number; amount: number }[];
    topGrades: { name: string; tonnes: number; amount: number }[];
  } | null;
  profit: { revenue: number; cost: number; profit: number; margin: number | null; productsWithoutCost: string[] } | null;
  cashIn: { cash: number; transfer: number; total: number } | null;
  cashOut: { cash: number; transfer: number; total: number; toSuppliers: number; otherExpenses: number } | null;
  clientsBalance: { owe: number; prepaid: number; overdue: number } | null;
  suppliers: {
    weOwe: number;
    prepaid: number;
    owe: { supplierId: string; name: string; amount: number }[];
    prepaidTo: { supplierId: string; name: string; amount: number }[];
  } | null;
}

export type MoneyMethod = "CASH" | "TRANSFER";

export const MONEY_METHOD_LABELS: Record<MoneyMethod, string> = { CASH: "Наличные", TRANSFER: "Перечисление" };

/** One supplier's deliveries of one raw material. */
export type RawForecastStatus = "OK" | "ORDER_SOON" | "ORDER_NOW" | "OUT" | "NO_DATA";

/** Прогноз для закупа: средний расход за весь период списаний в производство. */
export interface RawForecastRow {
  product: { id: string; sku: string; name: string; unit: string; leadTimeDays: number | null };
  onHand: number;
  leadTimeDays: number | null;
  totalUsed: number;
  firstUseAt: string | null;
  lastUseAt: string | null;
  periodDays: number;
  dailyUsage: number | null;
  daysLeft: number | null;
  runOutAt: string | null;
  orderByAt: string | null;
  status: RawForecastStatus;
}

export interface MaterialSupplierRow {
  supplierId: string;
  supplierName: string;
  deliveries: number;
  quantity: number;
  amount: number;
  averagePrice: number | null;
  lastDeliveryAt: string | null;
}

export interface SupplierRecord {
  id: string;
  name: string;
  inn: string | null;
  phone: string | null;
  supplies: string | null;
  comment: string | null;
  /** > 0 we owe them, < 0 we paid in advance. */
  balance: number;
  lastOperationAt: string | null;
}

export interface SupplierTransactionRecord {
  id: string;
  type: "PURCHASE" | "PAYMENT" | "ADJUSTMENT";
  amount: string;
  date: string;
  /** GOODS — paid with our own product (цемент), not money. */
  method: MoneyMethod | "GOODS" | null;
  material: string | null;
  quantity: string | null;
  unit: string | null;
  comment: string | null;
}

export interface ExpenseRecord {
  id: string;
  category: string;
  amount: string;
  method: MoneyMethod;
  date: string;
  comment: string | null;
}

/** A product on sale with the price-list price and the client's own one (null — price list). */
export interface ClientPriceRow {
  productId: string;
  name: string;
  sku: string;
  unit: string;
  listPrice: number | null;
  clientPrice: number | null;
  since: string | null;
}

/** One month of a client's sales plan with what was actually shipped. */
export interface SalesPlanRow {
  month: string;
  planTonnes: number | null;
  planAmount: number | null;
  comment: string | null;
  factTonnes: number;
  factAmount: number;
  percent: number | null;
}

/** The day's price table: clients × products with the price in force now. */
export interface DayPriceTable {
  today: string;
  products: { id: string; name: string; listPrice: number | null; listSince: string | null }[];
  clients: { id: string; name: string; clientType: ClientType | null; prices: Record<string, { price: number | null; since: string } | null> }[];
}

/** One client's price for one product over a period. */
export interface ClientPricePeriod {
  id: string;
  clientId: string;
  clientName: string;
  productId: string;
  productName: string;
  unit: string;
  /** null — the price list for this period */
  price: number | null;
  from: string;
  to: string | null;
  comment: string | null;
  state: "active" | "future" | "past";
}

export type CashAccountKind = "CASH" | "BANK";

export interface CashLine {
  key: string;
  date: string;
  account: CashAccountKind;
  kind: "client_payment" | "supplier_payment" | "expense" | "opening" | "income" | "transfer_out" | "transfer_in";
  title: string;
  counterparty: string;
  /** + in, − out */
  amount: number;
  comment: string | null;
  operationId: string | null;
  href: string | null;
  balanceAfter: number;
}

export interface CashBook {
  period: { from: string; to: string };
  balances: Record<CashAccountKind, number>;
  periodTotals: Record<CashAccountKind, { opening: number; in: number; out: number; closing: number }>;
  rows: CashLine[];
}

export interface ReportListEntry {
  key: string;
  title: string;
  group: string;
  usesPeriod: boolean;
  /** One date ("на дату"), sent as `to`. */
  usesDay: boolean;
  /** Asks for one client. */
  usesClient: boolean;
  groupByOptions: { value: string; label: string }[] | null;
}

export type ReportColumnType = "text" | "number" | "money" | "date" | "datetime";
export type ReportValue = string | number | null;

export interface ReportResult {
  key: string;
  title: string;
  period: { from: string; to: string } | null;
  columns: { key: string; label: string; type: ReportColumnType }[];
  rows: Record<string, ReportValue>[];
  totals: Record<string, ReportValue> | null;
  /** Key facts shown above the table: «Клиент», «Итого», «Баланс сейчас». */
  summary?: { label: string; value: string }[];
  organizationName?: string;
}

export interface ReportParams {
  from?: string;
  to?: string;
  groupBy?: string;
  clientId?: string;
  supplierId?: string;
}

export type FileFormat = "xlsx" | "csv";

export interface ImportTypeInfo {
  type: string;
  label: string;
  columns: { header: string; required: boolean; hint: string; example: string }[];
}

export interface ImportRecord {
  id: string;
  type: string;
  fileName: string;
  status: "VALIDATED" | "PROCESSING" | "COMPLETED" | "CANCELLED" | "INTERRUPTED";
  totalRows: number;
  successCount: number;
  errorCount: number;
  createdAt: string;
  completedAt: string | null;
  createdBy: { id: string; fullName: string; login: string };
}

export interface ImportErrorRecord {
  rowNumber: number;
  reason: string;
  rawData: Record<string, string>;
}

/** `POST /imports`: the file is checked but nothing is written until the import is confirmed. */
export interface ImportUploadResult {
  import: ImportRecord;
  validCount: number;
  preview: { headers: string[]; rows: { rowNumber: number; cells: Record<string, string> }[] };
  errors: ImportErrorRecord[];
}

export interface ExportTypeInfo {
  type: string;
  label: string;
  filterKeys: string[];
}

export interface ExportRecord {
  id: string;
  type: string;
  format: FileFormat;
  status: "PENDING" | "COMPLETED" | "FAILED";
  fileName: string;
  rowCount: number;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface DownloadedFile {
  blob: Blob;
  fileName: string;
}

class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit, accessToken?: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...init?.headers,
    },
  });

  if (!res.ok) throw await toApiError(res);

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

async function toApiError(res: Response): Promise<ApiError> {
  const body = await res.json().catch(() => ({ message: res.statusText }));
  const message = Array.isArray(body.message) ? body.message.join(", ") : body.message;
  return new ApiError(res.status, message ?? "Request failed");
}

/** Fetches a generated file (template, export, report). The name comes from Content-Disposition. */
async function download(path: string, accessToken: string): Promise<DownloadedFile> {
  const res = await fetch(`${API_URL}${path}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw await toApiError(res);

  const disposition = res.headers.get("Content-Disposition") ?? "";
  const encoded = /filename\*=UTF-8''([^;]+)/.exec(disposition)?.[1];
  const plain = /filename="([^"]+)"/.exec(disposition)?.[1];
  return { blob: await res.blob(), fileName: encoded ? decodeURIComponent(encoded) : (plain ?? "download") };
}

/** Not through request(): a multipart body must set its own Content-Type (with the boundary). */
async function uploadMultipart<T>(path: string, accessToken: string, file: File, fields: Record<string, string> = {}): Promise<T> {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.append(key, value);
  body.append("file", file);
  const res = await fetch(`${API_URL}${path}`, { method: "POST", headers: { Authorization: `Bearer ${accessToken}` }, body });
  if (!res.ok) throw await toApiError(res);
  return res.json() as Promise<T>;
}

/** Hands a downloaded file to the browser's "save" flow. */
export function saveFile(file: DownloadedFile): void {
  const url = URL.createObjectURL(file.blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function toQuery(params: Record<string, string | undefined>): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) qs.set(key, value);
  }
  return qs.toString() ? `?${qs.toString()}` : "";
}

export const api = {
  login: (login: string, password: string) =>
    request<LoginResponse>("/auth/login", { method: "POST", body: JSON.stringify({ login, password }) }),

  refresh: (refreshToken: string) =>
    request<{ accessToken: string; refreshToken: string }>("/auth/refresh", {
      method: "POST",
      body: JSON.stringify({ refreshToken }),
    }),

  logout: (refreshToken: string) =>
    request<{ success: true }>("/auth/logout", { method: "POST", body: JSON.stringify({ refreshToken }) }),

  me: (accessToken: string) => request<UserRecord>("/auth/me", {}, accessToken),

  listUsers: (accessToken: string) => request<UserRecord[]>("/users", {}, accessToken),

  createUser: (accessToken: string, input: CreateUserInput) =>
    request<UserRecord>("/users", { method: "POST", body: JSON.stringify(input) }, accessToken),

  updateUser: (accessToken: string, id: string, input: UpdateUserInput) =>
    request<UserRecord>(`/users/${id}`, { method: "PATCH", body: JSON.stringify(input) }, accessToken),

  listRegions: (accessToken: string) => request<Region[]>("/regions", {}, accessToken),

  createRegion: (accessToken: string, name: string) =>
    request<Region>("/regions", { method: "POST", body: JSON.stringify({ name }) }, accessToken),

  listPermissionCatalog: (accessToken: string) => request<PermissionDefinition[]>("/permissions", {}, accessToken),

  listRoles: (accessToken: string) => request<RoleRecord[]>("/roles", {}, accessToken),

  createRole: (accessToken: string, input: RoleInput) =>
    request<RoleRecord>("/roles", { method: "POST", body: JSON.stringify(input) }, accessToken),

  updateRole: (accessToken: string, id: string, input: Partial<RoleInput>) =>
    request<RoleRecord>(`/roles/${id}`, { method: "PATCH", body: JSON.stringify(input) }, accessToken),

  listAuditLog: (accessToken: string, params?: { resource?: string; limit?: number }) =>
    request<AuditLogRecord[]>(
      `/audit-log${toQuery({ resource: params?.resource, limit: params?.limit ? String(params.limit) : undefined })}`,
      {},
      accessToken,
    ),

  listClients: (accessToken: string, params?: { status?: string; search?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set("status", params.status);
    if (params?.search) qs.set("search", params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<ClientRecord[]>(`/clients${suffix}`, {}, accessToken);
  },

  getClient: (accessToken: string, id: string) => request<ClientRecord>(`/clients/${id}`, {}, accessToken),

  createClient: (accessToken: string, input: CreateClientInput) =>
    request<ClientRecord>("/clients", { method: "POST", body: JSON.stringify(input) }, accessToken),

  updateClient: (accessToken: string, id: string, input: Partial<CreateClientInput> & { status?: ClientStatus }) =>
    request<ClientRecord>(`/clients/${id}`, { method: "PATCH", body: JSON.stringify(input) }, accessToken),

  getClientPrices: (accessToken: string, clientId: string) => request<ClientPriceRow[]>(`/clients/${clientId}/prices`, {}, accessToken),

  setClientPrice: (accessToken: string, clientId: string, productId: string, price: number | null) =>
    request<unknown>(`/clients/${clientId}/prices`, { method: "POST", body: JSON.stringify({ productId, price }) }, accessToken),

  listClientPricePeriods: (accessToken: string, filters: { clientId?: string; productId?: string } = {}) =>
    request<ClientPricePeriod[]>(`/client-prices${toQuery(filters)}`, {}, accessToken),

  /** One price, one product, several clients, over a period (`to` omitted — until changed). */
  setClientPrices: (
    accessToken: string,
    input: { clientIds: string[]; productId: string; price: number | null; from: string; to?: string; comment?: string },
  ) => request<{ created: number }>("/client-prices", { method: "POST", body: JSON.stringify(input) }, accessToken),

  getDayPriceTable: (accessToken: string) => request<DayPriceTable>("/client-prices/today", {}, accessToken),
  setDayClientPrices: (accessToken: string, items: { clientId: string; productId: string; price: number | null }[]) =>
    request<{ saved: number }>("/client-prices/today", { method: "POST", body: JSON.stringify({ items }) }, accessToken),
  deleteClientPricePeriod: (accessToken: string, id: string) => request<{ ok: boolean }>(`/client-prices/${id}`, { method: "DELETE" }, accessToken),

  getClientPlans: (accessToken: string, clientId: string, months = 6) =>
    request<SalesPlanRow[]>(`/clients/${clientId}/plans?months=${months}`, {}, accessToken),

  setClientPlan: (accessToken: string, clientId: string, month: string, input: { tonnes: number; amount?: number | null; comment?: string }) =>
    request<unknown>(`/clients/${clientId}/plans/${month}`, { method: "PUT", body: JSON.stringify(input) }, accessToken),

  archiveClient: (accessToken: string, id: string) =>
    request<ClientRecord>(`/clients/${id}/archive`, { method: "POST" }, accessToken),

  createLegalEntity: (accessToken: string, clientId: string, input: CreateLegalEntityInput) =>
    request<LegalEntityRecord>(
      `/clients/${clientId}/legal-entities`,
      { method: "POST", body: JSON.stringify(input) },
      accessToken,
    ),

  listOutlets: (accessToken: string, params?: { clientId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.clientId) qs.set("clientId", params.clientId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<OutletRecord[]>(`/outlets${suffix}`, {}, accessToken);
  },

  createOutlet: (accessToken: string, input: CreateOutletInput) =>
    request<OutletRecord>("/outlets", { method: "POST", body: JSON.stringify(input) }, accessToken),

  listProducts: (accessToken: string, params?: { status?: string; search?: string; kind?: ProductKind }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set("status", params.status);
    if (params?.kind) qs.set("kind", params.kind);
    if (params?.search) qs.set("search", params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<ProductRecord[]>(`/products${suffix}`, {}, accessToken);
  },

  getProduct: (accessToken: string, id: string) => request<ProductRecord>(`/products/${id}`, {}, accessToken),

  createProduct: (accessToken: string, input: CreateProductInput) =>
    request<ProductRecord>("/products", { method: "POST", body: JSON.stringify(input) }, accessToken),

  updateProduct: (accessToken: string, id: string, input: { minStock?: number | null; leadTimeDays?: number | null }) =>
    request<ProductRecord>(`/products/${id}`, { method: "PATCH", body: JSON.stringify(input) }, accessToken),

  getProductPrices: (accessToken: string, id: string) =>
    request<ProductPriceRecord[]>(`/products/${id}/prices`, {}, accessToken),

  addProductPrice: (accessToken: string, id: string, price: number) =>
    request<ProductPriceRecord>(
      `/products/${id}/prices`,
      { method: "POST", body: JSON.stringify({ price }) },
      accessToken,
    ),

  listWarehouses: (accessToken: string) => request<WarehouseRecord[]>("/warehouses", {}, accessToken),

  createWarehouse: (accessToken: string, input: CreateWarehouseInput) =>
    request<WarehouseRecord>("/warehouses", { method: "POST", body: JSON.stringify(input) }, accessToken),

  listStocks: (accessToken: string, params?: { warehouseId?: string; productId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.warehouseId) qs.set("warehouseId", params.warehouseId);
    if (params?.productId) qs.set("productId", params.productId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<StockRecord[]>(`/stocks${suffix}`, {}, accessToken);
  },

  listStockMovements: (accessToken: string, params?: { warehouseId?: string; productId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.warehouseId) qs.set("warehouseId", params.warehouseId);
    if (params?.productId) qs.set("productId", params.productId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<StockMovementRecord[]>(`/stock-movements${suffix}`, {}, accessToken);
  },

  adjustStock: (accessToken: string, input: StockAdjustmentInput) =>
    request<StockRecord>("/stock-adjustments", { method: "POST", body: JSON.stringify(input) }, accessToken),

  listOrders: (accessToken: string, params?: { status?: string; clientId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set("status", params.status);
    if (params?.clientId) qs.set("clientId", params.clientId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<OrderRecord[]>(`/orders${suffix}`, {}, accessToken);
  },

  getOrder: (accessToken: string, id: string) => request<OrderRecord>(`/orders/${id}`, {}, accessToken),

  createOrder: (accessToken: string, input: CreateOrderInput) =>
    request<OrderRecord>("/orders", { method: "POST", body: JSON.stringify(input) }, accessToken),

  confirmOrder: (accessToken: string, id: string) =>
    request<OrderRecord>(`/orders/${id}/confirm`, { method: "POST" }, accessToken),

  // `reason` is required by the backend when cancelling a CONFIRMED order (§36: routes to
  // approval instead of cancelling directly) — optional here since a DRAFT cancel needs none.
  cancelOrder: (accessToken: string, id: string, reason?: string) =>
    request<OrderRecord>(
      `/orders/${id}/cancel`,
      { method: "POST", body: JSON.stringify({ reason }) },
      accessToken,
    ),

  requestOrderEdit: (
    accessToken: string,
    id: string,
    input: { reason: string; comment?: string; desiredShipmentDate?: string },
  ) => request<ApprovalRecord>(`/orders/${id}/request-edit`, { method: "POST", body: JSON.stringify(input) }, accessToken),

  getCurrentCreditLimit: (accessToken: string, legalEntityId: string) =>
    request<CreditLimitRecord | null>(`/legal-entities/${legalEntityId}/credit-limit`, {}, accessToken),

  createCreditLimit: (accessToken: string, legalEntityId: string, input: CreateCreditLimitInput) =>
    request<CreditLimitRecord>(
      `/legal-entities/${legalEntityId}/credit-limits`,
      { method: "POST", body: JSON.stringify(input) },
      accessToken,
    ),

  listApprovals: (accessToken: string, params?: { status?: string; filter?: "requested" | "to-approve" }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set("status", params.status);
    if (params?.filter) qs.set("filter", params.filter);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<ApprovalRecord[]>(`/approvals${suffix}`, {}, accessToken);
  },

  approveApproval: (accessToken: string, id: string, comment?: string) =>
    request<ApprovalRecord>(`/approvals/${id}/approve`, { method: "POST", body: JSON.stringify({ comment }) }, accessToken),

  rejectApproval: (accessToken: string, id: string, comment?: string) =>
    request<ApprovalRecord>(`/approvals/${id}/reject`, { method: "POST", body: JSON.stringify({ comment }) }, accessToken),

  listShipments: (accessToken: string, orderId: string) =>
    request<ShipmentRecord[]>(`/orders/${orderId}/shipments`, {}, accessToken),

  listClientVehicles: (accessToken: string, clientId: string) =>
    request<string[]>(`/orders/vehicles${toQuery({ clientId })}`, {}, accessToken),

  /** Truck, packaging, comment, quantities. A confirmed order's comment/quantities go to approval. */
  updateOrderDetails: (
    accessToken: string,
    orderId: string,
    input: { vehicleNumber?: string; packaging?: OrderPackaging | ""; comment?: string; items?: { orderItemId: string; quantity: number }[]; reason?: string },
  ) =>
    request<{ order: OrderRecord; approvalRequested: boolean }>(`/orders/${orderId}/details`, { method: "PATCH", body: JSON.stringify(input) }, accessToken),

  setOrderVehicle: (accessToken: string, orderId: string, vehicleNumber: string) =>
    request<OrderRecord>(`/orders/${orderId}/vehicle`, { method: "PATCH", body: JSON.stringify({ vehicleNumber }) }, accessToken),

  getWaybill: (accessToken: string, shipmentId: string) =>
    request<WaybillData>(`/shipments/${shipmentId}/waybill`, {}, accessToken),

  listWeighings: (accessToken: string) => request<WeighingRecord[]>("/weighings", {}, accessToken),

  listWeighingOrderLines: (accessToken: string) => request<WeighingOrderLine[]>("/weighings/order-lines", {}, accessToken),

  /** The same waybill, reachable by a weighbridge operator who cannot open orders. */
  getWeighingWaybill: (accessToken: string, shipmentId: string) =>
    request<WaybillData>(`/weighings/waybill/${shipmentId}`, {}, accessToken),

  /** The truck arrived and joins the parking-lot queue. */
  arriveTruck: (accessToken: string, input: ArriveInput) =>
    request<WeighingRecord>("/weighings", { method: "POST", body: JSON.stringify(input) }, accessToken),

  /** First weighing (empty truck) — refused while the client owes money. */
  tareWeighing: (accessToken: string, id: string, tareWeight: number) =>
    request<WeighingRecord>(`/weighings/${id}/tare`, { method: "POST", body: JSON.stringify({ tareWeight }) }, accessToken),

  completeWeighing: (accessToken: string, id: string, grossWeight: number) =>
    request<WeighingRecord>(`/weighings/${id}/complete`, { method: "POST", body: JSON.stringify({ grossWeight }) }, accessToken),

  /** Management lets a blocked truck onto the scale. */
  releaseWeighing: (accessToken: string, id: string, comment?: string) =>
    request<WeighingRecord>(`/weighings/${id}/release`, { method: "POST", body: JSON.stringify({ comment }) }, accessToken),

  cancelWeighing: (accessToken: string, id: string, reason: string) =>
    request<WeighingRecord>(`/weighings/${id}/cancel`, { method: "POST", body: JSON.stringify({ reason }) }, accessToken),

  createShipment: (accessToken: string, orderId: string, input: CreateShipmentInput) =>
    request<ShipmentRecord>(
      `/orders/${orderId}/shipments`,
      { method: "POST", body: JSON.stringify(input) },
      accessToken,
    ),

  getLegalEntityDebt: (accessToken: string, legalEntityId: string) =>
    request<DebtRecord>(`/legal-entities/${legalEntityId}/debt`, {}, accessToken),

  listLegalEntityTransactions: (accessToken: string, legalEntityId: string) =>
    request<FinancialTransactionRecord[]>(`/legal-entities/${legalEntityId}/transactions`, {}, accessToken),

  listDebts: (accessToken: string, params?: { clientId?: string; regionId?: string; onlyOverdue?: boolean }) => {
    const qs = new URLSearchParams();
    if (params?.clientId) qs.set("clientId", params.clientId);
    if (params?.regionId) qs.set("regionId", params.regionId);
    if (params?.onlyOverdue) qs.set("onlyOverdue", "true");
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<DebtListEntry[]>(`/debts${suffix}`, {}, accessToken);
  },

  listPayments: (accessToken: string, params?: { legalEntityId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.legalEntityId) qs.set("legalEntityId", params.legalEntityId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<PaymentRecord[]>(`/payments${suffix}`, {}, accessToken);
  },

  createPayment: (accessToken: string, input: CreatePaymentInput) =>
    request<PaymentRecord>("/payments", { method: "POST", body: JSON.stringify(input) }, accessToken),

  createDebtAdjustment: (accessToken: string, input: CreateDebtAdjustmentInput) =>
    request<FinancialTransactionRecord>(
      "/debt-adjustments",
      { method: "POST", body: JSON.stringify(input) },
      accessToken,
    ),

  listBonusBalances: (accessToken: string) => request<BonusBalanceEntry[]>("/bonuses", {}, accessToken),

  getClientBonuses: (accessToken: string, clientId: string) =>
    request<ClientBonusBalance[]>(`/clients/${clientId}/bonuses`, {}, accessToken),

  listClientBonusTransactions: (accessToken: string, clientId: string) =>
    request<BonusTransactionRecord[]>(`/clients/${clientId}/bonus-transactions`, {}, accessToken),

  createBonusOperation: (accessToken: string, input: CreateBonusOperationInput) =>
    request<BonusTransactionRecord>("/bonus-operations", { method: "POST", body: JSON.stringify(input) }, accessToken),

  listNotifications: (accessToken: string) => request<NotificationRecord[]>("/notifications", {}, accessToken),

  getUnreadNotificationCount: (accessToken: string) =>
    request<{ count: number }>("/notifications/unread-count", {}, accessToken),

  markNotificationRead: (accessToken: string, id: string) =>
    request<NotificationRecord>(`/notifications/${id}/read`, { method: "PATCH" }, accessToken),

  markAllNotificationsRead: (accessToken: string) =>
    request<{ updated: number }>("/notifications/read-all", { method: "POST" }, accessToken),

  getTelegramStatus: (accessToken: string) => request<TelegramStatus>("/telegram/status", {}, accessToken),

  createTelegramLink: (accessToken: string) =>
    request<{ deepLink: string; expiresAt: string }>("/telegram/link", { method: "POST" }, accessToken),

  unlinkTelegram: (accessToken: string) => request<TelegramStatus>("/telegram/unlink", { method: "POST" }, accessToken),

  setTelegramEvents: (accessToken: string, events: string[]) =>
    request<TelegramStatus>("/telegram/events", { method: "PATCH", body: JSON.stringify({ events }) }, accessToken),

  sendTelegramTest: (accessToken: string) => request<{ sent: boolean }>("/telegram/test", { method: "POST" }, accessToken),

  search: (accessToken: string, q: string) => request<SearchResults>(`/search${toQuery({ q })}`, {}, accessToken),

  previewCredit: (accessToken: string, input: { legalEntityId: string; items: { productId: string; quantity: number; price?: number }[] }) =>
    request<CreditPreview>("/orders/credit-preview", { method: "POST", body: JSON.stringify(input) }, accessToken),

  getClientsOverview: (accessToken: string, params: ClientOverviewParams) =>
    request<ClientOverview>(
      `/clients/overview${toQuery({
        page: params.page ? String(params.page) : undefined,
        pageSize: params.pageSize ? String(params.pageSize) : undefined,
        regionId: params.regionId,
        assignedManagerId: params.assignedManagerId,
        status: params.status,
        hasDebt: params.hasDebt ? "true" : undefined,
        hasOverdue: params.hasOverdue ? "true" : undefined,
      })}`,
      {},
      accessToken,
    ),

  getDashboard: (accessToken: string) => request<DashboardData>("/dashboard", {}, accessToken),

  getCashBook: (accessToken: string, from?: string, to?: string) => request<CashBook>(`/cash${toQuery({ from, to })}`, {}, accessToken),

  createCashOperation: (
    accessToken: string,
    input: { type: "OPENING" | "TRANSFER" | "INCOME"; account: CashAccountKind; amount: number; date?: string; comment?: string },
  ) => request<unknown>("/cash/operations", { method: "POST", body: JSON.stringify(input) }, accessToken),

  deleteCashOperation: (accessToken: string, id: string) => request<unknown>(`/cash/operations/${id}`, { method: "DELETE" }, accessToken),

  getOverview: (accessToken: string, from?: string, to?: string) =>
    request<OverviewData>(`/dashboard/overview${toQuery({ from, to })}`, {}, accessToken),

  listSuppliers: (accessToken: string) => request<SupplierRecord[]>("/suppliers", {}, accessToken),

  createSupplier: (accessToken: string, input: { name: string; inn?: string; phone?: string; supplies?: string; comment?: string }) =>
    request<SupplierRecord>("/suppliers", { method: "POST", body: JSON.stringify(input) }, accessToken),

  updateSupplier: (accessToken: string, id: string, input: { name?: string; inn?: string; phone?: string; supplies?: string; comment?: string }) =>
    request<SupplierRecord>(`/suppliers/${id}`, { method: "PATCH", body: JSON.stringify(input) }, accessToken),

  adjustSupplier: (accessToken: string, id: string, input: { amount: number; date?: string; comment: string }) =>
    request<SupplierTransactionRecord>(`/suppliers/${id}/adjustments`, { method: "POST", body: JSON.stringify(input) }, accessToken),

  getRawForecast: (accessToken: string) => request<RawForecastRow[]>("/raw-materials/forecast", {}, accessToken),

  listSuppliersByProduct: (accessToken: string, productId: string) =>
    request<MaterialSupplierRow[]>(`/suppliers/by-product/${productId}`, {}, accessToken),

  paySupplierWithGoods: (
    accessToken: string,
    id: string,
    input: { productId: string; warehouseId: string; quantity: number; price: number; date?: string; comment?: string },
  ) => request<SupplierTransactionRecord>(`/suppliers/${id}/goods-payments`, { method: "POST", body: JSON.stringify(input) }, accessToken),

  listSupplierTransactions: (accessToken: string, id: string) =>
    request<SupplierTransactionRecord[]>(`/suppliers/${id}/transactions`, {}, accessToken),

  recordPurchase: (
    accessToken: string,
    id: string,
    input: { amount: number; date?: string; material?: string; quantity?: number; unit?: string; comment?: string; productId?: string; warehouseId?: string },
  ) => request<SupplierTransactionRecord>(`/suppliers/${id}/purchases`, { method: "POST", body: JSON.stringify(input) }, accessToken),

  paySupplier: (accessToken: string, id: string, input: { amount: number; method: MoneyMethod; date?: string; comment?: string }) =>
    request<SupplierTransactionRecord>(`/suppliers/${id}/payments`, { method: "POST", body: JSON.stringify(input) }, accessToken),

  listExpenses: (accessToken: string, from?: string, to?: string) =>
    request<ExpenseRecord[]>(`/expenses${toQuery({ from, to })}`, {}, accessToken),

  listExpenseCategories: (accessToken: string) => request<string[]>("/expenses/categories", {}, accessToken),

  createExpense: (accessToken: string, input: { category: string; amount: number; method: MoneyMethod; date?: string; comment?: string }) =>
    request<ExpenseRecord>("/expenses", { method: "POST", body: JSON.stringify(input) }, accessToken),

  setCostPrice: (accessToken: string, productId: string, costPrice: number | null) =>
    request<ProductRecord>(`/products/${productId}/cost-price`, { method: "POST", body: JSON.stringify({ costPrice }) }, accessToken),

  listReports: (accessToken: string) => request<ReportListEntry[]>("/reports", {}, accessToken),

  runReport: (accessToken: string, key: string, params: ReportParams) =>
    request<ReportResult>(`/reports/${key}${toQuery({ ...params })}`, {}, accessToken),

  downloadReport: (accessToken: string, key: string, params: ReportParams, format: FileFormat) =>
    download(`/reports/${key}${toQuery({ ...params, format })}`, accessToken),

  listImportTypes: (accessToken: string) => request<ImportTypeInfo[]>("/imports/types", {}, accessToken),

  downloadImportTemplate: (accessToken: string, type: string, format: FileFormat) =>
    download(`/imports/templates/${type}${toQuery({ format })}`, accessToken),

  uploadImport: (accessToken: string, type: string, file: File) =>
    uploadMultipart<ImportUploadResult>("/imports", accessToken, file, { type }),

  uploadContractFile: (accessToken: string, legalEntityId: string, file: File) =>
    uploadMultipart<LegalEntityRecord>(`/legal-entities/${legalEntityId}/contract-file`, accessToken, file),

  uploadProductPhoto: (accessToken: string, productId: string, file: File) =>
    uploadMultipart<ProductRecord>(`/products/${productId}/photo`, accessToken, file),

  /** `url` is what the record stores: `/files/<id>`. */
  downloadFile: (accessToken: string, url: string) => download(url, accessToken),

  confirmImport: (accessToken: string, id: string) =>
    request<ImportRecord>(`/imports/${id}/confirm`, { method: "POST" }, accessToken),

  cancelImport: (accessToken: string, id: string) =>
    request<ImportRecord>(`/imports/${id}/cancel`, { method: "POST" }, accessToken),

  listImports: (accessToken: string) => request<ImportRecord[]>("/imports", {}, accessToken),

  getImport: (accessToken: string, id: string) => request<ImportRecord>(`/imports/${id}`, {}, accessToken),

  getImportLimits: (accessToken: string) => request<{ maxRows: number; maxFileMb: number }>("/imports/limits", {}, accessToken),

  listImportErrors: (accessToken: string, id: string) =>
    request<ImportErrorRecord[]>(`/imports/${id}/errors`, {}, accessToken),

  listExportTypes: (accessToken: string) => request<ExportTypeInfo[]>("/exports/types", {}, accessToken),

  createExport: (
    accessToken: string,
    input: { type: string; format?: FileFormat; filters?: Record<string, string | boolean | undefined> },
  ) => request<ExportRecord>("/exports", { method: "POST", body: JSON.stringify(input) }, accessToken),

  listExports: (accessToken: string) => request<ExportRecord[]>("/exports", {}, accessToken),

  downloadExport: (accessToken: string, id: string) => download(`/exports/${id}/download`, accessToken),
};

export { ApiError };
