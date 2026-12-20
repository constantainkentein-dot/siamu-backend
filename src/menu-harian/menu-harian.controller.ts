import {
  Body,
  Controller,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/types/auth.types.js';
import { RequireIdempotency } from '../common/decorators/idempotent.decorator.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { parseIfMatchVersion } from '../common/utils/if-match.util.js';
import { PeranPengguna } from '../generated/prisma/enums.js';
import {
  createMenuHarianSchema,
  MenuHarianService,
  patchMenuHarianItemSchema,
  realisasiMenuHarianSchema,
  saranMenuSchema,
} from './menu-harian.service.js';

@Controller('menu-harian')
export class MenuHarianController {
  constructor(private readonly menuHarianService: MenuHarianService) {}

  @Post('saran')
  saran(
    @Body(new ZodValidationPipe(saranMenuSchema))
    dto: z.infer<typeof saranMenuSchema>,
  ) {
    return this.menuHarianService.suggestMenu(dto);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @RequireIdempotency()
  @Post()
  create(
    @Body(new ZodValidationPipe(createMenuHarianSchema))
    dto: z.infer<typeof createMenuHarianSchema>,
  ) {
    return this.menuHarianService.createMenuHarian(dto);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @Patch(':id/item')
  updateItems(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(patchMenuHarianItemSchema))
    dto: z.infer<typeof patchMenuHarianItemSchema>,
  ) {
    return this.menuHarianService.updateItems(
      id,
      dto,
      parseIfMatchVersion(ifMatch),
    );
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.staf)
  @RequireIdempotency()
  @Post(':id/realisasi')
  realisasi(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(realisasiMenuHarianSchema))
    dto: z.infer<typeof realisasiMenuHarianSchema>,
    @CurrentUser() user: AuthenticatedUser,
    @Headers('x-agent-run-id') runId?: string,
  ) {
    return this.menuHarianService.realisasi(id, dto, {
      id: user.id,
      role: user.peran,
      runId,
    });
  }
}
