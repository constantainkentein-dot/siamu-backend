import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/types/auth.types.js';
import { PeranPengguna } from '../generated/prisma/enums.js';
import { AuditService } from './audit.service.js';

@ApiTags('Audit')
@ApiBearerAuth('JWT-auth')
@Controller('audit')
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Roles(PeranPengguna.pemilik)
  @Get()
  @ApiOperation({ summary: 'Daftar log audit append-only berantai hash' })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 50 })
  @ApiQuery({ name: 'cursor', required: false, type: String })
  @ApiQuery({ name: 'aksi', required: false, type: String })
  @ApiQuery({ name: 'entitas', required: false, type: String })
  @ApiResponse({ status: 200, description: 'Daftar entri audit_log' })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
    @Query('aksi') aksi?: string,
    @Query('entitas') entitas?: string,
  ) {
    return this.auditService.list({
      limit: limit ? Number(limit) : 50,
      cursor,
      aksi,
      entitas,
      warungId: user.warungId,
    });
  }

  @Roles(PeranPengguna.pemilik)
  @Get('verify')
  @ApiOperation({ summary: 'Verifikasi integritas rantai hash SHA-256 audit_log' })
  @ApiResponse({ status: 200, description: 'Status validitas rantai hash' })
  verifyChain() {
    return this.auditService.verifyChain();
  }
}
