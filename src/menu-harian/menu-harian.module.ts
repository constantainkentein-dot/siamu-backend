import { Module } from '@nestjs/common';
import { StokModule } from '../stok/stok.module.js';
import { MenuHarianController } from './menu-harian.controller.js';
import { MenuHarianService } from './menu-harian.service.js';

@Module({
  imports: [StokModule],
  controllers: [MenuHarianController],
  providers: [MenuHarianService],
  exports: [MenuHarianService],
})
export class MenuHarianModule {}
