import { BadRequestException } from '@nestjs/common';
import ExcelJS from 'exceljs';

/** Shared .xlsx / .csv reading and writing for Импорт (§43), Экспорт (§46) and Отчёты (§62). */

export type SpreadsheetFormat = 'xlsx' | 'csv';

export type CellValue = string | number | Date | null | undefined;

export interface SheetColumn {
  key: string;
  header: string;
  /** Column width in characters (xlsx only). */
  width?: number;
}

export interface ParsedRow {
  /** 1-based row number as the user sees it in Excel (the header is row 1). */
  rowNumber: number;
  /** header text (as written in the file) -> trimmed cell text */
  cells: Record<string, string>;
}

export interface ParsedSheet {
  headers: string[];
  rows: ParsedRow[];
}

export const MIME_TYPES: Record<SpreadsheetFormat, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
};

export function parseFormat(value: string | undefined, fallback: SpreadsheetFormat = 'xlsx'): SpreadsheetFormat {
  if (value === undefined || value === '') return fallback;
  if (value === 'xlsx' || value === 'csv') return value;
  throw new BadRequestException('Формат должен быть xlsx или csv');
}

// ---------------------------------------------------------------------------------------------
// Writing

export interface ExtraSheet {
  name: string;
  columns: SheetColumn[];
  rows: Record<string, CellValue>[];
}

export async function buildXlsx(
  sheetName: string,
  columns: SheetColumn[],
  rows: Record<string, CellValue>[],
  options: { totals?: Record<string, CellValue>; extraSheets?: ExtraSheet[] } = {},
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  addSheet(workbook, sheetName, columns, rows, options.totals);
  for (const extra of options.extraSheets ?? []) {
    addSheet(workbook, extra.name, extra.columns, extra.rows);
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function addSheet(
  workbook: ExcelJS.Workbook,
  name: string,
  columns: SheetColumn[],
  rows: Record<string, CellValue>[],
  totals?: Record<string, CellValue>,
) {
  // Excel limits sheet names to 31 chars and forbids these characters.
  const sheet = workbook.addWorksheet(name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
  sheet.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width ?? Math.max(12, c.header.length + 4) }));
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];

  for (const row of rows) {
    sheet.addRow(columns.map((c) => row[c.key] ?? null));
  }
  if (totals) {
    const totalsRow = sheet.addRow(columns.map((c) => totals[c.key] ?? null));
    totalsRow.font = { bold: true };
  }
}

/** UTF-8 with BOM and `;` as the separator — what Excel in a Russian locale opens correctly by
 * double-click (a comma-separated file lands in one column there). */
export function buildCsv(
  columns: SheetColumn[],
  rows: Record<string, CellValue>[],
  options: { totals?: Record<string, CellValue> } = {},
): Buffer {
  const lines = [columns.map((c) => csvCell(c.header)).join(';')];
  for (const row of options.totals ? [...rows, options.totals] : rows) {
    lines.push(columns.map((c) => csvCell(row[c.key])).join(';'));
  }
  return Buffer.from(`﻿${lines.join('\r\n')}\r\n`, 'utf-8');
}

function csvCell(value: CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'number') return String(value).replace('.', ',');

  // CSV/formula injection: a text cell starting with one of these is executed as a formula by
  // Excel. Client names, comments etc. are user-supplied, so neutralise it with a leading quote.
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export async function buildSpreadsheet(
  format: SpreadsheetFormat,
  sheetName: string,
  columns: SheetColumn[],
  rows: Record<string, CellValue>[],
  options: { totals?: Record<string, CellValue> } = {},
): Promise<Buffer> {
  return format === 'csv' ? buildCsv(columns, rows, options) : buildXlsx(sheetName, columns, rows, options);
}

/** `Content-Disposition` value that survives a non-ASCII (Cyrillic) file name. */
export function attachmentDisposition(fileName: string): string {
  const asciiFallback = fileName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '');
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

// ---------------------------------------------------------------------------------------------
// Reading

export async function parseSpreadsheet(buffer: Buffer, fileName: string): Promise<ParsedSheet> {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.xlsx')) return parseXlsx(buffer);
  if (lower.endsWith('.csv')) return parseCsv(buffer);
  throw new BadRequestException('Поддерживаются только файлы .xlsx и .csv');
}

async function parseXlsx(buffer: Buffer): Promise<ParsedSheet> {
  const workbook = new ExcelJS.Workbook();
  try {
    // exceljs's own typings predate Node's generic Buffer<ArrayBufferLike>.
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new BadRequestException('Не удалось прочитать файл — это точно .xlsx?');
  }

  const sheet = workbook.worksheets[0];
  if (!sheet) throw new BadRequestException('В файле нет листов');

  const table: string[][] = [];
  sheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
    const cells: string[] = [];
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      cells[colNumber - 1] = xlsxCellToText(cell.value);
    });
    table[rowNumber - 1] = cells;
  });

  return tableToSheet(table);
}

function xlsxCellToText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('richText' in value) return value.richText.map((part) => part.text).join('').trim();
    if ('result' in value) return xlsxCellToText(value.result as ExcelJS.CellValue); // formula
    if ('text' in value) return String(value.text).trim(); // hyperlink
    if ('error' in value) return '';
    return '';
  }
  return String(value).trim();
}

function parseCsv(buffer: Buffer): ParsedSheet {
  const text = decodeText(buffer).replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = [';', '\t', ','].find((d) => firstLine.includes(d)) ?? ';';

  const table: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim());
      table.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell.trim());
    table.push(row);
  }

  return tableToSheet(table);
}

/** Excel's plain "CSV" on a Russian Windows is windows-1251, "CSV UTF-8" is UTF-8 — accept both. */
function decodeText(buffer: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1251').decode(buffer);
  }
}

function tableToSheet(table: string[][]): ParsedSheet {
  const headerCells = table[0] ?? [];
  const headers = headerCells.map((h) => (h ?? '').trim());
  if (headers.every((h) => h === '')) throw new BadRequestException('В первой строке файла нет заголовков');

  const rows: ParsedRow[] = [];
  for (let index = 1; index < table.length; index++) {
    const values = table[index] ?? [];
    if (values.every((v) => (v ?? '') === '')) continue; // blank line — skip, but keep numbering

    const cells: Record<string, string> = {};
    headers.forEach((header, col) => {
      if (header !== '') cells[header] = values[col] ?? '';
    });
    rows.push({ rowNumber: index + 1, cells });
  }

  return { headers: headers.filter((h) => h !== ''), rows };
}

// ---------------------------------------------------------------------------------------------
// Cell value parsing (import)

/** Accepts "1000", "1 000,50", "1000.5". Returns null when the text is not a number. */
export function parseNumber(text: string): number | null {
  const normalized = text.replace(/[\s ]/g, '').replace(',', '.');
  if (normalized === '' || !/^-?\d+(\.\d+)?$/.test(normalized)) return null;
  return Number(normalized);
}

/** Accepts "2026-10-08" and "08.10.2026". Returns null when the text is not a valid date. */
export function parseDate(text: string): Date | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  const dotted = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text);
  const parts = iso ? [iso[1], iso[2], iso[3]] : dotted ? [dotted[3], dotted[2], dotted[1]] : null;
  if (!parts) return null;

  const [year, month, day] = parts.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const isRealDate = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return isRealDate ? date : null;
}
