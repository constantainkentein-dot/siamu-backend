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
  type CreateKontenMenuDto,
  createKontenMenuSchema,
} from './konten.schemas.js';
import { KontenService } from './konten.service.js';

@ApiTags('Konten Menu')
@ApiBearerAuth('JWT-auth')
@Controller('konten-menu')
export class KontenController {
  constructor(private readonly kontenService: KontenService) {}

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @RequireIdempotency()
  @Post()
  @ApiOperation({
    summary: 'Buat/sunting draf teks promosi WhatsApp/Story dengan validator harga & klaim',
  })
  @ApiIdempotencyHeader()
  @ApiZodBody(createKontenMenuSchema)
  @ApiResponse({ status: 201, description: 'Draf teks menu berhasil disimpan' })
  create(
    @Body(new ZodValidationPipe(createKontenMenuSchema))
    dto: CreateKontenMenuDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.kontenService.create(dto, user.warungId);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @RequireIdempotency()
  @Post(':id/ajukan-approval')
  @ApiOperation({ summary: 'Ajukan publikasi teks menu ke Approval Center (R2)' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID konten menu' })
  @ApiIdempotencyHeader()
  @ApiResponse({ status: 201, description: 'Permintaan approval publikasi dibuat' })
  ajukanApproval(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.kontenService.ajukanApproval(id, user.warungId);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @RequireIdempotency()
  @Post(':id/publikasi')
  @ApiOperation({ summary: 'Hasilkan teks siap salin / wa.me setelah approval disetujui' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID konten menu' })
  @ApiIdempotencyHeader()
  @ApiResponse({ status: 201, description: 'Teks siap publikasi dikembalikan' })
  publikasi(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.kontenService.publikasi(id, user.warungId);
  }

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post(':id/tandai-terbit')
  @ApiOperation({ summary: 'Tandai konten & menu harian sebagai dipublikasi (khusus pemilik)' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID konten menu' })
  @ApiIdempotencyHeader()
  @ApiResponse({ status: 201, description: 'Konten dan menu harian ditandai terbit' })
  tandaiTerbit(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.kontenService.tandaiTerbit(id, user.warungId);
  }
}
