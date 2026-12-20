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
  ajukanPesananApprovalSchema,
  createPesananDraftSchema,
  editPesananSchema,
  penerimaanPesananSchema,
  PesananService,
} from './pesanan.service.js';

@Controller('pesanan')
export class PesananController {
  constructor(private readonly pesananService: PesananService) {}

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @RequireIdempotency()
  @Post('draft')
  createDraft(
    @Body(new ZodValidationPipe(createPesananDraftSchema))
    dto: z.infer<typeof createPesananDraftSchema>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.pesananService.createDraft(
      dto,
      user.peran === PeranPengguna.agen,
    );
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @Patch(':id')
  editDraft(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(editPesananSchema))
    dto: z.infer<typeof editPesananSchema>,
  ) {
    return this.pesananService.editDraft(
      id,
      dto,
      parseIfMatchVersion(ifMatch),
    );
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @RequireIdempotency()
  @Post(':id/ajukan-approval')
  ajukanApproval(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(ajukanPesananApprovalSchema))
    dto: z.infer<typeof ajukanPesananApprovalSchema>,
  ) {
    return this.pesananService.ajukanApproval(id, dto);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @RequireIdempotency()
  @Post(':id/kirim')
  kirim(@Param('id', ParseUUIDPipe) id: string) {
    return this.pesananService.kirim(id);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.staf)
  @RequireIdempotency()
  @Post(':id/penerimaan')
  penerimaan(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(penerimaanPesananSchema))
    dto: z.infer<typeof penerimaanPesananSchema>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.pesananService.penerimaan(id, dto, user.id);
  }

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post(':id/batal')
  batal(@Param('id', ParseUUIDPipe) id: string) {
    return this.pesananService.batal(id);
  }
}
