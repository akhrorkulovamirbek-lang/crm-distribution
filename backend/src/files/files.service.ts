import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { BadRequestException, Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { LegalEntitiesService } from '../legal-entities/legal-entities.service.js';
import { ProductsService } from '../products/products.service.js';
import { OWNER_REGION_FIELDS, buildScopeWhere } from '../permissions/permission-scope.helper.js';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy.js';
import { decodeFileName, type UploadedFileLike } from '../common/upload.js';

interface FileType {
  mime: string;
  extension: string;
  /** Whether the first bytes of the file are what this type always starts with. */
  matches(head: Buffer): boolean;
}

const startsWith = (...bytes: number[]) => (head: Buffer) => bytes.every((byte, i) => head[i] === byte);

const PDF: FileType = { mime: 'application/pdf', extension: '.pdf', matches: startsWith(0x25, 0x50, 0x44, 0x46) };
const JPEG: FileType = { mime: 'image/jpeg', extension: '.jpg', matches: startsWith(0xff, 0xd8, 0xff) };
const PNG: FileType = { mime: 'image/png', extension: '.png', matches: startsWith(0x89, 0x50, 0x4e, 0x47) };
const WEBP: FileType = {
  mime: 'image/webp',
  extension: '.webp',
  matches: (head) => head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP',
};
// .docx is a ZIP container; .doc is the old OLE2 format. Told apart from other ZIP/OLE files by
// the name the user gave it — good enough for a contract scan that is only ever downloaded.
const DOCX: FileType = {
  mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  extension: '.docx',
  matches: startsWith(0x50, 0x4b, 0x03, 0x04),
};
const DOC: FileType = { mime: 'application/msword', extension: '.doc', matches: startsWith(0xd0, 0xcf, 0x11, 0xe0) };

type Purpose = 'contract' | 'product_photo';

const RULES: Record<Purpose, { maxBytes: number; types: FileType[]; accepts: string }> = {
  contract: { maxBytes: 10 * 1024 * 1024, types: [PDF, JPEG, PNG, DOCX, DOC], accepts: 'PDF, JPG, PNG, DOC или DOCX' },
  product_photo: { maxBytes: 5 * 1024 * 1024, types: [JPEG, PNG, WEBP], accepts: 'JPG, PNG или WEBP' },
};

/** The largest file any purpose accepts — multer's own ceiling. */
export const UPLOAD_MAX_BYTES = Math.max(...Object.values(RULES).map((rule) => rule.maxBytes));

/** §13 "файл договора", §15 "фото". Files are kept on disk under STORAGE_DIR; the type is decided
 * from the file's own first bytes, never from the name or the Content-Type the browser claims.
 *
 * A file can only be read through what it is attached to (a legal entity's contract, a product's
 * photo), with that screen's permission and §10 scope — there is no "any file by id" access. */
@Injectable()
export class FilesService {
  private readonly storageDir = resolve(process.env.STORAGE_DIR ?? 'storage');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly legalEntities: LegalEntitiesService,
    private readonly products: ProductsService,
  ) {}

  async attachContract(user: AuthenticatedUser, legalEntityId: string, file: UploadedFileLike | undefined) {
    const before = await this.legalEntities.findOne(user, legalEntityId, 'clients.edit'); // §10 + tenant
    const stored = await this.store(user, 'contract', file);

    const legalEntity = await this.prisma.legalEntity.update({
      where: { id: legalEntityId },
      data: { contractFileUrl: urlOf(stored.id) },
    });
    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'UPDATE',
      resource: 'LegalEntity',
      resourceId: legalEntityId,
      before,
      after: legalEntity,
    });
    return legalEntity;
  }

  async attachProductPhoto(user: AuthenticatedUser, productId: string, file: UploadedFileLike | undefined) {
    const before = await this.products.findOne(user, productId); // tenant check
    const stored = await this.store(user, 'product_photo', file);

    const product = await this.prisma.product.update({
      where: { id: productId },
      data: { photoUrl: urlOf(stored.id) },
      include: { prices: { orderBy: { effectiveFrom: 'desc' }, take: 1 } },
    });
    await this.audit.record({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'UPDATE',
      resource: 'Product',
      resourceId: productId,
      before,
      after: product,
    });
    return product;
  }

  async read(user: AuthenticatedUser, id: string) {
    const file = await this.prisma.storedFile.findFirst({ where: { id, organizationId: user.organizationId } });
    if (!file || !(await this.mayRead(user, file.id, file.purpose))) throw new NotFoundException('Файл не найден');

    try {
      return { file, buffer: await readFile(join(this.storageDir, file.path)) };
    } catch {
      throw new NotFoundException('Файл больше не хранится на сервере');
    }
  }

  private async mayRead(user: AuthenticatedUser, fileId: string, purpose: string): Promise<boolean> {
    const organizationId = user.organizationId;
    if (purpose === 'contract') {
      if (!('clients.view' in user.permissionScopes)) return false;
      const attachedTo = await this.prisma.legalEntity.findFirst({
        where: {
          contractFileUrl: urlOf(fileId),
          client: { organizationId, ...buildScopeWhere(user, 'clients.view', OWNER_REGION_FIELDS) },
        },
        select: { id: true },
      });
      return attachedTo !== null;
    }
    if (purpose === 'product_photo') {
      if (!('products.view' in user.permissionScopes)) return false;
      const attachedTo = await this.prisma.product.findFirst({
        where: { photoUrl: urlOf(fileId), organizationId },
        select: { id: true },
      });
      return attachedTo !== null;
    }
    return false;
  }

  private async store(user: AuthenticatedUser, purpose: Purpose, file: UploadedFileLike | undefined) {
    if (!file) throw new BadRequestException('Файл не выбран');
    const rule = RULES[purpose];
    if (file.buffer.length === 0) throw new BadRequestException('Файл пустой');
    if (file.buffer.length > rule.maxBytes) {
      throw new PayloadTooLargeException(`Файл больше ${rule.maxBytes / 1024 / 1024} МБ`);
    }

    const originalName = decodeFileName(file.originalname);
    const lowerName = originalName.toLowerCase();
    const candidates = rule.types.filter((t) => t.matches(file.buffer));
    // several types can share a signature (docx is any ZIP) — then the extension decides
    const type = candidates.find((t) => lowerName.endsWith(t.extension) || (t === JPEG && lowerName.endsWith('.jpeg')));
    if (!type) throw new BadRequestException(`Этот файл не подходит — нужен ${rule.accepts}`);

    const id = randomUUID();
    const relativePath = join('uploads', `${id}${type.extension}`);
    await mkdir(join(this.storageDir, 'uploads'), { recursive: true });
    await writeFile(join(this.storageDir, relativePath), file.buffer);

    return this.prisma.storedFile.create({
      data: {
        id,
        organizationId: user.organizationId,
        purpose,
        originalName,
        mimeType: type.mime,
        sizeBytes: file.buffer.length,
        path: relativePath,
        createdByUserId: user.id,
      },
    });
  }
}

function urlOf(fileId: string): string {
  return `/files/${fileId}`;
}
