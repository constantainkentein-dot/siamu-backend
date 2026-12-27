import {
  Body,
  Controller,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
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
  ApiAgentRunHeader,
  ApiIdempotencyHeader,
  ApiIfMatchHeader,
  ApiZodBody,
} from '../common/swagger/swagger.util.js';
import { parseIfMatchVersion } from '../common/utils/if-match.util.js';
import { PeranPengguna } from '../generated/prisma/enums.js';
import {
  type CreateMenuHarianDto,
  createMenuHarianSchema,
  type PatchMenuHarianItemDto,
  patchMenuHarianItemSchema,
  type RealisasiMenuHarianDto,
  realisasiMenuHarianSchema,
  type SaranMenuDto,
  saranMenuSchema,
} from './menu-harian.schemas.js';
import { MenuHarianService } from './menu-harian.service.js';

@ApiTags('Menu Harian')
@ApiBearerAuth('JWT-auth')
@Controller('menu-harian')
export class MenuHarianController {
  constructor(private readonly menuHarianService: MenuHarianService) {}

  @Post('saran')
  @ApiOperation({ summary: 'Hitung saran menu harian berbasis FEFO, margin, dan cakupan bahan' })
  @ApiZodBody(saranMenuSchema)
  @ApiResponse({ status: 201, description: 'Daftar kandidat menu harian dan estimasi nilai terselamatkan' })
  saran(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(saranMenuSchema))
    dto: SaranMenuDto,
  ) {
    return this.menuHarianService.suggestMenu(dto, user.warungId);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @RequireIdempotency()
  @Post()
  @ApiOperation({ summary: 'Simpan draf rencana menu harian' })
  @ApiIdempotencyHeader()
  @ApiZodBody(createMenuHarianSchema)
  @ApiResponse({ status: 201, description: 'Draf menu harian berhasil dibuat' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(createMenuHarianSchema))
    dto: CreateMenuHarianDto,
  ) {
    return this.menuHarianService.createMenuHarian(dto, user.warungId);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @Patch(':id/item')
  @ApiOperation({ summary: 'Ubah daftar menu/porsi pada draf menu harian' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID menu harian' })
  @ApiIfMatchHeader()
  @ApiZodBody(patchMenuHarianItemSchema)
  @ApiResponse({ status: 200, description: 'Item menu harian diperbarui' })
  updateItems(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(patchMenuHarianItemSchema))
    dto: PatchMenuHarianItemDto,
  ) {
    return this.menuHarianService.updateItems(
      id,
      dto,
      parseIfMatchVersion(ifMatch),
      user.warungId,
    );
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.staf)
  @RequireIdempotency()
  @Post(':id/realisasi')
  @ApiOperation({ summary: 'Catat realisasi penjualan harian dan kurangi stok sesuai FEFO' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID menu harian' })
  @ApiIdempotencyHeader()
  @ApiAgentRunHeader()
  @ApiZodBody(realisasiMenuHarianSchema)
  @ApiResponse({ status: 201, description: 'Stok berhasil dikurangi secara FEFO' })
  realisasi(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(realisasiMenuHarianSchema))
    dto: RealisasiMenuHarianDto,
    @CurrentUser() user: AuthenticatedUser,
    @Headers('x-agent-run-id') runId?: string,
  ) {
    return this.menuHarianService.realisasi(id, dto, {
      id: user.id,
      role: user.peran,
      runId,
      warungId: user.warungId,
    });
  }
}
