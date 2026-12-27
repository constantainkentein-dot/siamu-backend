import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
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
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/types/auth.types.js';
import { RequireIdempotency } from '../common/decorators/idempotent.decorator.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import {
  ApiIdempotencyHeader,
  ApiZodBody,
} from '../common/swagger/swagger.util.js';
import { PeranPengguna, StatusApproval } from '../generated/prisma/enums.js';
import {
  type DecideApprovalDto,
  decideApprovalSchema,
} from './approval.schemas.js';
import { ApprovalService } from './approval.service.js';

@ApiTags('Approval Center')
@ApiBearerAuth('JWT-auth')
@Controller('approval')
export class ApprovalController {
  constructor(private readonly approvalService: ApprovalService) {}

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @Get()
  @ApiOperation({
    summary: 'Daftar antrean permintaan approval (filter opsional berdasarkan status)',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: Object.values(StatusApproval),
    description: 'Filter status approval (menunggu, disetujui, ditolak, revisi, kedaluwarsa)',
  })
  @ApiResponse({ status: 200, description: 'Daftar approval beserta payloadSnapshot & payloadHash' })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('status') status?: StatusApproval,
  ) {
    return this.approvalService.list(status, user.warungId);
  }

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post(':id/putusan')
  @ApiOperation({
    summary: 'Putuskan permintaan approval: setujui, tolak, atau revisi (khusus pemilik)',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID approval' })
  @ApiIdempotencyHeader()
  @ApiZodBody(decideApprovalSchema, {
    examples: {
      setujui: {
        summary: 'Setujui permintaan',
        value: { putusan: 'setujui', catatan: 'Lanjutkan pesanan ke supplier' },
      },
      tolak: {
        summary: 'Tolak permintaan',
        value: { putusan: 'tolak', catatan: 'Harga supplier masih terlalu tinggi' },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description: 'Keputusan approval tercatat; jika setujui, lanjutkan eksekusi via /agent/approval/:id/eksekusi',
  })
  @ApiResponse({ status: 403, description: 'Hanya Pemilik yang berhak memutuskan approval' })
  decide(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(decideApprovalSchema))
    dto: DecideApprovalDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.approvalService.decide(id, dto, {
      id: user.id,
      role: user.peran,
      warungId: user.warungId,
    });
  }
}
