import { Controller, Get, Param, Query, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { MIME_TYPES, attachmentDisposition, parseFormat } from '../common/spreadsheet.js';
import { ReportsService } from './reports.service.js';

/** §80: /reports/sales, /debts, /overdue, /stocks, /products, /managers, /bonuses — plus
 * /payments, /shipments, /stock-movements and /approvals, which §62's screen lists but §80 does
 * not. No @RequirePermission: each report is gated by the permission of the screen it summarises,
 * checked in ReportsService. */
@Controller('reports')
@UseGuards(JwtAuthGuard)
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.reportsService.list(user);
  }

  /** JSON by default; `?format=xlsx|csv` returns the same table as a file (§62 "Excel"). */
  @Get(':key')
  async run(
    @CurrentUser() user: AuthenticatedUser,
    @Param('key') key: string,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Query('groupBy') groupBy: string | undefined,
    @Query('clientId') clientId: string | undefined,
    @Query('supplierId') supplierId: string | undefined,
    @Query('format') format: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (format === 'xlsx') {
      const custom = await this.reportsService.customWorkbook(user, key, { from, to, groupBy, clientId, supplierId });
      if (custom) {
        res.set({ 'Content-Type': MIME_TYPES.xlsx, 'Content-Disposition': attachmentDisposition(custom.fileName) });
        return new StreamableFile(custom.buffer);
      }
    }

    const result = await this.reportsService.run(user, key, { from, to, groupBy, clientId, supplierId });
    if (!format || format === 'json') return result;

    const parsedFormat = parseFormat(format);
    const { buffer, fileName } = await this.reportsService.toSpreadsheet(result, parsedFormat, user);
    res.set({ 'Content-Type': MIME_TYPES[parsedFormat], 'Content-Disposition': attachmentDisposition(fileName) });
    return new StreamableFile(buffer);
  }
}
