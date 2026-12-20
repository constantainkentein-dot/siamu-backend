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
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/types/auth.types.js';
import { RequireIdempotency } from '../common/decorators/idempotent.decorator.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { PeranPengguna } from '../generated/prisma/enums.js';
import {
  buangKedaluwarsaSchema,
  createImporStokSchema,
  createMutasiSchema,
  konfirmasiImporSchema,
  updateImporRowSchema,
} from './stok.schemas.js';
import { StokService } from './stok.service.js';

@Controller()
export class StokController {
  constructor(private readonly stokService: StokService) {}

  @RequireIdempotency()
  @Post('impor-stok')
  createImpor(
    @Body(new ZodValidationPipe(createImporStokSchema))
    dto: z.infer<typeof createImporStokSchema>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.stokService.createImpor(dto, user.id);
  }

  @Get('impor-stok/:id')
  getImpor(@Param('id', ParseUUIDPipe) id: string) {
    return this.stokService.getImpor(id);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.staf)
  @Patch('impor-stok/:id/baris/:rowId')
  updateImporRow(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('rowId') rowId: string,
    @Body(new ZodValidationPipe(updateImporRowSchema))
    dto: z.infer<typeof updateImporRowSchema>,
  ) {
    return this.stokService.updateImporRow(id, rowId, dto);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.staf)
  @RequireIdempotency()
  @Post('impor-stok/:id/konfirmasi')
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
    });
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.staf)
  @RequireIdempotency()
  @Post('impor-stok/:id/tolak')
  tolakImpor(@Param('id', ParseUUIDPipe) id: string) {
    return this.stokService.tolakImpor(id);
  }

  @Get('stok')
  getStok(@Query('tanggal') tanggal?: string) {
    return this.stokService.getStokSummary(tanggal);
  }

  @Get('stok/batch')
  listBatches(@Query('kedaluwarsa_dalam_hari') days?: string) {
    return this.stokService.listBatches(
      days !== undefined ? Number(days) : undefined,
    );
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.staf)
  @RequireIdempotency()
  @Post('stok/mutasi')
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
    });
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.staf)
  @RequireIdempotency()
  @Post('stok/kedaluwarsa/buang')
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
    });
  }
}
