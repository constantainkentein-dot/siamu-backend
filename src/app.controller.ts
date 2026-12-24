import { Controller, Get, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AppService } from './app.service.js';
import { Public } from './auth/decorators/public.decorator.js';
import { PrismaService } from './prisma/prisma.service.js';

@ApiTags('Health')
@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    @Optional() private readonly prisma?: PrismaService,
  ) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Cek status server' })
  @ApiResponse({ status: 200, description: 'Server aktif' })
  getHello(): string {
    return this.appService.getHello();
  }

  @Public()
  @Get('health')
  @ApiOperation({ summary: 'Health check aplikasi & koneksi PostgreSQL (untuk k8s/tunnel)' })
  @ApiResponse({ status: 200, description: 'Server dan DB sehat' })
  @ApiResponse({ status: 503, description: 'Database tidak dapat dijangkau' })
  async getHealth() {
    if (this.prisma) {
      try {
        await this.prisma.$queryRaw`SELECT 1`;
      } catch (err) {
        throw new ServiceUnavailableException({
          status: 'degraded',
          db: 'down',
          error: err instanceof Error ? err.message : String(err),
          timestamp: new Date().toISOString(),
        });
      }
    }

    return {
      status: 'ok',
      db: this.prisma ? 'up' : 'unconfigured',
      demoMode: process.env.DEMO_MODE === 'true',
      killSwitch: process.env.AGENT_KILL_SWITCH === 'true',
      timestamp: new Date().toISOString(),
    };
  }
}
