import { Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/types/auth.types.js';
import { PeranPengguna } from '../generated/prisma/enums.js';
import { DemoService } from './demo.service.js';

@ApiTags('Demo')
@ApiBearerAuth('JWT-auth')
@Controller('demo')
export class DemoController {
  constructor(private readonly demoService: DemoService) {}

  @Roles(PeranPengguna.pemilik)
  @Post('reset')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reset cepat data sintetis akun demo warung (untuk uji coba & penjurian)',
    description:
      'Mengembalikan stok FEFO, 3 menu + resep, 2 supplier simulasi, dan riwayat evaluasi 14 hari ke kondisi bersih tanpa mencabut sesi login. Hanya berlaku untuk akun demo (pemilik@siamu.id) dan tidak menyentuh warung lain.',
  })
  @ApiResponse({
    status: 200,
    description: 'Data sintetis warung demo berhasil direset',
  })
  @ApiResponse({
    status: 403,
    description: 'Fitur reset demo dinonaktifkan atau akun bukan akun demo',
  })
  reset(@CurrentUser() user: AuthenticatedUser) {
    return this.demoService.resetDemoWarung(user);
  }
}
