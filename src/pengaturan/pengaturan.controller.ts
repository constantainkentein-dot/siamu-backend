import { Body, Controller, Get, Patch } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/types/auth.types.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { ApiZodBody } from '../common/swagger/swagger.util.js';
import { PeranPengguna } from '../generated/prisma/enums.js';
import { PengaturanService } from './pengaturan.service.js';

const updateSettingsSchema = z.record(z.string().min(1).max(100), z.unknown());

@ApiTags('Pengaturan')
@ApiBearerAuth('JWT-auth')
@Controller('pengaturan')
export class PengaturanController {
  constructor(private readonly pengaturanService: PengaturanService) {}

  @Get()
  @ApiOperation({ summary: 'Ambil seluruh pengaturan warung (termasuk nilai bawaan)' })
  @ApiResponse({ status: 200, description: 'Konfigurasi warung saat ini' })
  getAll() {
    return this.pengaturanService.getAll();
  }

  @Roles(PeranPengguna.pemilik)
  @Patch()
  @ApiOperation({ summary: 'Perbarui pengaturan warung (khusus pemilik)' })
  @ApiZodBody(updateSettingsSchema, {
    examples: {
      default: {
        summary: 'Contoh update margin & ambang FEFO',
        value: {
          target_margin_pct: 35,
          ambang_kedaluwarsa_hari: 3,
          step_harga_rp: 500,
        },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Pengaturan berhasil diperbarui' })
  update(
    @Body(new ZodValidationPipe(updateSettingsSchema))
    body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.pengaturanService.updateMany(body, user.id);
  }
}
