import { Module } from '@nestjs/common';
import { RestockController } from './restock.controller.js';
import { RestockService } from './restock.service.js';

@Module({
  controllers: [RestockController],
  providers: [RestockService],
  exports: [RestockService],
})
export class RestockModule {}
