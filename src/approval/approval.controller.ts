import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/types/auth.types.js';
import { RequireIdempotency } from '../common/decorators/idempotent.decorator.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { PeranPengguna, StatusApproval } from '../generated/prisma/enums.js';
import { ApprovalService, decideApprovalSchema } from './approval.service.js';

@Controller('approval')
export class ApprovalController {
  constructor(private readonly approvalService: ApprovalService) {}

  @Roles(PeranPengguna.pemilik, PeranPengguna.agen)
  @Get()
  list(@Query('status') status?: StatusApproval) {
    return this.approvalService.list(status);
  }

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post(':id/putusan')
  decide(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(decideApprovalSchema))
    dto: z.infer<typeof decideApprovalSchema>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.approvalService.decide(id, dto, {
      id: user.id,
      role: user.peran,
    });
  }
}
