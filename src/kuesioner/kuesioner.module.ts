import { Global, Module } from '@nestjs/common';
import { KuesionerController } from './kuesioner.controller.js';
import { KuesionerService } from './kuesioner.service.js';

@Global()
@Module({
  controllers: [KuesionerController],
  providers: [KuesionerService],
  exports: [KuesionerService],
})
export class KuesionerModule {}
