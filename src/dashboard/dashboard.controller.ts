import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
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
  getSummary(@Query('tanggal') tanggal?: string) {
    return this.dashboardService.getSummary(tanggal);
  }
}
