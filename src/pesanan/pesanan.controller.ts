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
  ApiIdempotencyHeader,
  ApiIfMatchHeader,
  ApiZodBody,
} from '../common/swagger/swagger.util.js';
import { parseIfMatchVersion } from '../common/utils/if-match.util.js';
import { PeranPengguna } from '../generated/prisma/enums.js';
import {
  type AjukanPesananApprovalDto,
  ajukanPesananApprovalSchema,
  type CreatePesananDraftDto,
  createPesananDraftSchema,
  type EditPesananDto,
  editPesananSchema,
  type PenerimaanPesananDto,
  penerimaanPesananSchema,
} from './pesanan.schemas.js';
import { PesananService } from './pesanan.service.js';

@ApiTags('Pesanan')
@ApiBearerAuth('JWT-auth')
@Controller('pesanan')
export class PesananController {
  constructor(private readonly pesananService: PesananService) {}

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @RequireIdempotency()
  @Post('draft')
  @ApiOperation({ summary: 'Buat draf pesanan supplier (PO) berstatus draft' })
  @ApiIdempotencyHeader()
  @ApiZodBody(createPesananDraftSchema)
  @ApiResponse({ status: 201, description: 'Draf pesanan berhasil dibuat' })
  createDraft(
    @Body(new ZodValidationPipe(createPesananDraftSchema))
    dto: CreatePesananDraftDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.pesananService.createDraft(
      dto,
      user.peran === PeranPengguna.agen,
      user.warungId,
    );
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @Patch(':id')
  @ApiOperation({ summary: 'Ubah item/qty pada draf pesanan (membatalkan approval terbuka jika ada)' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID pesanan' })
  @ApiIfMatchHeader()
  @ApiZodBody(editPesananSchema)
  @ApiResponse({ status: 200, description: 'Draf pesanan diperbarui' })
  editDraft(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(editPesananSchema))
    dto: EditPesananDto,
  ) {
    return this.pesananService.editDraft(
      id,
      dto,
      parseIfMatchVersion(ifMatch),
      user.warungId,
    );
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @RequireIdempotency()
  @Post(':id/ajukan-approval')
  @ApiOperation({ summary: 'Ajukan draf pesanan ke Approval Center (R2)' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID pesanan' })
  @ApiIdempotencyHeader()
  @ApiZodBody(ajukanPesananApprovalSchema)
  @ApiResponse({ status: 201, description: 'Permintaan approval pesanan dibuat (status menunggu)' })
  ajukanApproval(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(ajukanPesananApprovalSchema))
    dto: AjukanPesananApprovalDto,
  ) {
    return this.pesananService.ajukanApproval(id, dto, user.warungId);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @RequireIdempotency()
  @Post(':id/kirim')
  @ApiOperation({ summary: 'Kirim pesanan ke supplier (wajib sudah disetujui Pemilik & hash cocok)' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID pesanan' })
  @ApiIdempotencyHeader()
  @ApiResponse({ status: 201, description: 'Pesanan berstatus terkirim' })
  @ApiResponse({ status: 403, description: 'Approval belum disetujui Pemilik' })
  kirim(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.pesananService.kirim(id, user.warungId);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.staf)
  @RequireIdempotency()
  @Post(':id/penerimaan')
  @ApiOperation({ summary: 'Tandai pesanan diterima dan buat draf impor stok otomatis' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID pesanan' })
  @ApiIdempotencyHeader()
  @ApiZodBody(penerimaanPesananSchema)
  @ApiResponse({ status: 201, description: 'Penerimaan tercatat dan draf impor stok dibuat' })
  penerimaan(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(penerimaanPesananSchema))
    dto: PenerimaanPesananDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.pesananService.penerimaan(id, dto, user.id, user.warungId);
  }

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post(':id/batal')
  @ApiOperation({ summary: 'Batalkan pesanan (khusus pemilik)' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID pesanan' })
  @ApiIdempotencyHeader()
  @ApiResponse({ status: 201, description: 'Pesanan dibatalkan' })
  batal(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.pesananService.batal(id, user.warungId);
  }
}
