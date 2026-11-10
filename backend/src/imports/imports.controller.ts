import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { MIME_TYPES, attachmentDisposition, parseFormat } from '../common/spreadsheet.js';
import { ImportsService, UPLOAD_HARD_CAP_BYTES, type UploadedSpreadsheet } from './imports.service.js';

/** §81. No @RequirePermission: the permission depends on the import type (clients.create,
 * warehouse.import, …) and is checked by ImportsService. */
@Controller('imports')
@UseGuards(JwtAuthGuard)
export class ImportsController {
  constructor(private readonly importsService: ImportsService) {}

  @Get('types')
  listTypes(@CurrentUser() user: AuthenticatedUser) {
    return this.importsService.listTypes(user);
  }

  @Get('limits')
  getLimits() {
    return this.importsService.getLimits();
  }

  @Get('templates/:type')
  async downloadTemplate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('type') type: string,
    @Query('format') format: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const parsedFormat = parseFormat(format);
    const { buffer, fileName } = await this.importsService.buildTemplate(user, type, parsedFormat);
    res.set({ 'Content-Type': MIME_TYPES[parsedFormat], 'Content-Disposition': attachmentDisposition(fileName) });
    return new StreamableFile(buffer);
  }

  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: UPLOAD_HARD_CAP_BYTES } }))
  upload(
    @CurrentUser() user: AuthenticatedUser,
    @Body('type') type: string,
    @UploadedFile() file: UploadedSpreadsheet | undefined,
  ) {
    return this.importsService.upload(user, type, file);
  }

  @Get()
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.importsService.findAll(user);
  }

  @Get(':id')
  findOne(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.importsService.findOne(user, id);
  }

  @Get(':id/errors')
  listErrors(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.importsService.listErrors(user, id);
  }

  @Post(':id/confirm')
  confirm(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.importsService.confirm(user, id);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.importsService.cancel(user, id);
  }
}
