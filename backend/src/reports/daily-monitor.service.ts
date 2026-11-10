import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { PrismaService } from '../prisma/prisma.service.js';
import { buildScopeWhere } from '../permissions/permission-scope.helper.js';
import { Prisma } from '../generated/prisma/client.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { REPORT_COLORS, setupPrint, styleHeaderRow } from '../common/report-workbook.js';
import { addDays, dayKey, endOfDay, firstDayOfMonth, formatDateTime, startOfDay } from '../common/period.js';

const ORDER_SCOPE_FIELDS = { ownerField: 'assignedManagerId', regionField: 'regionId' } as const;

export const CLIENT_TYPE_LABELS: Record<string, string> = {
  DEALER: 'Дилер',
  CONCRETE_PLANT: 'Бетонный узел (РБУ)',
  PRECAST_PLANT: 'Завод ЖБИ',
  CONSTRUCTION: 'Стройобъект',
  EXCHANGE: 'Биржа',
  OTHER: 'Другое',
};

const PACKAGING_LABELS: Record<string, string> = { BULK: 'навал', BAG: 'мешок' };

/** Quantity in `unit` → tonnes; zero for products not sold by weight. */
function toTonnes(quantity: Prisma.Decimal, unit: string): number {
  const u = unit.trim().toLowerCase();
  if (u === 'т' || u === 'тн' || u.startsWith('тонн')) return quantity.toNumber();
  if (u === 'кг' || u.startsWith('килограмм')) return quantity.div(1000).toNumber();
  return 0;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** One "марка + упаковка" column of the report: М400 мешок, М400 навал, М500 навал... */
export interface GradeColumn {
  key: string;
  label: string;
}

export interface MonitorClientRow {
  region: string;
  clientId: string;
  client: string;
  inn: string;
  clientType: string;
  today: Record<string, number>;
  todayTotal: number;
  month: Record<string, number>;
  monthTotal: number;
  /** tonnes per day of the month, "01".."31" */
  byDay: Record<string, number>;
}

export interface MonitorData {
  day: string;
  monthFrom: string;
  days: string[];
  grades: GradeColumn[];
  regions: { region: string; clients: MonitorClientRow[]; subtotal: MonitorClientRow }[];
  total: MonitorClientRow;
  register: {
    shippedAt: Date;
    waybill: string;
    orderNumber: string;
    client: string;
    legalEntity: string;
    inn: string;
    grade: string;
    tonnes: number;
    vehicle: string;
    price: number;
    amount: number;
    region: string;
    clientType: string;
    contract: string;
  }[];
  openOrders: {
    createdAt: Date;
    client: string;
    inn: string;
    orderNumber: string;
    grade: string;
    ordered: number;
    remaining: number;
    vehicle: string;
  }[];
  generatedAt: Date;
}

/** The plant's daily sales monitor (as cement plants in the region keep it in Excel): per client
 * grouped by region, the day's and the month's tonnes by grade and packaging, a 1–31 day grid,
 * plus the month's register of every truck and the orders still to ship. Shipped = what left on
 * the scale, by shipment date. */
@Injectable()
export class DailyMonitorService {
  constructor(private readonly prisma: PrismaService) {}

  async build(user: AuthenticatedUser, day: string): Promise<MonitorData> {
    const monthFrom = firstDayOfMonth(day);
    const orderWhere = { organizationId: user.organizationId, ...buildScopeWhere(user, 'orders.view', ORDER_SCOPE_FIELDS) };

    const shipments = await this.prisma.shipment.findMany({
      where: { order: orderWhere, shippedAt: { gte: startOfDay(monthFrom), lte: endOfDay(day) } },
      select: {
        id: true,
        orderId: true,
        shippedAt: true,
        vehicleNumber: true,
        items: { select: { quantity: true, orderItem: { select: { unit: true, price: true, product: { select: { name: true } } } } } },
        order: {
          select: {
            orderNumber: true,
            packaging: true,
            region: { select: { name: true } },
            client: { select: { id: true, name: true, clientType: true } },
            legalEntity: { select: { name: true, inn: true, contractNumber: true } },
          },
        },
      },
      orderBy: { shippedAt: 'asc' },
    });

    // "Накладная № <заказ>-<n>", numbered over all of the order's shipments, not just this month's
    const orderIds = [...new Set(shipments.map((s) => s.orderId))];
    const allOfOrders = await this.prisma.shipment.findMany({
      where: { orderId: { in: orderIds } },
      select: { id: true, orderId: true },
      orderBy: { shippedAt: 'asc' },
    });
    const waybillNo = new Map<string, number>();
    const perOrder = new Map<string, number>();
    for (const s of allOfOrders) {
      const n = (perOrder.get(s.orderId) ?? 0) + 1;
      perOrder.set(s.orderId, n);
      waybillNo.set(s.id, n);
    }

    const days: string[] = [];
    for (let d = monthFrom; d <= day; d = addDays(d, 1)) days.push(d);

    const gradeOf = (product: string, packaging: string | null) => ({
      key: `${product}|${packaging ?? ''}`,
      label: packaging ? `${product} ${PACKAGING_LABELS[packaging]}` : product,
    });
    const grades = new Map<string, GradeColumn>();
    const clients = new Map<string, MonitorClientRow>();
    const register: MonitorData['register'] = [];

    for (const s of shipments) {
      const shippedDay = dayKey(s.shippedAt);
      const client = s.order.client;
      let row = clients.get(client.id);
      if (!row) {
        row = {
          region: s.order.region.name,
          clientId: client.id,
          client: client.name,
          inn: s.order.legalEntity.inn,
          clientType: client.clientType ? CLIENT_TYPE_LABELS[client.clientType] : '',
          today: {},
          todayTotal: 0,
          month: {},
          monthTotal: 0,
          byDay: {},
        };
        clients.set(client.id, row);
      }
      for (const item of s.items) {
        const grade = gradeOf(item.orderItem.product.name, s.order.packaging);
        grades.set(grade.key, grade);
        const t = toTonnes(item.quantity, item.orderItem.unit);
        row.month[grade.key] = (row.month[grade.key] ?? 0) + t;
        row.monthTotal += t;
        row.byDay[shippedDay] = (row.byDay[shippedDay] ?? 0) + t;
        if (shippedDay === day) {
          row.today[grade.key] = (row.today[grade.key] ?? 0) + t;
          row.todayTotal += t;
        }
        const price = item.orderItem.price.toNumber();
        register.push({
          shippedAt: s.shippedAt,
          waybill: `${s.order.orderNumber}-${waybillNo.get(s.id) ?? 1}`,
          orderNumber: s.order.orderNumber,
          client: client.name,
          legalEntity: s.order.legalEntity.name,
          inn: s.order.legalEntity.inn,
          grade: grade.label,
          tonnes: round3(t),
          vehicle: s.vehicleNumber ?? '',
          price,
          amount: Math.round(item.quantity.mul(item.orderItem.price).toNumber() * 100) / 100,
          region: s.order.region.name,
          clientType: client.clientType ? CLIENT_TYPE_LABELS[client.clientType] : '',
          contract: s.order.legalEntity.contractNumber ?? '',
        });
      }
    }

    const gradeList = [...grades.values()].sort((a, b) => a.label.localeCompare(b.label, 'ru'));
    const sumRows = (label: string, region: string, rows: MonitorClientRow[]): MonitorClientRow => {
      const out: MonitorClientRow = { region, clientId: '', client: label, inn: '', clientType: '', today: {}, todayTotal: 0, month: {}, monthTotal: 0, byDay: {} };
      for (const r of rows) {
        for (const [k, v] of Object.entries(r.today)) out.today[k] = (out.today[k] ?? 0) + v;
        for (const [k, v] of Object.entries(r.month)) out.month[k] = (out.month[k] ?? 0) + v;
        for (const [k, v] of Object.entries(r.byDay)) out.byDay[k] = (out.byDay[k] ?? 0) + v;
        out.todayTotal += r.todayTotal;
        out.monthTotal += r.monthTotal;
      }
      return out;
    };

    const byRegion = new Map<string, MonitorClientRow[]>();
    for (const row of clients.values()) byRegion.set(row.region, [...(byRegion.get(row.region) ?? []), row]);
    const regions = [...byRegion.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'ru'))
      .map(([region, rows]) => {
        const sorted = rows.sort((a, b) => b.monthTotal - a.monthTotal);
        return { region, clients: sorted, subtotal: sumRows(`Итого ${region}`, region, sorted) };
      });

    // Orders still to ship, as of now — the plant's "незакрытые заказы".
    const open = await this.prisma.order.findMany({
      where: { ...orderWhere, status: { in: ['CONFIRMED', 'PARTIALLY_SHIPPED'] } },
      select: {
        createdAt: true,
        orderNumber: true,
        packaging: true,
        vehicleNumber: true,
        client: { select: { name: true } },
        legalEntity: { select: { inn: true } },
        items: { select: { quantity: true, unit: true, product: { select: { name: true } }, shipmentItems: { select: { quantity: true } } } },
      },
      orderBy: { createdAt: 'desc' },
    });
    const openOrders: MonitorData['openOrders'] = [];
    for (const o of open) {
      for (const item of o.items) {
        const shipped = item.shipmentItems.reduce((sum, si) => sum.add(si.quantity), new Prisma.Decimal(0));
        const remaining = item.quantity.sub(shipped);
        if (remaining.lessThanOrEqualTo(0)) continue;
        openOrders.push({
          createdAt: o.createdAt,
          client: o.client.name,
          inn: o.legalEntity.inn,
          orderNumber: o.orderNumber,
          grade: gradeOf(item.product.name, o.packaging).label,
          ordered: round3(toTonnes(item.quantity, item.unit)),
          remaining: round3(toTonnes(remaining, item.unit)),
          vehicle: o.vehicleNumber ?? '',
        });
      }
    }

    return {
      day,
      monthFrom,
      days,
      grades: gradeList,
      regions,
      total: sumRows('Итого по заводу', '', [...clients.values()]),
      register,
      openOrders,
      generatedAt: new Date(),
    };
  }

  /** The three-sheet workbook, laid out like the plant's own Excel. */
  async toWorkbook(data: MonitorData, organizationName: string): Promise<{ buffer: Buffer; fileName: string }> {
    const wb = new ExcelJS.Workbook();
    wb.creator = organizationName;
    const dd = (d: string) => d.split('-').reverse().join('.');
    const ddmm = dd(data.day).slice(0, 5);
    const num = '#,##0.00;-#,##0.00;""';
    const bold = { bold: true };
    const subFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: REPORT_COLORS.subtotal } };
    const totalFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: REPORT_COLORS.total } };
    const line = { style: 'thin' as const, color: { argb: REPORT_COLORS.line } };
    const thin: Partial<ExcelJS.Borders> = { top: line, left: line, bottom: line, right: line };
    const styleHeader = styleHeaderRow;
    const generatedAt = formatDateTime(data.generatedAt);
    /** Company name + the sheet's title, the same top as every report file. */
    const titleRows = (sheet: ExcelJS.Worksheet, width: number, title: string, sub: string) => {
      sheet.mergeCells(1, 1, 1, width);
      sheet.getCell(1, 1).value = organizationName;
      sheet.getCell(1, 1).font = { bold: true, size: 11, color: { argb: REPORT_COLORS.muted } };
      sheet.mergeCells(2, 1, 2, width);
      sheet.getCell(2, 1).value = title;
      sheet.getCell(2, 1).font = { bold: true, size: 18, color: { argb: REPORT_COLORS.ink } };
      sheet.getRow(2).height = 28;
      sheet.mergeCells(3, 1, 3, width);
      sheet.getCell(3, 1).value = `${sub} · сформирован ${generatedAt}`;
      sheet.getCell(3, 1).font = { size: 10, color: { argb: REPORT_COLORS.muted } };
    };
    const meta = (title: string) => ({ organizationName, title, periodLine: '', generatedAt });

    // ---- 1. Сводка по клиентам
    const ws = wb.addWorksheet('Сводка по клиентам', { views: [{ state: 'frozen', xSplit: 4, ySplit: 6 }] });
    const g = data.grades;
    const fixed = ['Регион', 'Клиент', 'ИНН', 'Тип клиента'];
    const blockW = g.length + 1;
    const lastCol = fixed.length + blockW * 2 + data.days.length;
    titleRows(ws, lastCol, `Суточный отчёт по отгрузкам на ${dd(data.day)}`, `Месяц: ${dd(data.monthFrom)} — ${dd(data.day)} · в тоннах`);

    const H = 5; // the two header rows: H and H + 1
    const h1 = ws.getRow(H);
    const h2 = ws.getRow(H + 1);
    fixed.forEach((label, i) => {
      ws.mergeCells(H, i + 1, H + 1, i + 1);
      h1.getCell(i + 1).value = label;
    });
    const todayStart = fixed.length + 1;
    const monthStart = todayStart + blockW;
    const daysStart = monthStart + blockW;
    ws.mergeCells(H, todayStart, H, todayStart + blockW - 1);
    h1.getCell(todayStart).value = `За ${ddmm}`;
    ws.mergeCells(H, monthStart, H, monthStart + blockW - 1);
    h1.getCell(monthStart).value = 'С начала месяца';
    if (data.days.length) {
      ws.mergeCells(H, daysStart, H, daysStart + data.days.length - 1);
      h1.getCell(daysStart).value = 'По дням месяца';
    }
    [todayStart, monthStart].forEach((start) => {
      g.forEach((grade, i) => (h2.getCell(start + i).value = grade.label));
      h2.getCell(start + g.length).value = 'Итого';
    });
    data.days.forEach((d, i) => (h2.getCell(daysStart + i).value = Number(d.slice(8))));
    styleHeader(h1);
    styleHeader(h2);
    h2.height = 32;

    const writeRow = (r: MonitorClientRow, kind: 'client' | 'subtotal' | 'total') => {
      const values: (string | number | null)[] = [kind === 'client' ? r.region : '', r.client, r.inn, r.clientType];
      for (const block of [r.today, r.month]) {
        for (const grade of g) values.push(block[grade.key] ? round3(block[grade.key]) : null);
        values.push(round3(block === r.today ? r.todayTotal : r.monthTotal) || null);
      }
      for (const d of data.days) values.push(r.byDay[d] ? round3(r.byDay[d]) : null);
      const row = ws.addRow(values);
      row.eachCell({ includeEmpty: true }, (c, col) => {
        c.border = thin;
        if (col > fixed.length) c.numFmt = num;
        if (kind !== 'client') {
          c.font = bold;
          c.fill = kind === 'total' ? totalFill : subFill;
        }
      });
      // the day's total and the month's total stand out
      row.getCell(todayStart + g.length).font = bold;
      row.getCell(monthStart + g.length).font = bold;
    };
    for (const region of data.regions) {
      for (const client of region.clients) writeRow(client, 'client');
      writeRow(region.subtotal, 'subtotal');
    }
    writeRow(data.total, 'total');
    if (data.regions.length === 0) ws.addRow(['За этот месяц отгрузок не было']);

    ws.getColumn(1).width = 16;
    ws.getColumn(2).width = 34;
    ws.getColumn(3).width = 14;
    ws.getColumn(4).width = 18;
    for (let c = todayStart; c < daysStart; c++) ws.getColumn(c).width = 12;
    for (let c = daysStart; c <= lastCol; c++) ws.getColumn(c).width = 8;
    setupPrint(ws, meta('Суточный отчёт'), lastCol, H + 1);
    ws.pageSetup.printTitlesRow = `${H}:${H + 1}`;

    // ---- 2. Реестр отгрузок
    const reg = wb.addWorksheet('Реестр отгрузок', { views: [{ state: 'frozen', ySplit: 5 }] });
    titleRows(reg, 14, 'Реестр отгрузок', `Период: ${dd(data.monthFrom)} — ${dd(data.day)}`);
    const regHead = reg.getRow(5);
    regHead.values = ['Дата и время', 'Накладная', 'Заказ', 'Клиент', 'Юрлицо', 'ИНН', 'Марка', 'Нетто, т', 'Машина', 'Цена', 'Сумма', 'Регион', 'Тип клиента', 'Договор'];
    styleHeader(regHead);
    for (const r of data.register) {
      const row = reg.addRow([formatDateTime(r.shippedAt), r.waybill, r.orderNumber, r.client, r.legalEntity, r.inn, r.grade, r.tonnes, r.vehicle, r.price, r.amount, r.region, r.clientType, r.contract]);
      row.eachCell({ includeEmpty: true }, (c) => {
        c.border = thin;
        if (row.number % 2 === 0) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: REPORT_COLORS.zebra } };
      });
      [8, 10, 11].forEach((col) => (row.getCell(col).numFmt = num));
    }
    const regTotal = reg.addRow([
      'Итого', '', '', '', '', '', '',
      round3(data.register.reduce((s, r) => s + r.tonnes, 0)), '', '',
      Math.round(data.register.reduce((s, r) => s + r.amount, 0) * 100) / 100,
    ]);
    regTotal.eachCell((c) => {
      c.font = bold;
      c.fill = totalFill;
      c.numFmt = num;
    });
    [18, 14, 12, 28, 28, 14, 16, 11, 14, 13, 15, 16, 18, 14].forEach((w, i) => (reg.getColumn(i + 1).width = w));
    setupPrint(reg, meta('Реестр отгрузок'), 14, 5);

    // ---- 3. Незакрытые заказы
    const op = wb.addWorksheet('Незакрытые заказы', { views: [{ state: 'frozen', ySplit: 5 }] });
    titleRows(op, 8, 'Незакрытые заказы', `На ${generatedAt}`);
    const opHead = op.getRow(5);
    opHead.values = ['Дата заказа', 'Клиент', 'ИНН', 'Заказ', 'Марка', 'Заказано, т', 'Осталось отгрузить, т', 'Машина'];
    styleHeader(opHead);
    for (const o of data.openOrders) {
      const row = op.addRow([formatDateTime(o.createdAt), o.client, o.inn, o.orderNumber, o.grade, o.ordered, o.remaining, o.vehicle]);
      row.eachCell({ includeEmpty: true }, (c) => {
        c.border = thin;
        if (row.number % 2 === 0) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: REPORT_COLORS.zebra } };
      });
      [6, 7].forEach((col) => (row.getCell(col).numFmt = num));
    }
    const opTotal = op.addRow([
      'Итого', '', '', '', '',
      round3(data.openOrders.reduce((s, o) => s + o.ordered, 0)),
      round3(data.openOrders.reduce((s, o) => s + o.remaining, 0)),
    ]);
    opTotal.eachCell((c) => {
      c.font = bold;
      c.fill = totalFill;
      c.numFmt = num;
    });
    [18, 30, 14, 14, 18, 14, 20, 16].forEach((w, i) => (op.getColumn(i + 1).width = w));
    setupPrint(op, meta('Незакрытые заказы'), 8, 5);

    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    return { buffer, fileName: `Суточный отчёт ${dd(data.day)}.xlsx` };
  }
}
