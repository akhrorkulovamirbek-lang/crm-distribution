import { Module } from '@nestjs/common';
import { BonusesController } from './bonuses.controller.js';
import { BonusesService } from './bonuses.service.js';

@Module({
  controllers: [BonusesController],
  providers: [BonusesService],
  exports: [BonusesService],
})
export class BonusesModule {}
