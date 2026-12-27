import { Body, Controller, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/types/auth.types.js';
import { RequireIdempotency } from '../common/decorators/idempotent.decorator.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import {
  ApiIdempotencyHeader,
  ApiZodBody,
} from '../common/swagger/swagger.util.js';
import { PeranPengguna } from '../generated/prisma/enums.js';
import {
  type CreatePermintaanUbahHargaDto,
  createPermintaanUbahHargaSchema,
} from './harga.schemas.js';
import { HargaService } from './harga.service.js';

@ApiTags('Harga Jual')
@ApiBearerAuth('JWT-auth')
@Controller('permintaan-ubah-harga')
export class HargaController {
  constructor(private readonly hargaService: HargaService) {}

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @RequireIdempotency()
  @Post()
  @ApiOperation({ summary: 'Buat draf usulan perubahan harga jual menu' })
  @ApiIdempotencyHeader()
  @ApiZodBody(createPermintaanUbahHargaSchema)
  @ApiResponse({ status: 201, description: 'Draf permintaan ubah harga dibuat' })
  create(
    @Body(new ZodValidationPipe(createPermintaanUbahHargaSchema))
    dto: CreatePermintaanUbahHargaDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hargaService.createRequest(dto, user.peran, user.warungId);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @RequireIdempotency()
  @Post(':id/ajukan-approval')
  @ApiOperation({ summary: 'Ajukan usulan perubahan harga ke Approval Center (R2)' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID permintaan ubah harga' })
  @ApiIdempotencyHeader()
  @ApiResponse({ status: 201, description: 'Permintaan approval ubah harga dibuat' })
  ajukanApproval(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hargaService.ajukanApproval(id, user.warungId);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @RequireIdempotency()
  @Post(':id/terapkan')
  @ApiOperation({ summary: 'Terapkan harga baru ke menu (wajib sudah disetujui Pemilik)' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID permintaan ubah harga' })
  @ApiIdempotencyHeader()
  @ApiResponse({ status: 201, description: 'Harga jual menu berhasil diperbarui' })
  @ApiResponse({ status: 403, description: 'Approval belum disetujui Pemilik' })
  terapkan(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hargaService.terapkan(id, user.warungId);
  }
}
