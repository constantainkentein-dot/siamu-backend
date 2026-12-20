import { Body, Controller, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/types/auth.types.js';
import { RequireIdempotency } from '../common/decorators/idempotent.decorator.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { PeranPengguna } from '../generated/prisma/enums.js';
import {
  createPermintaanUbahHargaSchema,
  HargaService,
} from './harga.service.js';

@Controller('permintaan-ubah-harga')
export class HargaController {
  constructor(private readonly hargaService: HargaService) {}

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @RequireIdempotency()
  @Post()
  create(
    @Body(new ZodValidationPipe(createPermintaanUbahHargaSchema))
    dto: z.infer<typeof createPermintaanUbahHargaSchema>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hargaService.createRequest(dto, user.peran);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @RequireIdempotency()
  @Post(':id/ajukan-approval')
  ajukanApproval(@Param('id', ParseUUIDPipe) id: string) {
    return this.hargaService.ajukanApproval(id);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @RequireIdempotency()
  @Post(':id/terapkan')
  terapkan(@Param('id', ParseUUIDPipe) id: string) {
    return this.hargaService.terapkan(id);
  }
}
