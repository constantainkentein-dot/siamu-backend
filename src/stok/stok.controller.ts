import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/types/auth.types.js';
import { RequireIdempotency } from '../common/decorators/idempotent.decorator.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import {
  ApiAgentRunHeader,
  ApiIdempotencyHeader,
  ApiZodBody,
} from '../common/swagger/swagger.util.js';
import { PeranPengguna } from '../generated/prisma/enums.js';
import {
  buangKedaluwarsaSchema,
  createImporStokSchema,
  createMutasiSchema,
  konfirmasiImporSchema,
  updateImporRowSchema,
} from './stok.schemas.js';
import { StokService } from './stok.service.js';

@ApiTags('Stok & Impor')
@ApiBearerAuth('JWT-auth')
@Controller()
export class StokController {
  constructor(private readonly stokService: StokService) {}

  @RequireIdempotency()
  @Post('impor-stok')
  @ApiOperation({
    summary: 'Buat draf impor stok (manual, CSV, atau foto nota) berstatus menunggu_konfirmasi',
  })
  @ApiIdempotencyHeader()
  @ApiZodBody(createImporStokSchema)
  @ApiResponse({ status: 201, description: 'Draf impor berhasil dibuat untuk pratinjau/konfirmasi' })
  createImpor(
    @Body(new ZodValidationPipe(createImporStokSchema))
    dto: z.infer<typeof createImporStokSchema>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.stokService.createImpor(dto, user.id, user.warungId);
  }

  @Get('impor-stok/:id')
  @ApiOperation({ summary: 'Lihat detail & pratinjau baris impor stok' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Detail impor stok' })
  getImpor(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.stokService.getImpor(id, user.warungId);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.staf)
  @Patch('impor-stok/:id/baris/:rowId')
  @ApiOperation({ summary: 'Perbaiki satu baris pada draf impor stok sebelum konfirmasi' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiParam({ name: 'rowId', type: String })
  @ApiZodBody(updateImporRowSchema)
  @ApiResponse({ status: 200, description: 'Baris impor diperbarui' })
  updateImporRow(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('rowId') rowId: string,
    @Body(new ZodValidationPipe(updateImporRowSchema))
    dto: z.infer<typeof updateImporRowSchema>,
  ) {
    return this.stokService.updateImporRow(id, rowId, dto, user.warungId);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.staf)
  @RequireIdempotency()
  @Post('impor-stok/:id/konfirmasi')
  @ApiOperation({ summary: 'Konfirmasi draf impor dan masukkan batch ke stok aktif' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiIdempotencyHeader()
  @ApiAgentRunHeader()
  @ApiZodBody(konfirmasiImporSchema)
  @ApiResponse({ status: 201, description: 'Batch stok berhasil dibuat' })
  konfirmasiImpor(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(konfirmasiImporSchema))
    dto: z.infer<typeof konfirmasiImporSchema>,
    @CurrentUser() user: AuthenticatedUser,
    @Headers('x-agent-run-id') runId?: string,
  ) {
    return this.stokService.konfirmasiImpor(id, dto, {
      id: user.id,
      role: user.peran,
      runId,
      warungId: user.warungId,
    });
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.staf)
  @RequireIdempotency()
  @Post('impor-stok/:id/tolak')
  @ApiOperation({ summary: 'Tolak / batalkan draf impor stok' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiIdempotencyHeader()
  @ApiResponse({ status: 201, description: 'Draf impor ditolak' })
  tolakImpor(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.stokService.tolakImpor(id, user.warungId);
  }

  @Get('stok')
  @ApiOperation({ summary: 'Ringkasan stok bahan layak pakai per tanggal' })
  @ApiQuery({ name: 'tanggal', required: false, example: '2026-12-21' })
  @ApiResponse({ status: 200, description: 'Ringkasan stok bahan' })
  getStok(
    @CurrentUser() user: AuthenticatedUser,
    @Query('tanggal') tanggal?: string,
  ) {
    return this.stokService.getStokSummary(tanggal, user.warungId);
  }

  @Get('stok/batch')
  @ApiOperation({ summary: 'Daftar batch stok aktif diurutkan FEFO' })
  @ApiQuery({
    name: 'kedaluwarsa_dalam_hari',
    required: false,
    type: Number,
    description: 'Filter batch yang kedaluwarsa dalam N hari ke depan',
  })
  @ApiResponse({ status: 200, description: 'Daftar batch stok' })
  listBatches(
    @CurrentUser() user: AuthenticatedUser,
    @Query('kedaluwarsa_dalam_hari') days?: string,
  ) {
    return this.stokService.listBatches(
      days !== undefined ? Number(days) : undefined,
      user.warungId,
    );
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.staf)
  @RequireIdempotency()
  @Post('stok/mutasi')
  @ApiOperation({ summary: 'Catat mutasi stok manual (pakai, buang, atau koreksi)' })
  @ApiIdempotencyHeader()
  @ApiAgentRunHeader()
  @ApiZodBody(createMutasiSchema)
  @ApiResponse({ status: 201, description: 'Mutasi stok tercatat' })
  createMutasi(
    @Body(new ZodValidationPipe(createMutasiSchema))
    dto: z.infer<typeof createMutasiSchema>,
    @CurrentUser() user: AuthenticatedUser,
    @Headers('x-agent-run-id') runId?: string,
  ) {
    return this.stokService.createMutasiManual(dto, {
      id: user.id,
      role: user.peran,
      runId,
      warungId: user.warungId,
    });
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.staf)
  @RequireIdempotency()
  @Post('stok/kedaluwarsa/buang')
  @ApiOperation({ summary: 'Buang batch kedaluwarsa dan catat sebagai nilai limbah (Rp)' })
  @ApiIdempotencyHeader()
  @ApiAgentRunHeader()
  @ApiZodBody(buangKedaluwarsaSchema)
  @ApiResponse({ status: 201, description: 'Batch kedaluwarsa dibuang & dicatat sebagai limbah' })
  buangKedaluwarsa(
    @Body(new ZodValidationPipe(buangKedaluwarsaSchema))
    dto: z.infer<typeof buangKedaluwarsaSchema>,
    @CurrentUser() user: AuthenticatedUser,
    @Headers('x-agent-run-id') runId?: string,
  ) {
    return this.stokService.buangKedaluwarsa(dto, {
      id: user.id,
      role: user.peran,
      runId,
      warungId: user.warungId,
    });
  }
}
