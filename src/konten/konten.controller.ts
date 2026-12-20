import { Body, Controller, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { z } from 'zod';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { RequireIdempotency } from '../common/decorators/idempotent.decorator.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { PeranPengguna } from '../generated/prisma/enums.js';
import { createKontenMenuSchema, KontenService } from './konten.service.js';

@Controller('konten-menu')
export class KontenController {
  constructor(private readonly kontenService: KontenService) {}

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @RequireIdempotency()
  @Post()
  create(
    @Body(new ZodValidationPipe(createKontenMenuSchema))
    dto: z.infer<typeof createKontenMenuSchema>,
  ) {
    return this.kontenService.create(dto);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @RequireIdempotency()
  @Post(':id/ajukan-approval')
  ajukanApproval(@Param('id', ParseUUIDPipe) id: string) {
    return this.kontenService.ajukanApproval(id);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @RequireIdempotency()
  @Post(':id/publikasi')
  publikasi(@Param('id', ParseUUIDPipe) id: string) {
    return this.kontenService.publikasi(id);
  }

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post(':id/tandai-terbit')
  tandaiTerbit(@Param('id', ParseUUIDPipe) id: string) {
    return this.kontenService.tandaiTerbit(id);
  }
}
