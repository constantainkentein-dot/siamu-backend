import { Global, Module } from '@nestjs/common';
import { PengaturanController } from './pengaturan.controller.js';
import { PengaturanService } from './pengaturan.service.js';

@Global()
@Module({
  controllers: [PengaturanController],
  providers: [PengaturanService],
  exports: [PengaturanService],
})
export class PengaturanModule {}
