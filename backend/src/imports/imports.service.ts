import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  type OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import {
  buildCsv,
  buildXlsx,
  parseSpreadsheet,
  type SheetColumn,
  type SpreadsheetFormat,
} from '../common/spreadsheet.js';
import {
  IMPORT_DEFINITIONS,
  IMPORT_TYPES,
  isImportType,
  normalizeHeader,
  type ImportDefinition,
} from './import-definitions.js';
import { decodeFileName, type UploadedFileLike } from '../common/upload.js';
import { ImportHandlersService, type Cells, type RowPayload } from './import-handlers.service.js';

/** Imports run inside the server process (no queue yet — see README), so a file is capped to what
 * that can reasonably finish: writing costs roughly a minute per thousand rows on the local test
 * database, several times less on a real PostgreSQL. Tune per environment with IMPORT_MAX_ROWS /
 * IMPORT_MAX_FILE_MB. */
const DEFAULT_MAX_ROWS = 10_000;
const DEFAULT_MAX_FILE_MB = 20;

/** What multer itself refuses outright. The configured limit is checked in upload(), where it can
 * answer with a readable message instead of multer's bare 413. */
export const UPLOAD_HARD_CAP_BYTES = 64 * 1024 * 1024;

/** How often confirm() saves its progress, so the screen can show "загружено X из N". */
const PROGRESS_EVERY_ROWS = 25;
const PREVIEW_ROWS = 20;

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function importLimits() {
  return {
    maxRows: positiveInt(process.env.IMPORT_MAX_ROWS, DEFAULT_MAX_ROWS),
    maxFileMb: positiveInt(process.env.IMPORT_MAX_FILE_MB, DEFAULT_MAX_FILE_MB),
  };
}
const ERRORS_IN_RESPONSE = 200;

export type UploadedSpreadsheet = UploadedFileLike;

interface PendingRow {
  rowNumber: number;
  payload: RowPayload;
  /** The row exactly as it was in the file — kept so a failure at write time can still report
   * §45's "исходные данные". */
  raw: Record<string, string>;
}

const SUMMARY_SELECT = {
  id: true,
  type: true,
  fileName: true,
  status: true,
  totalRows: true,
  successCount: true,
  errorCount: true,
  createdAt: true,
  completedAt: true,
  createdBy: { select: { id: true, fullName: true, login: true } },
} as const;

@Injectable()
export class ImportsService implements OnModuleInit {
  private readonly logger = new Logger(ImportsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly handlers: ImportHandlersService,
  ) {}

  /** Imports are written by this process, so one still PROCESSING at startup was cut off by a
   * restart: some of its rows are in the CRM, the rest are not. Say so instead of leaving it
   * "loading" forever. (Assumes a single backend instance — with several, a queue is needed
   * anyway.) */
  async onModuleInit() {
    const interrupted = await this.prisma.import.updateMany({
      where: { status: 'PROCESSING' },
      data: { status: 'INTERRUPTED', completedAt: new Date(), pendingRows: Prisma.DbNull },
    });
    if (interrupted.count > 0) this.logger.warn(`Прерванных импортов после перезапуска: ${interrupted.count}`);
  }

  getLimits() {
    return importLimits();
  }

  /** The types this user may import, with their columns — drives the type picker and its hints. */
  listTypes(user: AuthenticatedUser) {
    return IMPORT_TYPES.map((type) => IMPORT_DEFINITIONS[type])
      .filter((def) => def.permission in user.permissionScopes)
      .map((def) => ({
        type: def.type,
        label: def.label,
        columns: def.columns.map((c) => ({ header: c.header, required: c.required ?? false, hint: c.hint, example: c.example })),
      }));
  }

  /** §44 "Скачать шаблон": headers only on the data sheet (an example row there tends to get
   * imported by accident), with the explanations and examples on a second sheet. */
  async buildTemplate(user: AuthenticatedUser, type: string, format: SpreadsheetFormat) {
    const def = this.definitionFor(user, type);
    const columns: SheetColumn[] = def.columns.map((c) => ({
      key: c.key,
      header: c.required ? `${c.header} *` : c.header,
      width: 24,
    }));
    const fileName = `Шаблон — ${def.label}.${format}`;

    if (format === 'csv') return { buffer: buildCsv(columns, []), fileName };

    const buffer = await buildXlsx('Данные', columns, [], {
      extraSheets: [
        {
          name: 'Инструкция',
          columns: [
            { key: 'header', header: 'Колонка', width: 26 },
            { key: 'required', header: 'Обязательная', width: 14 },
            { key: 'hint', header: 'Что писать', width: 60 },
            { key: 'example', header: 'Пример', width: 30 },
          ],
          rows: def.columns.map((c) => ({
            header: c.header,
            required: c.required ? 'да' : 'нет',
            hint: c.hint,
            example: c.example,
          })),
        },
      ],
    });
    return { buffer, fileName };
  }

  /** §44, steps "Загрузить файл" → "Показ ошибок": parses and checks the file and stores the
   * result. Nothing is written to the CRM here — that is confirm(). */
  async upload(user: AuthenticatedUser, type: string, file: UploadedSpreadsheet | undefined) {
    const def = this.definitionFor(user, type);
    if (!file) throw new BadRequestException('Файл не выбран');

    const { maxRows, maxFileMb } = importLimits();
    if (file.buffer.length > maxFileMb * 1024 * 1024) {
      throw new PayloadTooLargeException(`Файл больше ${maxFileMb} МБ — разбейте его на несколько`);
    }

    const fileName = decodeFileName(file.originalname);
    const sheet = await parseSpreadsheet(file.buffer, fileName);

    // Проверка структуры
    const headerByNormalized = new Map(sheet.headers.map((h) => [normalizeHeader(h), h]));
    const missing = def.columns.filter((c) => c.required && !headerByNormalized.has(normalizeHeader(c.header)));
    if (missing.length > 0) {
      throw new BadRequestException(
        `В файле нет обязательных колонок: ${missing.map((c) => `«${c.header}»`).join(', ')}. Скачайте шаблон «${def.label}» и заполните его.`,
      );
    }
    if (sheet.rows.length === 0) throw new BadRequestException('В файле нет строк с данными');
    if (sheet.rows.length > maxRows) {
      throw new BadRequestException(`В файле ${sheet.rows.length} строк — за один раз можно загрузить не больше ${maxRows}`);
    }

    const fileHash = createHash('sha256').update(file.buffer).digest('hex');
    if (def.refuseSameFileTwice) {
      const previous = await this.prisma.import.findFirst({
        where: { organizationId: user.organizationId, type: def.type, fileHash, status: 'COMPLETED', successCount: { gt: 0 } },
        orderBy: { createdAt: 'desc' },
      });
      if (previous) {
        throw new ConflictException(
          `Этот файл уже был импортирован ${previous.createdAt.toLocaleDateString('ru-RU')} — повторная загрузка задвоит данные`,
        );
      }
    }

    // Проверка данных
    const validate = await this.handlers.createValidator(def.type, user);
    const pending: PendingRow[] = [];
    const errors: { rowNumber: number; reason: string; rawData: Record<string, string> }[] = [];

    for (const row of sheet.rows) {
      const cells: Cells = {};
      for (const column of def.columns) {
        const header = headerByNormalized.get(normalizeHeader(column.header));
        cells[column.key] = header ? (row.cells[header] ?? '') : '';
      }

      const empty = def.columns.filter((c) => c.required && cells[c.key] === '');
      const result =
        empty.length > 0
          ? ({ ok: false, reason: `Не заполнено: ${empty.map((c) => `«${c.header}»`).join(', ')}` } as const)
          : validate(cells);

      if (result.ok) pending.push({ rowNumber: row.rowNumber, payload: result.payload, raw: row.cells });
      else errors.push({ rowNumber: row.rowNumber, reason: result.reason, rawData: row.cells });
    }

    // With nothing valid there is nothing to confirm — the import is finished as it stands.
    const nothingToWrite = pending.length === 0;
    const created = await this.prisma.import.create({
      data: {
        organizationId: user.organizationId,
        type: def.type,
        fileName,
        fileHash,
        status: nothingToWrite ? 'COMPLETED' : 'VALIDATED',
        completedAt: nothingToWrite ? new Date() : undefined,
        totalRows: sheet.rows.length,
        errorCount: errors.length,
        pendingRows: nothingToWrite ? undefined : (pending as unknown as Prisma.InputJsonValue),
        createdByUserId: user.id,
        errors: { createMany: { data: errors } },
      },
      select: SUMMARY_SELECT,
    });

    return {
      import: created,
      validCount: pending.length,
      preview: {
        headers: sheet.headers,
        rows: pending.slice(0, PREVIEW_ROWS).map((row) => ({ rowNumber: row.rowNumber, cells: row.raw })),
      },
      errors: errors.slice(0, ERRORS_IN_RESPONSE),
    };
  }

  /** §44 "Подтверждение" → "Запись в CRM". Rows are written one by one, each through the same
   * service a manual entry uses: one bad row is reported and the rest still go in. */
  async confirm(user: AuthenticatedUser, id: string) {
    const existing = await this.prisma.import.findFirst({
      where: { id, organizationId: user.organizationId, createdByUserId: user.id },
    });
    if (!existing || !isImportType(existing.type)) throw new NotFoundException('Импорт не найден');
    const def = this.definitionFor(user, existing.type);

    // Claim it atomically, so a double click (or two tabs) can't write the rows twice.
    const claimed = await this.prisma.import.updateMany({
      where: { id, status: 'VALIDATED' },
      data: { status: 'PROCESSING' },
    });
    if (claimed.count === 0) throw new ConflictException('Этот импорт уже обрабатывается, обработан или отменён');

    const pending = (existing.pendingRows ?? []) as unknown as PendingRow[];
    const failures: { rowNumber: number; reason: string; rawData: Record<string, string> }[] = [];
    let successCount = 0;

    for (const [index, row] of pending.entries()) {
      try {
        await this.handlers.apply(def.type, user, row.payload);
        successCount++;
      } catch (err) {
        failures.push({ rowNumber: row.rowNumber, reason: this.describeFailure(err, id, row.rowNumber), rawData: row.raw });
      }

      if ((index + 1) % PROGRESS_EVERY_ROWS === 0) {
        await this.prisma.import.update({
          where: { id },
          data: { successCount, errorCount: existing.errorCount + failures.length },
        });
      }
    }

    const updated = await this.prisma.import.update({
      where: { id },
      data: {
        status: 'COMPLETED',
        successCount,
        errorCount: existing.errorCount + failures.length,
        completedAt: new Date(),
        pendingRows: Prisma.DbNull,
        errors: { createMany: { data: failures } },
      },
      select: SUMMARY_SELECT,
    });

    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'IMPORT',
      resource: 'Import',
      resourceId: id,
      after: updated,
    });

    return updated;
  }

  async cancel(user: AuthenticatedUser, id: string) {
    const cancelled = await this.prisma.import.updateMany({
      where: { id, organizationId: user.organizationId, createdByUserId: user.id, status: 'VALIDATED' },
      data: { status: 'CANCELLED', completedAt: new Date(), pendingRows: Prisma.DbNull },
    });
    if (cancelled.count === 0) {
      await this.findOne(user, id); // 404 when it isn't theirs at all
      throw new ConflictException('Этот импорт уже обработан или отменён');
    }
    return this.findOne(user, id);
  }

  /** §45. Everyone sees their own imports; `system.audit` (История действий) sees everybody's. */
  findAll(user: AuthenticatedUser) {
    return this.prisma.import.findMany({
      where: this.visibleTo(user),
      select: SUMMARY_SELECT,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async findOne(user: AuthenticatedUser, id: string) {
    const found = await this.prisma.import.findFirst({ where: { id, ...this.visibleTo(user) }, select: SUMMARY_SELECT });
    if (!found) throw new NotFoundException('Импорт не найден');
    return found;
  }

  async listErrors(user: AuthenticatedUser, id: string) {
    await this.findOne(user, id);
    return this.prisma.importError.findMany({
      where: { importId: id },
      select: { id: true, rowNumber: true, reason: true, rawData: true },
      orderBy: { rowNumber: 'asc' },
    });
  }

  private visibleTo(user: AuthenticatedUser) {
    return {
      organizationId: user.organizationId,
      ...('system.audit' in user.permissionScopes ? {} : { createdByUserId: user.id }),
    };
  }

  private definitionFor(user: AuthenticatedUser, type: string): ImportDefinition {
    if (!isImportType(type)) throw new BadRequestException(`Неизвестный тип импорта: ${type}`);
    const def = IMPORT_DEFINITIONS[type];
    if (!(def.permission in user.permissionScopes)) {
      throw new ForbiddenException(`Недостаточно прав: требуется "${def.permission}"`);
    }
    return def;
  }

  private describeFailure(err: unknown, importId: string, rowNumber: number): string {
    if (err instanceof HttpException) {
      const response = err.getResponse();
      const message = typeof response === 'string' ? response : (response as { message?: string | string[] }).message;
      return Array.isArray(message) ? message.join(', ') : (message ?? err.message);
    }
    // Not a business rule — a bug or a DB hiccup. The user gets a neutral reason, the log the detail.
    this.logger.error(`Импорт ${importId}, строка ${rowNumber}: ${String(err)}`);
    return 'Не удалось записать строку (внутренняя ошибка) — попробуйте загрузить её ещё раз';
  }
}
