import { Controller, Get, Param, Post, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../permissions/permissions.guard.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { attachmentDisposition } from '../common/spreadsheet.js';
import type { UploadedFileLike } from '../common/upload.js';
import { FilesService, UPLOAD_MAX_BYTES } from './files.service.js';

const upload = () => FileInterceptor('file', { limits: { fileSize: UPLOAD_MAX_BYTES } });

@Controller()
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class FilesController {
  constructor(private readonly filesService: FilesService) {}

  @Post('legal-entities/:id/contract-file')
  @RequirePermission('clients.edit')
  @UseInterceptors(upload())
  attachContract(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @UploadedFile() file: UploadedFileLike | undefined,
  ) {
    return this.filesService.attachContract(user, id, file);
  }

  @Post('products/:id/photo')
  @RequirePermission('products.edit')
  @UseInterceptors(upload())
  attachProductPhoto(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @UploadedFile() file: UploadedFileLike | undefined,
  ) {
    return this.filesService.attachProductPhoto(user, id, file);
  }

  /** No @RequirePermission: which permission applies depends on what the file is attached to —
   * FilesService.read decides. */
  @Get('files/:id')
  async read(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const { file, buffer } = await this.filesService.read(user, id);
    res.set({
      'Content-Type': file.mimeType,
      'Content-Disposition': attachmentDisposition(file.originalName),
      // The browser must treat the bytes as exactly the declared type and never as a page of ours.
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, max-age=300',
    });
    return new StreamableFile(buffer);
  }
}
