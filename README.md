# CRM дистрибуции

Monorepo: NestJS backend (`backend/`) + Next.js frontend (`frontend/`), per the developer
specification (modular monolith, PostgreSQL + Prisma, JWT auth, multi-tenant by `organizationId`).

## Статус: Sprint 11 + доделки перед Sprint 12

Реализовано (всё по плану §95, кроме Sprint 12 — QA и релиз):
- Инфраструктура: backend/frontend skeleton, `docker-compose.yml` + Dockerfiles for staging/production.
- PostgreSQL via Prisma 7 (driver adapter `@prisma/adapter-pg`).
- Авторизация: `POST /auth/login`, `POST /auth/refresh` (rotation), `POST /auth/logout`, `GET /auth/me`.
- Организации (минимально): one seeded tenant, `GET /organizations/me`.
- Пользователи: CRUD scoped to `organizationId` (`/users`), passwords hashed with bcrypt.
- Регионы: minimal reference list (`/regions`).
- **Роли и права (§9–11)**: fixed permission-code catalog in code (`src/permissions/permission-catalog.ts`),
  admin-configurable `Role` + `RolePermission` (code + §10 scope) in the DB, `PermissionsGuard` +
  `@RequirePermission(code)` enforcing it on routes. `GET /permissions` (catalog), `GET/POST/PATCH /roles`.
- **Audit Log (§42)**: `AuditService.record()` called from Users/Roles/Clients/LegalEntities create & update;
  `GET /audit-log` (requires `system.audit`). Append-only at the DB level via a Postgres trigger that rejects
  UPDATE/DELETE on `audit_logs` regardless of role — see `prisma/migrations/20261008101600_audit_log_immutability`.
- **Клиенты и юрлица (§12–13, §68–69)**: `Client` (region, assigned manager, status, contact info) and
  `LegalEntity` (ИНН, банковские реквизиты, договор) models. `GET/POST/PATCH /clients`, `POST /clients/:id/archive`,
  `GET/POST /clients/:id/legal-entities`, `GET/PATCH /legal-entities/:id`.
  **§10 access scope is now actually enforced** (`permission-scope.helper.ts`): a role with `clients.view`
  at `OWN` scope only ever sees clients where it is the assigned manager — verified end-to-end, including
  that a direct `GET /clients/:id` on someone else's client 404s rather than leaking existence.
  `BUSINESS_UNIT` scope currently behaves like `COMPANY` (no filter) since business units aren't modeled yet
  (спецификация §7 explicitly defers this) — documented in the helper, not silently wrong.
- **Торговые точки (§14, §70)**: `Outlet` model — belongs to a client, optional legal entity, own region/assigned
  manager/status. Flat `/outlets` API per spec (not nested under `/clients`, unlike legal entities). Reuses
  `clients.*` permissions (no separate catalog entry for outlets in §11) and §10 scope on its own
  region/manager fields, independent of the parent client's scope — see `outlets.service.ts`.
- **Товары и цены (§15–17, §71)**: `Product` + append-only `ProductPrice` history (a new row per price change,
  never edited). `GET/POST/PATCH /products`, `GET/POST /products/:id/prices`. §11's permission catalog has
  no "Товары" category at all (only "Склад: остатки"), so this adds a new `PRODUCTS` resource
  (`products.view/create/edit`) — a genuine gap-fill, documented inline in `permission-catalog.ts`.
- **Склады, остатки, движения (§18–20, §72)**: `Warehouse`, `Stock` (per warehouse+product, `available =
  onHand − reserved` computed on read), append-only `StockMovement` (INITIAL/RECEIPT/ADJUSTMENT/WRITE_OFF/
  SHIPMENT). `GET/POST /warehouses`, `GET /stocks`, `GET /warehouses/:id/stocks`, `GET /stock-movements`,
  `POST /stock-adjustments`.
- **Заказы и резервирование (§21–25, §73)**: `Order` + `OrderItem`, where `unit` and `price` are frozen onto
  the item at creation (§17: a later price change must never alter an already-placed order — verified).
  `GET/POST/PATCH /orders`, `POST /orders/:id/confirm`, `POST /orders/:id/cancel`. Confirming reserves stock
  for every line atomically; cancelling releases it. Verified end-to-end: ordering more than available
  stock is rejected at creation (§24); confirming moves quantity from "available" to "reserved" without
  touching on-hand; cancelling puts it back.
- **Кредитные лимиты (§33–34, §76)**: `CreditLimit` per legal entity, full history preserved (a new row
  never deletes an old one; "current" = latest `ACTIVE` row by `startDate`). `GET /credit-limits`,
  `GET /legal-entities/:id/credit-limit`, `POST /legal-entities/:id/credit-limits` — the write is gated by
  `finance.credit_limit.edit` (§34: held by roles like Руководитель/Коммерческий директор — enforced via
  granted permissions, never a hardcoded role check), every change hits the Audit Log.
- **Согласования (§36, §78)**: a generic one-step `Approval` (type + status + resource/resourceId + optional
  payload) — "один согласующий достаточно" means any holder of `approvals.approve` may decide it, no
  per-approval assignee. No direct-create endpoint (matches §78 — Approvals are only ever a side effect of
  another action), so `POST /approvals` doesn't exist on purpose.
- **§35 credit-limit check wired into order confirm**: confirming computes текущая задолженность (real as
  of Sprint 8 — see below) + the unshipped remainder of other open orders for that legal entity + the new
  order, against the entity's current limit. Over limit → the order is automatically routed to
  `PENDING_APPROVAL` and an `Approval` is created, instead of failing outright (matches §35's own wording).
  Approving performs the real reservation; rejecting moves the order to `REJECTED` (§23).
- **§37 editing/cancelling a confirmed order**: a direct `PATCH /orders/:id` on anything but `DRAFT` still
  409s, but `POST /orders/:id/request-edit` and cancelling a `CONFIRMED` order both file an `Approval`
  (`ORDER_EDIT` / `ORDER_CANCEL`) instead of acting immediately; the order is only touched once approved.
  Verified: a confirmed order's reservation stays untouched while an `ORDER_CANCEL` approval is pending,
  and releases only on approval.
- **Частичные отгрузки, закрытие заказов, задолженность (§26–29, §74–75)**: `Shipment` + `ShipmentItem`
  (each ships specific quantities against specific `OrderItem`s), and an append-only `FinancialTransaction`
  ledger — debt is never a stored/editable number, always `SUM(amount)` for a legal entity. Recording a
  shipment does all four of §27's effects atomically: decreases on-hand stock, decreases the reservation,
  creates `SHIPMENT_DEBT`, recalculates the order to `PARTIALLY_SHIPPED` or `CLOSED`. `GET/POST
  /orders/:id/shipments`, `GET /shipments/:id`, `GET /legal-entities/:id/debt`,
  `GET /legal-entities/:id/transactions`. §26's own worked example (100т ordered, shipped 40+30+30) was
  run verbatim end-to-end: debt accumulated to exactly 73,500,000 (order total), status went
  PARTIALLY_SHIPPED → PARTIALLY_SHIPPED → CLOSED precisely as specified, and a fourth shipment attempt on
  the closed order correctly 409s. §35's credit-limit check now uses this real ledger instead of a
  placeholder — confirmed this closes the loop: with real debt on the books, that legal entity's next
  order correctly required approval again.
- **Оплаты, просрочка, корректировки (§30–32, §75)**: `Payment` (own entity with `method`/`paymentDate`,
  per §31's field list) writes a matching negative `FinancialTransaction(PAYMENT)` so debt stays one source
  of truth. `GET/POST /payments`, `POST /debt-adjustments` (signed — §32: "ошибка исправляется обратной
  операцией", never an edit to an existing row), `GET /debts` (§57's screen, filterable by client/region/
  manager/`onlyOverdue`). §30's 7-day rule is a **FIFO aging calculation**, not a flag on the debt total:
  `getDebtBreakdown()` walks a legal entity's ledger oldest-first, applying every credit (payment/write-off/
  negative adjustment) against the oldest open debit before moving to the next — standard AR-aging
  semantics, so a payment always clears the longest-outstanding debt first. "Дней просрочки" is days *past*
  the 7-day threshold (a 10-day-old unpaid debit is 3 days overdue, not 10) — caught this exact off-by-7
  bug during testing and fixed it before relying on the number anywhere. Verified end-to-end with seeded
  backdated transactions: a 10-day-old debit showed `daysOverdue: 3`; paying part of it reduced the overdue
  remainder correctly; `GET /debts?onlyOverdue=true` filtered to just the affected legal entity.
- **Бонусы (§38–40, §60, §77)**: append-only `BonusTransaction` ledger (ACCRUAL / USE / ADJUSTMENT /
  WRITE_OFF / EXPIRATION) storing exactly §40's field list. A balance is never stored — always
  `SUM(quantity)` grouped by client **and unit**, so §39 holds by construction: "20 тонн" and
  "1 000 000 сум" are two separate balances (критический тест №15 — verified). `GET /bonuses` (§60's
  columns: клиент, баланс, единица, последняя операция), `GET /clients/:id/bonuses`,
  `GET /clients/:id/bonus-transactions`, `POST /bonus-operations`. Which permission the POST needs
  depends on the operation type in the body (`bonuses.accrue` / `.use` / `.adjust` / `.writeoff`), so
  it is checked in the service rather than by `@RequirePermission`; "истечение" has no code of its own
  in §11 and reuses `bonuses.writeoff`. Units are normalised (trim + lowercase) so "Тонна " and "тонна"
  don't silently split into two balances. A balance can't go below zero: the check and the insert run in
  one transaction under a per-(client, unit) `pg_advisory_xact_lock`, so two simultaneous "use" requests
  can't both pass — verified with 5 parallel requests for 4 т against a 12 т balance: exactly 3 were
  recorded and the balance ended at 0. §24's check №10 is wired into order creation: an order flagged
  `useBonus` is rejected when the client has no positive bonus balance in any unit.
- **Уведомления (§41, §79)**: `Notification` per user, `GET /notifications`, `GET /notifications/unread-count`,
  `PATCH /notifications/:id/read`, `POST /notifications/read-all` (no permission code — everyone manages
  their own; someone else's id 404s). Events wired:
  - *новое согласование* → every holder of `approvals.approve` except the requester;
  - *согласование одобрено / отклонено* → the requester (with the approver's comment);
  - *новый заказ* → the order's assigned manager, when somebody else created it for them;
  - *изменение статуса* (confirmed, cancelled, rejected, partially shipped, closed) → the assigned
    manager, unless they made the change themselves;
  - *приближение к кредитному лимиту* → holders of `finance.credit_limit.edit`, once a confirmation
    brings debt + unshipped open orders to ≥ 80 % of the limit (`credit_limit.exceeded` above 100 %,
    reachable when an approver lets an over-limit order through).
  Sending is best-effort by design: it happens after the business transaction has committed, and a
  failure is logged instead of turning a successful order/approval/shipment into a 500. All seven
  flows verified end-to-end across three users (admin, manager, director).
- **Импорт (§43–45, §81, §100)**: Excel (.xlsx) и CSV для всех восьми типов из §43 — клиенты, юрлица,
  торговые точки, товары, начальные остатки, начальная задолженность, кредитные лимиты, бонусы. Процесс
  ровно по §44: `GET /imports/types` (типы и их колонки) → `GET /imports/templates/:type` (шаблон: лист с
  заголовками + лист «Инструкция») → `POST /imports` (multipart; проверка структуры и данных, **в CRM
  ничего не пишется** — возвращается предпросмотр и ошибки по строкам) → `POST /imports/:id/confirm`
  (запись) или `/cancel`. История — `GET /imports`, `GET /imports/:id`, `GET /imports/:id/errors`
  (§45: номер строки, причина, исходные данные).
  - Запись идёт через те же сервисы, что и ручной ввод (`ClientsService.create`, `StockService.adjust`,
    `BonusesService.create`…), строка за строкой: импортированная запись проходит те же правила и
    получает ту же запись в Audit Log, а одна плохая строка не срывает остальные.
  - Отдельного права «импорт» в §11 нет (кроме склада), поэтому тип импорта требует права на создание
    того же вручную: `clients.create`, `products.create`, `warehouse.import`, `finance.debt.adjust`,
    `finance.credit_limit.edit`, `bonuses.accrue`. §10 соблюдается: менеджер с областью «свои» не может
    импортом завести клиента на другого менеджера — проверено.
  - **Защита от повторной загрузки** (главный риск импорта — задвоить данные): клиенты, юрлица, точки,
    товары — по естественным ключам (название / ИНН у клиента / артикул), в т.ч. дубли внутри файла;
    остатки — только если по товару на складе ещё нет остатка; начальная задолженность — одна на
    юрлицо; лимиты и бонусы, где ключа нет, — тот же файл (sha256) второй раз не принимается. Двойной
    клик по «подтвердить» не запишет строки дважды (атомарная смена статуса).
  - Читаются CSV в UTF-8 и windows-1251 (обычный «CSV» русского Excel), разделители `;` `,` и таб,
    числа вида `1 000,50`, даты `ДД.ММ.ГГГГ`. У начальной задолженности есть «дата возникновения» — от
    неё считается просрочка §30 (проверено: долг 20-дневной давности показал 13 дней просрочки).
- **Экспорт (§46–47, §82)**: `.xlsx` (основной) и `.csv` для всех одиннадцати наборов §46 — клиенты,
  заказы, товары, остатки, движения, задолженность, оплаты, лимиты, бонусы, согласования, аудит.
  `GET /exports/types`, `POST /exports` ({type, format, filters}), `GET /exports`, `GET /exports/:id`,
  `GET /exports/:id/download`. Строки берутся теми же scoped-запросами, что и экраны, поэтому «экспорт
  учитывает текущие фильтры и права» выполняется по построению; где в §11 есть право «Экспорт», оно
  требуется *вместе* с «Просмотр». Файл видит и скачивает только тот, кто его сформировал. Каждая
  выгрузка пишется в Audit Log (кто, что, с какими фильтрами). В CSV текстовые ячейки, начинающиеся с
  `= + - @`, экранируются (CSV-injection — названия клиентов и комментарии вводят пользователи).
- **Отчёты (§62, §80)**: `GET /reports` (доступные отчёты) и `GET /reports/:key?from=&to=&groupBy=`;
  `&format=xlsx|csv` отдаёт ту же таблицу файлом. Все отчёты одной формы (колонки + строки + итоги):
  `sales` (по дням / клиентам / менеджерам / регионам / товарам), `products`, `managers`, `debts`,
  `overdue`, `payments`, `stocks`, `stock-movements`, `shipments`, `bonuses`, `approvals` — это все
  семь маршрутов §80 плюс четыре, которые есть на экране §62, но не в §80.
  **«Продажи» ≠ «отгружено»** (§49 называет их отдельно, но не определяет): продажи — подтверждённые
  заказы по дате заказа (черновики, «на согласовании», отменённые и отклонённые не считаются);
  отгружено — отгрузки по дате отгрузки. Сверено с экраном заказов: 4 заказа на 102 900 000.
- **Dashboard (§49–50)**: `GET /dashboard` — показатели (продажи сегодня / за месяц, заказы, отгружено,
  задолженность, просрочка, активные клиенты, согласования), графики (по дням за 30 дней; за месяц по
  регионам, менеджерам, товарам) и блок «Требуют внимания» (просрочка, кредитные лимиты, согласования,
  низкие остатки). Один endpoint на оба дашборда: каждый блок считается в области видимости (§10)
  права соответствующего экрана и равен `null`, если права нет, — руководитель видит компанию,
  менеджер с областью «свои» — «мои продажи, мои клиенты», без единой проверки роли в коде.
  «Сегодня» и периоды отчётов считаются по `BUSINESS_TIME_ZONE` (Asia/Tashkent), а не по зоне сервера.
- **§10 для финансов (исправление Sprint 9)**: `GET /debts` и `GET /payments` раньше отдавали всю
  компанию независимо от области права `finance.debt.view`; теперь ограничены ею, как и отчёты.
- **Минимальный остаток товара**: `Product.minStock` (карточка товара, импорт, экспорт). Блок Dashboard
  «Низкие остатки» теперь сравнивает доступное количество с минимумом *этого* товара; общий порог в
  10 единиц остался только для товаров, где минимум не задан.
- **Уведомление о просроченной задолженности (§41)** — единственное событие, вызванное временем, а
  не действием: `OverdueDebtReminderService` каждое утро в 09:00 (`BUSINESS_TIME_ZONE`) находит юрлица
  с просрочкой (те же FIFO-цифры §30, что на экране) и сообщает тем, кому этот долг можно видеть:
  держателям `finance.debt.view` в пределах их области §10. Об одном юрлице одному человеку — не чаще
  раза в 7 дней. `POST /notifications/overdue-check` (`system.settings`) запускает проверку сразу.
- **Пользователи, роли, регионы, история действий (§48, §63–64)**: экраны «Пользователи» (создание,
  роль, регион, блокировка, новый пароль), «Роли и права» (конструктор §64: действие × объект ×
  область доступа), «История действий». Правила на сервере: роль и регион должны принадлежать той же
  организации (иначе чужой `roleId` был бы выдачей прав между арендаторами); нельзя изменить
  собственную роль или статус, нельзя убрать `system.roles` у роли, которую держишь сам (защита от
  самоблокировки); блокировка и смена пароля отзывают refresh-токены; в Audit Log пишется факт смены
  пароля, но не пароль и не хэш.
- **§10 для действий, а не только для просмотра**: раньше область доступа учитывалась по праву
  «Просмотр», поэтому «Подтверждение: только свои» рядом с «Просмотр: вся компания» позволяло
  подтвердить чужой заказ. Теперь изменение записи требует попадания и в область просмотра, и в
  область самого действия (`buildActionScopeWhere`): правка/архив клиента, юрлица и точки, правка/
  подтверждение/отмена/отгрузка заказа, оплата, корректировка долга, кредитный лимит, чтение долга и
  леджера одного юрлица. Создание проверяет, что новая запись попадёт в область создающего
  (`assertCreatableInScope`). `buildScopeWhere` стал fail-closed: право, которого у пользователя нет,
  не даёт ничего (раньше — всю компанию, и держалось это только на guard'ах маршрутов). У
  `CreditLimitsService.create` не было проверки организации юрлица вовсе — добавлена. Права склада и
  согласований в каталоге помечены как не имеющие области: её там не к чему применить, и редактор
  ролей больше не предлагает выбор, который ни на что не влияет.
- **Файлы (§13 договор, §15 фото)**: `POST /legal-entities/:id/contract-file` (PDF/JPG/PNG/DOC/DOCX,
  до 10 МБ), `POST /products/:id/photo` (JPG/PNG/WEBP, до 5 МБ), `GET /files/:id`. Тип определяется по
  первым байтам файла, а не по имени или заявленному Content-Type. Файл читается только через то, к
  чему он прикреплён, с правом и областью того экрана: договор — `clients.view` в области клиента,
  фото — `products.view`; «любой файл по id» не существует. `contractFileUrl` / `photoUrl` больше
  нельзя задать текстом через API — только загрузкой. Хранение — диск (`STORAGE_DIR/uploads`).
- **Swagger (§96)**: `/api/docs` (и `/api/docs-json`) — 96 операций; тела запросов описывает
  compiler-плагин `@nestjs/swagger` прямо по DTO и их class-validator-правилам, так что документация
  не расходится с кодом. В production выключен, пока не задан `SWAGGER_ENABLED=true`.
- **Telegram (§41)**: канал включается переменной `TELEGRAM_BOT_TOKEN`. Привязка — одноразовой
  ссылкой `t.me/<бот>?start=<код>` из раздела «Уведомления»: пользователь нажимает Start, бот получает
  код и связывает чат с тем, кто вошёл в CRM (никто не вводит chat id, код живёт 15 минут и работает
  один раз, групповые чаты игнорируются). Пользователь сам выбирает, какие события дублировать
  (`GET /telegram/status`, `POST /telegram/link|unlink|test`, `PATCH /telegram/events`). Отправка не
  ждётся и не может сорвать бизнес-операцию; если пользователь заблокировал бота, чат отвязывается.
  Бот опрашивается long polling'ом — публичный адрес не нужен, но **один экземпляр backend на бота**.
- Frontend: login page, **dashboard (§49–50)**, users page (list with role column), clients list + detail page (legal entities
  *with inline credit-limit editor and current debt*, outlets sections), products list + detail page (price
  history), warehouses list + detail page (stock table, adjust-stock form, movement history), orders list +
  create form (multi-line items) + detail page (confirm/cancel/request-edit via inline forms, shipment
  creation with per-line remaining-quantity inputs, shipment history), approvals page (§61's two tabs: "Мне
  на согласование" / "Мои запросы", approve/reject), **debts page (§57: overdue amount + days, "только
  просроченные" filter), payments page (§58: client→legal-entity cascading create form)**, **bonuses
  page (§60 table) + per-client bonus card (balances per unit, operation form, movement history), bonuses
  line on the client card, notifications page (unread filter, mark read / mark all read, "Открыть" link to
  the order/approvals/debts) and an unread badge in the header**, **reports page (отчёт + группировка +
  период → таблица с итогами → Excel/CSV), import/export page (мастер импорта в 4 шага с предпросмотром
  и ошибками по строкам, история импортов, выгрузка любого набора), кнопка «Экспорт в Excel» с текущими
  фильтрами на экранах клиентов, заказов и задолженности; меню показывает только разделы, на которые
  у пользователя есть права (§48)**, session persisted via refresh token.

  *Caught during testing (Sprint 7)*: the order-cancel and request-edit flows were originally built on
  `window.prompt()` for the reason text. It throws `"prompt() is not supported"` in this project's browser
  testing environment and is poor UX regardless (inconsistent across real browsers, unstyled, blocks the
  main thread) — replaced with inline forms consistent with the rest of the app, then re-verified live.

Не реализовано: Sprint 12 (QA, security review, нагрузочное тестирование, релиз).

Что осталось непроверенным или упрощённым в доделках:
- **Telegram проверен только на локальной имитации Bot API**, не на настоящем боте: токена нет. Вся
  логика (привязка, выбор событий, доставка, блокировка бота) прошла на подставном сервере, отвечающем
  как `api.telegram.org`; первая проверка с реальным токеном — за владельцем бота.
- **Файлы лежат на диске**, а не в S3-совместимом хранилище из ТЗ; заменённый файл становится
  недоступным, но с диска не удаляется.
- **Планировщик и опрос Telegram рассчитаны на один экземпляр backend.** При нескольких экземплярах
  утреннее уведомление о просрочке ушло бы от каждого (дедупликация по базе это в основном гасит, но
  не атомарно), а опрос бота конфликтовал бы — нужна блокировка или очередь.
- **Склад и согласования не делятся по области доступа** (см. выше) — у склада есть регион, и
  «склады своего региона» было бы естественным продолжением.
- Удаления ролей нет (только правка); раздел «Настройки» из §65 отдельным экраном не собран — его
  части живут там, где используются (регионы — в «Пользователях», Telegram — в «Уведомлениях»).

Осознанные пробелы Sprint 11:
- **Нет очереди (BullMQ/Redis).** §47 и §86 требуют фоновых импортов и экспортов; сейчас оба выполняются
  внутри серверного процесса. Импорт принимает файл до **10 000 строк и 20 МБ** (`IMPORT_MAX_ROWS`,
  `IMPORT_MAX_FILE_MB`). Предел задаёт время записи, а не размер: замерено ~60 мс на строку на локальной
  `prisma dev`-базе, т.е. около минуты на тысячу строк и ~10 минут на полный файл; на настоящем
  PostgreSQL в разы быстрее. Чтобы долгая загрузка не выглядела зависшей и не терялась:
  импорт получает статус `PROCESSING` и каждые 25 строк сохраняет прогресс, экран показывает
  «Обработано X из N»; запись продолжается, даже если закрыть страницу (проверено обрывом соединения);
  импорт, оборванный перезапуском сервера, при старте помечается `INTERRUPTED` («загружен не весь»),
  а не висит «загружается» вечно. За reverse-proxy с коротким таймаутом ответа (nginx по умолчанию
  60 с) запрос подтверждения оборвётся раньше, чем импорт закончится, — сам импорт при этом дойдёт до
  конца, но для production это ещё один довод сделать очередь. Экспорт не шлёт уведомление «файл
  готов» — он просто сразу скачивается. Модель `Export` (статус `PENDING`, отдельный endpoint
  скачивания) уже рассчитана на то, чтобы очередь встала без переделки API.
- **Файл импорта не сохраняется** (§45 «храним файл») — хранятся его имя, хэш и исходные данные каждой
  ошибочной строки; сам файл негде держать, пока нет файлового хранилища. Файлы экспорта лежат на диске
  в `STORAGE_DIR` и не чистятся автоматически.
- **Отчёты агрегируют в памяти**, а не `GROUP BY` в SQL, и списки по-прежнему без серверной пагинации —
  на объёмах MVP это нормально, но это ровно та «оптимизация отчётов», которую §86 ждёт позже.
- **Пользователей, склады и регионы импортировать нельзя** — §100 упоминает их в миграции данных, но
  §43 в список импорта не включает; их немного, заводятся вручную.
- `exceljs` тянет транзитивную `uuid` с уязвимостью уровня moderate (`npm audit`) — в код она не
  попадает (затронуты v3/v5/v6, используется v4), но это пункт для security review Sprint 12.

Осознанные пробелы Sprint 10:
- **80 %** для «приближения к кредитному лимиту» — наше решение, в ТЗ порог не указан
  (`CREDIT_LIMIT_WARNING_RATIO` в `orders.service.ts`).
- Автоматической формулы начисления бонусов нет (§40 прямо выносит её за MVP); флаг заказа `useBonus`
  сам бонусы не списывает — операция «использование» проводится вручную и может ссылаться на заказ.
- `BONUS_ADJUSTMENT` approval type and `INITIAL_DEBT`/`WRITE_OFF` transaction types: начальная
  задолженность теперь создаётся импортом; `BONUS_ADJUSTMENT` и `WRITE_OFF` по-прежнему ничем не
  создаются (корректировка бонусов применяется сразу под `bonuses.adjust`; §32's "списание" долга —
  отрицательная `ADJUSTMENT`).

## Дизайн

Внешний вид — по макету владельца (canvas «CRM для дистрибуции»): тёплая светлая тема по умолчанию
и тёмная за кнопкой «Тема», шрифт Source Sans 3, скруглённые кнопки-«пилюли», карточки с радиусом 16.

- **Токены** — `frontend/src/app/globals.css`: все цвета, радиусы и размеры оболочки объявлены
  CSS-переменными (`:root` — светлая тема, `:root[data-theme="dark"]` — тёмная). Ни одна страница не
  называет цвет сама; выбранная тема хранится в `localStorage` и применяется до первой отрисовки.
- **Оболочка** — `components/app-header.tsx`: боковое меню из восьми пунктов, как на макете, и верхняя
  строка (поиск, тема, уведомления, «Новый заказ»). Всё меню §48 на месте: узкие разделы держат
  соседние экраны вкладками под заголовком («Склад» → Товары / Склады; «Долги и оплаты» →
  Задолженность / Оплаты / Бонусы; «Настройки» → Пользователи / Роли / Импорт-экспорт / История).
- **Кирпичики** — классы `.btn`, `.input`, `.card`, `.badge`, `.chip`, `.tabs`, `.hint`, `.kpis`,
  `.calc` и др. в том же файле; названия повторяют макет. Старые экраны пока используют
  инлайн-объекты из `lib/ui-styles.ts`, которые выглядят так же.
- **Собрано по макету:** «Обзор», «Клиенты», «Заказы», «Новый заказ», вход. **Ещё не доведено
  вручную** (перекрашено общими стилями, но раскладка прежняя): карточка клиента с вкладками,
  карточка заказа, «Согласования» со списком и деталями, остальные экраны.
- Три функции, пришедшие из макета: общий поиск (`GET /search`), расчёт «Хватит ли лимита?» прямо в
  форме заказа (`POST /orders/credit-preview` — та же формула §35, что и при подтверждении; суммы
  долга видит только тот, кому разрешён `finance.debt.view`), список клиентов с долгом, просрочкой,
  бонусом, состоянием, фильтрами и страницами (`GET /clients/overview`).
- С макета сознательно убрано (расходится с ТЗ или требует новых сущностей): оплата, привязанная к
  заказу; машины и статус «в пути» у отгрузки (отложено владельцем на потом); заказ сверх остатка;
  согласование скидок.

## Структура

```text
crm-distribution/
  backend/    NestJS + Prisma (API на /api/v1)
  frontend/   Next.js (App Router)
  docker-compose.yml
```

## Запуск в разработке

### Вариант A — без Docker (использовался при разработке)

Требуется только Node.js. Локальный Postgres поднимается самим Prisma (`prisma dev`), без
установки PostgreSQL отдельно.

```bash
# 1. Backend
cd backend
npm install
npx prisma dev --detach        # поднимает локальный Postgres на 127.0.0.1, печатает connection string
# создать .env на основе .env.example: подставить DATABASE_URL, SHADOW_DATABASE_URL и DATABASE_POOL_MAX=1 — см. ниже
npx prisma db push             # применяет schema.prisma к БД напрямую — см. примечание про `prisma dev` ниже
npm run prisma:seed            # создаёт тестовую компанию, роли и тестовых пользователей (см. «Тестовый вход»)
npm run start:dev              # API на http://localhost:4100/api/v1
                               # (выгрузки складываются в backend/storage — см. STORAGE_DIR в .env.example)

# 2. Frontend (в отдельном терминале)
cd frontend
npm install
cp .env.example .env.local     # NEXT_PUBLIC_API_URL уже указывает на :4100
npm run dev                    # UI на http://localhost:3200
```

> **Примечание про `npx prisma dev`:** его bundled локальный Postgres (не ванильный Postgres —
> своя WAL-реализация) не создаёт/не сохраняет надёжно таблицу `_prisma_migrations`, из-за чего
> `prisma migrate dev` падает с P3005 ("schema is not empty") даже на пустой shadow-базе, а в одной
> из попыток тихо откатил данные. Рабочий воркflow в этом окружении: менять `schema.prisma` →
> `npx prisma db push` (или `prisma migrate diff ... --script` + `prisma db execute --file` для
> миграции, которую хочется сохранить в истории, как уже сделано для всех текущих файлов в
> `prisma/migrations/`). Против настоящего Postgres (Docker/Postgres.app/managed) `migrate dev`
> должен работать штатно.
>
> Тот же сервер — один встроенный движок, и запросы, пришедшие по нескольким соединениям
> одновременно, у него перемешиваются: "Connection terminated unexpectedly", "unnamed prepared
> statement does not exist", "bind message supplies 2 parameters…". На практике это значило, что
> пачка параллельных запросов изредка отдавала 500, а во время длинного импорта падал почти каждый
> посторонний запрос. Решение — **`DATABASE_POOL_MAX=1`** в `.env` для этой базы: одно соединение,
> запросы идут по очереди (с ним 15 параллельных `GET /orders`, 5 параллельных списаний бонусов и
> опрос прогресса во время импорта проходят без единой ошибки, а импорт стал вдвое быстрее). Одно
> соединение безопасно только потому, что ни один `$transaction`-callback не обращается к
> `this.prisma` в обход `tx` (иначе транзакция ждала бы соединение, которое сама держит) —
> проверено по всем десяти транзакциям в коде, и это правило нужно соблюдать дальше. Против
> настоящего PostgreSQL ограничение не нужно: по умолчанию пул — 10 соединений.

### Вариант B — Docker Compose (для STAGING/PRODUCTION-подобного окружения)

```bash
docker compose up --build
```

Поднимет Postgres, Redis, backend (:4100) и frontend (:3200). Перед первым запуском нужно
применить миграции и засеять БД (`docker compose exec backend npx prisma migrate deploy` и
`docker compose exec backend npm run prisma:seed`) — против настоящего Postgres в контейнере
`migrate deploy` безопасен и не должен упираться в проблему выше.

## Тестовый вход

- `admin` / `admin12345` — роль «Администратор» (все права).
- `director` / `director12345` — роль «Руководитель»: видит всё, согласует запросы, меняет кредитные
  лимиты, но не создаёт заказы и не проводит бонусные операции. Нужен как второй согласующий —
  уведомления не отправляются тому, кто сам вызвал событие, поэтому с одним `admin` их некому получать.
- Сид также создаёт роль «Менеджер» (пример ограниченной роли: только просмотр/создание своих
  клиентов и заказов); пользователи и роли заводятся на экранах «Пользователи» и «Роли и права».

Локальная база очищена 2026-10-09 по просьбе владельца: в ней нет ни одной тестовой записи —
только организация, регион «Ташкент», четыре роли (Администратор, Руководитель, Менеджер,
Кладовщик) и пользователи `admin` и `director`. Числа и названия из описаний проверок выше
(заказы ORD-00001…, «OOO Stroymaterialy» и т.п.) относятся к удалённым тестовым данным.

## Весовая (добавлено 2026-10-13)

Отгрузку на заводе оформляет оператор весов, а не менеджер. Экран `/weighing`: «Машина приехала» →
вес пустой (тара) → погрузка → вес гружёной (брутто) → нетто = брутто − тара становится отгрузкой
по строке заказа (списание со склада, долг клиента, статус заказа — как при обычной отгрузке).
Веса в тоннах; товары не по весу (штуки, мешки) через весовую не идут. Больше остатка по заказу
отгрузить нельзя. Права `weighing.view` / `weighing.manage`, роль «Оператор весов». В отгрузке
хранятся машина, водитель, телефон; накладная печатается со страницы `/shipments/<id>/print`.
Проверка без записи в рабочую базу: отдельный сервер `npx prisma dev -n selftest` + второй backend.

Очередь (2026-10-17): «Машина приехала» ставит машину в очередь на парковке (QUEUED). Взвесить
пустую (`POST /weighings/:id/tare`) можно, только если у юрлица клиента долг ≤ 0; иначе машина
ждёт оплату. В заказе есть «Как грузить»: навал / мешок (`Order.packaging`).

## Поставщики и расходы (добавлено 2026-10-30, проверено и доработано 2026-11-10)

Экран `/suppliers` (вкладка в «Долги и оплаты»): поставщики сырья и наши расчёты с ними. Долг
поставщику нигде не хранится числом — это `SUM(amount)` по журналу `SupplierTransaction`, как долг
клиента: приход сырья `PURCHASE` (+), оплата `PAYMENT` (−), корректировка `ADJUSTMENT` (±).
Больше нуля — мы должны, меньше — наша предоплата.

- **Приход сырья** (`POST /suppliers/:id/purchases`): если выбран товар-сырьё (`Product.kind = RAW`)
  и склад, в одной транзакции пишутся и долг поставщику, и приход на склад (`StockMovement RECEIPT`).
  Без товара — просто долг (услуга, электроэнергия и т.п.).
- **Оплата** (`POST /suppliers/:id/payments`): наличные или перечисление; попадает в «Расход денег»
  на Обзоре. Корректировки туда не попадают — это не движение денег.
- **Корректировка** (`POST /suppliers/:id/adjustments`): ошибку в приходе или оплате исправляют
  новой записью на разницу, старые записи не меняются. Причина обязательна, ноль запрещён.
- **Изменить** (`PATCH /suppliers/:id`): название, что поставляет, ИНН, телефон.
- У прихода, оплаты, корректировки и расхода можно указать дату; дата в будущем отклоняется
  (сравнение по дню в `BUSINESS_TIME_ZONE`). Пусто — сегодня.
- Названия сравниваются без учёта регистра и лишних пробелов: «ООО Клинкер» и « ооо  клинкер »
  считаются одним поставщиком, иначе его долг раскололся бы на две карточки. Пустое название запрещено.
- `/expenses` — прочие расходы (зарплата, топливо, ремонт…) по категориям.
- Права: `suppliers.view` (смотреть поставщиков, расходы, прибыль), `suppliers.edit` (всё остальное).

Ещё не сделано: архивирование поставщика (поле `isArchived` есть, но экрана и endpoint нет).

## Демо-данные (добавлено 2026-11-10)

`backend/scripts/demo-data.mjs` заполняет работающий backend через его же API (поэтому долги,
остатки, статусы и уведомления считает настоящая бизнес-логика): 4 региона, 15 клиентов с юрлицами,
лимитами и точками, 5 новых товаров (2 готовых + 3 сырья), второй склад, ~50 заказов за 2 месяца
с отгрузками, оплатами, просрочками, согласованиями и отменами, бонусы, 4 поставщика, расходы,
машина в очереди на весовой. API всегда ставит «сейчас», поэтому скрипт проходит дни по очереди и
записывает окно времени каждого дня, а `demo-data-backdate.mjs` переносит строки на их дни
(кроме `audit_logs` — журнал неизменяемый, там остаётся реальное время загрузки).

```bash
cd backend
node scripts/demo-data.mjs
DATABASE_URL=postgres://… node scripts/demo-data-backdate.mjs
```

Откат: перед загрузкой делается JSON-копия всех таблиц; `restore-json-backup.mjs` очищает таблицы
и возвращает её (`DATABASE_URL=… node scripts/restore-json-backup.mjs <файл>`). Копия от
2026-11-10 — `~/crm-distribution-backups/before-demo-2026-11-10.json`. `pg_dump` 16 с базой
`prisma dev` (Postgres 17) не работает, поэтому копия JSON.

Демо-пользователи (пароль = логин + `12345`): `manager1`, `manager2`, `manager3` — роль «Менеджер»,
`weigher` — «Оператор весов».

## Дилеры, цена в заказе, оплата цементом, отчёт смены (добавлено 2026-11-11)

- **Дилеры и их клиенты.** У клиента есть поле «Дилер». Клиент дилера в базе только для информации: заказы, оплаты и долг ведутся на дилере, поэтому в форме заказа клиентов дилеров нет. В списке клиентов они показаны под своим дилером, в карточке дилера есть блок «Клиенты дилера». Иерархия в один уровень. В импорте клиентов есть необязательная колонка «Дилер».
- **Цена в заказе.** Цена из прайса подставляется сама, менеджер может изменить её в строке. Цена прайса хранится рядом (`order_items.list_price`) и видна в заказе как «по прайсу …».
- **Оплата цементом.** На странице поставщиков кнопка «Оплата цементом» списывает готовый товар со склада и уменьшает долг поставщику на количество × цену (`MoneyMethod.GOODS`). В расходы денег на обзоре это не попадает.
- **Поставщики сырья.** В карточке сырья показано, кто сколько его привёз, на какую сумму и по какой средней цене.
- **Расход сырья за смену.** Тип импорта `production_use`: колонки «Дата, Смена, Склад, Сырьё, Количество, Комментарий». Каждая строка списывает сырьё со склада движением `PRODUCTION_USE`. Остаток проверяется по всему файлу, а один и тот же файл повторно не загружается. Кнопка «Отчёт смены из Excel» есть на складе во вкладке «Сырьё».
- **Прогноз для закупа сырья.** `GET /raw-materials/forecast` (право `warehouse.view`). Расход в день считается как среднее за весь период: сумма движений `PRODUCTION_USE` делится на число дней от первого списания до сегодня. Отсюда «хватит на N дней» (остаток по всем складам ÷ расход в день) и примерная дата окончания. У сырья есть поле «Срок поставки, дней» (`products.lead_time_days`), из него получается «заказать до» = дата окончания − срок. Статусы: «Заказать сейчас», «Скоро заказывать» (осталось не больше 7 дней до даты заказа), «Хватает», «Нет данных о расходе». Импорт отчёта смены записывает списание датой смены, а не датой загрузки, поэтому отчёты за прошлые дни можно загружать пачкой, и среднее не исказится. Где смотреть: склад → «Сырьё» → «Прогноз для закупа» и карточка сырья.

## Цены дилеров и план продаж (добавлено 2026-11-12)

- **Цена для клиента** (`client_prices`): своя цена клиента (дилера) на товар; действует последняя запись,
  `price = null` — снова общий прайс. В новом заказе строка берёт её по умолчанию (иначе прайс),
  цена, введённая менеджером руками, важнее. Карточка клиента → «Цены для клиента». Менять — право
  `products.price.edit`. `GET/POST /clients/:id/prices`.
- **План продаж** (`sales_plans`): тонны (и, если нужно, сумма) на месяц `ГГГГ-ММ`. Факт = отгрузки
  клиенту за этот месяц. Карточка клиента → «План продаж» (текущий месяц + 6 последних). Право
  `clients.plan.edit` (Администратор, Руководитель). `GET /clients/:id/plans`, `PUT /clients/:id/plans/:month`.
- Мешки в тоннах: товар в единице «мешок» с весом в названии («… 50 кг») считается в тоннах по этому весу
  (`common/units.ts`) — в плане, на «Обзоре» и в списке клиентов.
- Внимание: в общей сессии `prisma dev` (PGlite) `search_path` может оказаться пустым (после скриптов
  копирования). Тогда `prisma db execute` падает с «no schema has been selected» — начинайте SQL-файл с
  `SET search_path TO public;`. Сам backend это не затрагивает (Prisma пишет `"public"."таблица"`).

## Цены по периодам, быстрые действия, отчёт по дилерам (2026-11-12, позже в тот же день)

- `client_prices` получила период: `effective_from` … `valid_to` (пусто — бессрочно). В день заказа берётся
  цена того периода, что начался последним. `GET/POST /client-prices` (POST — одна цена на товар сразу для
  многих `clientIds`), `DELETE /client-prices/:id` (удалить ошибочный период; в журнале остаётся).
- «Цены»: сверху таблица «Цены клиентов по периодам» с фильтрами в заголовках и кнопкой «Новая цена на
  период» (выбор клиентов галочками, «Все дилеры»); ниже общий прайс и себестоимость.
- Быстрые действия (`components/client-actions.tsx`): Новый заказ (клиент уже выбран, `/orders/new?clientId=`),
  Оплата, Бонус (в сумах), Цена на период, План — кнопками в карточке клиента и меню «⋯» в строке списка.
- Бонусы по умолчанию в «сум».
- Отчёт «Отчёт по дилерам» (`reports/dealers`): клиенты с типом «Дилер» — план/факт тонн за период,
  % выполнения, сумма отгрузок, средняя цена, оплачено за период, долг сейчас, бонусы.

## Касса и правки удобства (2026-11-17)

- **Касса** (`/cash`, права `cash.view` / `cash.edit`): остатки «Наличная касса» и «Расчётный счёт» и все
  движения денег. Оплаты клиентов («Наличные» → касса, остальное → счёт), оплаты поставщикам и расходы
  читаются из своих таблиц; свои записи кассы (`cash_operations`) — начальный остаток, перевод
  касса ↔ счёт (нельзя перевести больше, чем есть), прочий приход. Оплата цементом (`GOODS`) — не деньги, в кассу не идёт.
- Окна вместо переходов: «Оплата клиента», «Расход», «Бонус» открываются на месте (касса, задолженность,
  бонусы); в окнах оплаты и бонуса можно выбрать клиента. Страница «Бонусы» переписана, суммы в сумах.
- «Обзор»: «Требует внимания» свёрнут до 3 строк. Карточка клиента: план и история покупок наверху
  (история — последние 10 с кнопкой «Показать все»), клиенты дилера ниже.
- Карточка заказа: кнопки в шапке по этапу (Отгрузить, Изменить, Оплата, Накладная, Повторить);
  «Повторить» — `/orders/new?repeat=<id>` заполняет новый заказ клиентом, юрлицом, складом, товарами, машиной.
- Согласования: список слева, решение справа (заказ, расчёты клиента, «Одобрить / Отклонить»), после решения — следующий.
- Весовая: очередь карточками, крупные поля и кнопки, «Во весь экран».
- Телефон (≤ 768px): шапка в одну строку, нижнее меню (2 раздела · «+ заказ» · 1 раздел · «Ещё»),
  меню «Ещё» со всеми разделами, темой и выходом; списки клиентов и заказов — карточками
  (`table.mobile-cards` + `data-label` у ячеек), формы не шире экрана.
