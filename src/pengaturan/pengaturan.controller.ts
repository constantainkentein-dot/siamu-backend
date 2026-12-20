import { Body, Controller, Get, Patch } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/types/auth.types.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { PeranPengguna } from '../generated/prisma/enums.js';
import { PengaturanService } from './pengaturan.service.js';

const updateSettingsSchema = z.record(z.string().min(1).max(100), z.unknown());

@Controller('pengaturan')
export class PengaturanController {
  constructor(private readonly pengaturanService: PengaturanService) {}

  @Get()
  getAll() {
    return this.pengaturanService.getAll();
  }

  @Roles(PeranPengguna.pemilik)
  @Patch()
  update(
    @Body(new ZodValidationPipe(updateSettingsSchema))
    body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.pengaturanService.updateMany(body, user.id);
  }
}
