import { Module } from '@nestjs/common';
import { LegalEntitiesModule } from '../legal-entities/legal-entities.module.js';
import { ProductsModule } from '../products/products.module.js';
import { FilesController } from './files.controller.js';
import { FilesService } from './files.service.js';

@Module({
  imports: [LegalEntitiesModule, ProductsModule],
  controllers: [FilesController],
  providers: [FilesService],
})
export class FilesModule {}
