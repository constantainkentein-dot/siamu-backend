import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/types/auth.types.js';
import { DashboardService } from './dashboard.service.js';

@ApiTags('Dashboard')
@ApiBearerAuth('JWT-auth')
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Get()
  @ApiOperation({
    summary: 'Ringkasan dashboard warung (stok expiring, menu hari ini, approval menunggu, pesanan)',
  })
  @ApiQuery({ name: 'tanggal', required: false, example: '2026-12-21' })
  @ApiResponse({ status: 200, description: 'Data agregasi dashboard warung' })
  getSummary(
    @CurrentUser() user: AuthenticatedUser,
    @Query('tanggal') tanggal?: string,
  ) {
    return this.dashboardService.getSummary(tanggal, user.warungId);
  }
}
