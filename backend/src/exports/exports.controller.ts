import { Body, Controller, Get, Param, Post, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { MIME_TYPES, attachmentDisposition } from '../common/spreadsheet.js';
import { ExportsService } from './exports.service.js';
import { CreateExportDto } from './dto/create-export.dto.js';

/** §82. No @RequirePermission: what is needed depends on the dataset being exported
 * (clients.export, warehouse.export, …) and is checked by ExportsService. */
@Controller('exports')
@UseGuards(JwtAuthGuard)
export class ExportsController {
  constructor(private readonly exportsService: ExportsService) {}

  @Get('types')
  listTypes(@CurrentUser() user: AuthenticatedUser) {
    return this.exportsService.listTypes(user);
  }

  @Post()
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateExportDto) {
    return this.exportsService.create(user, dto);
  }

  @Get()
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.exportsService.findAll(user);
  }

  @Get(':id')
  findOne(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.exportsService.findOne(user, id);
  }

  @Get(':id/download')
  async download(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { buffer, fileName, format } = await this.exportsService.download(user, id);
    res.set({ 'Content-Type': MIME_TYPES[format], 'Content-Disposition': attachmentDisposition(fileName) });
    return new StreamableFile(buffer);
  }
}
