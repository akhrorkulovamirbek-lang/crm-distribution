import ExcelJS from 'exceljs';

/** The look every report's Excel file shares — the files go to clients and management, so they
 * read as a document of the company: who issued it, what it is, for which period, then a clean
 * table with its totals, ready to print on one page width. */

export const REPORT_COLORS = {
  ink: 'FF1B2430',
  muted: 'FF6B7380',
  head: 'FF1F3A68',
  headText: 'FFFFFFFF',
  zebra: 'FFF5F7FA',
  line: 'FFD9DEE5',
  total: 'FFE6ECF5',
  subtotal: 'FFF0F3F8',
} as const;

export type ReportCellType = 'text' | 'number' | 'money' | 'date' | 'datetime';

export interface ReportSheetColumn {
  key: string;
  header: string;
  type: ReportCellType;
}

export interface ReportSheetMeta {
  organizationName: string;
  title: string;
  /** "Период: 01.10.2026 — 17.10.2026" or "На 17.10.2026" */
  periodLine: string;
  generatedAt: string;
  /** Key facts shown above the table: «Клиент: …», «Итого: 150 т на 14 000». */
  summary?: { label: string; value: string }[];
}

const thinBorder = (argb: string): Partial<ExcelJS.Borders> => ({
  top: { style: 'thin', color: { argb } },
  left: { style: 'thin', color: { argb } },
  bottom: { style: 'thin', color: { argb } },
  right: { style: 'thin', color: { argb } },
});

/** Integers stay integers (150, 14 000); fractions get exactly the digits they need. */
function numberFormat(type: ReportCellType, values: unknown[]): string | undefined {
  if (type !== 'number' && type !== 'money') return undefined;
  const hasFraction = values.some((v) => typeof v === 'number' && !Number.isInteger(Math.round(v * 1000) / 1000));
  if (!hasFraction) return '#,##0';
  return type === 'money' ? '#,##0.00' : '#,##0.000';
}

/** Adds the title block (rows 1–4 + summary) to `sheet`; returns the next free row number. */
export function writeTitleBlock(sheet: ExcelJS.Worksheet, meta: ReportSheetMeta, width: number): number {
  const line = (row: number, text: string, font: Partial<ExcelJS.Font>) => {
    sheet.mergeCells(row, 1, row, Math.max(width, 1));
    const cell = sheet.getCell(row, 1);
    cell.value = text;
    cell.font = font;
    cell.alignment = { vertical: 'middle' };
  };
  line(1, meta.organizationName, { bold: true, size: 11, color: { argb: REPORT_COLORS.muted } });
  line(2, meta.title, { bold: true, size: 18, color: { argb: REPORT_COLORS.ink } });
  sheet.getRow(2).height = 28;
  line(3, `${meta.periodLine} · сформирован ${meta.generatedAt}`, { size: 10, color: { argb: REPORT_COLORS.muted } });

  let row = 5;
  for (const fact of meta.summary ?? []) {
    sheet.getCell(row, 1).value = fact.label;
    sheet.getCell(row, 1).font = { color: { argb: REPORT_COLORS.muted } };
    sheet.mergeCells(row, 2, row, Math.max(width, 2));
    sheet.getCell(row, 2).value = fact.value;
    sheet.getCell(row, 2).font = { bold: true, color: { argb: REPORT_COLORS.ink } };
    row++;
  }
  return (meta.summary?.length ? row : row - 1) + 1;
}

export function styleHeaderRow(row: ExcelJS.Row) {
  row.height = 32;
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: REPORT_COLORS.headText } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: REPORT_COLORS.head } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = thinBorder(REPORT_COLORS.head);
  });
}

/** Landscape for wide tables, always one page wide; "Компания · стр. 1 из 3" at the bottom. */
export function setupPrint(sheet: ExcelJS.Worksheet, meta: ReportSheetMeta, columns: number, headerRow: number) {
  sheet.pageSetup = {
    orientation: columns > 6 ? 'landscape' : 'portrait',
    paperSize: 9, // A4
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.2, footer: 0.3 },
    printTitlesRow: `${headerRow}:${headerRow}`,
  };
  sheet.headerFooter = { oddFooter: `&L&8${meta.organizationName} · ${meta.title}&R&8стр. &P из &N` };
}

/** A whole one-table report sheet. Rows are already display-ready (dates as text). */
export async function buildReportWorkbook(
  meta: ReportSheetMeta,
  columns: ReportSheetColumn[],
  rows: Record<string, string | number | null>[],
  totals: Record<string, string | number | null> | null,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = meta.organizationName;
  const sheet = workbook.addWorksheet(meta.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));

  const headerRowNumber = writeTitleBlock(sheet, meta, columns.length);
  const header = sheet.getRow(headerRowNumber);
  columns.forEach((c, i) => (header.getCell(i + 1).value = c.header));
  styleHeaderRow(header);

  const formats = columns.map((c) => numberFormat(c.type, [...rows, ...(totals ? [totals] : [])].map((r) => r[c.key])));
  rows.forEach((data, index) => {
    const row = sheet.getRow(headerRowNumber + 1 + index);
    columns.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      cell.value = data[c.key] ?? null;
      cell.border = thinBorder(REPORT_COLORS.line);
      cell.alignment = { vertical: 'middle', horizontal: c.type === 'number' || c.type === 'money' ? 'right' : 'left', wrapText: c.type === 'text' };
      if (formats[i]) cell.numFmt = formats[i]!;
      if (index % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: REPORT_COLORS.zebra } };
    });
  });

  if (rows.length === 0) {
    const row = sheet.getRow(headerRowNumber + 1);
    sheet.mergeCells(headerRowNumber + 1, 1, headerRowNumber + 1, columns.length);
    row.getCell(1).value = 'Нет данных за выбранный период';
    row.getCell(1).font = { italic: true, color: { argb: REPORT_COLORS.muted } };
  }

  if (totals) {
    const row = sheet.getRow(headerRowNumber + 1 + Math.max(rows.length, 1));
    row.height = 22;
    columns.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      cell.value = totals[c.key] ?? null;
      cell.font = { bold: true, color: { argb: REPORT_COLORS.ink } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: REPORT_COLORS.total } };
      cell.border = { ...thinBorder(REPORT_COLORS.line), top: { style: 'medium', color: { argb: REPORT_COLORS.head } } };
      cell.alignment = { vertical: 'middle', horizontal: c.type === 'number' || c.type === 'money' ? 'right' : 'left' };
      if (formats[i]) cell.numFmt = formats[i]!;
    });
  }

  // widths from the content itself, within reason
  columns.forEach((c, i) => {
    const longest = Math.max(
      c.header.length * 0.9,
      ...rows.slice(0, 500).map((r) => {
        const v = r[c.key];
        return v === null || v === undefined ? 0 : typeof v === 'number' ? v.toLocaleString('ru-RU').length + 2 : String(v).length;
      }),
    );
    sheet.getColumn(i + 1).width = Math.min(Math.max(Math.ceil(longest) + 3, c.type === 'text' ? 14 : 11), 46);
  });

  sheet.views = [{ state: 'frozen', ySplit: headerRowNumber }];
  if (rows.length) {
    sheet.autoFilter = { from: { row: headerRowNumber, column: 1 }, to: { row: headerRowNumber + rows.length, column: columns.length } };
  }
  setupPrint(sheet, meta, columns.length, headerRowNumber);

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
