import {
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/types/auth.types.js';
import { DomainException } from '../common/exceptions/domain.exception.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RunEventService } from './run-event.service.js';

@ApiTags('Agent AI (Mastra)')
@ApiBearerAuth('JWT-auth')
@Controller()
export class RunEventsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runEventService: RunEventService,
  ) {}

  @Get('agen/run/:id/events')
  @ApiOperation({
    summary: 'Stream SSE kejadian run agen & evaluasi (supports Last-Event-ID replay)',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID agent run' })
  @ApiHeader({
    name: 'Last-Event-ID',
    required: false,
    description: 'Nomor urut event terakhir untuk replay pasca-putus/jawab kuesioner',
  })
  @ApiQuery({ name: 'lastEventId', required: false, type: String })
  @ApiResponse({ status: 200, description: 'SSE text/event-stream' })
  @ApiResponse({ status: 403, description: 'Run bukan milik warung pengguna' })
  @ApiResponse({ status: 404, description: 'Agent run tidak ditemukan' })
  streamAgenEvents(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('last-event-id') lastEventIdHeader: string | undefined,
    @Query('lastEventId') lastEventIdQuery: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
    @Res() res: Response,
  ) {
    return this.handleStream(
      id,
      lastEventIdHeader ?? lastEventIdQuery,
      user,
      res,
    );
  }

  @Get('agent/run/:id/events')
  @ApiOperation({
    summary: 'Alias stream SSE kejadian run agen (supports Last-Event-ID replay)',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID agent run' })
  streamAgentEventsAlias(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('last-event-id') lastEventIdHeader: string | undefined,
    @Query('lastEventId') lastEventIdQuery: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
    @Res() res: Response,
  ) {
    return this.handleStream(
      id,
      lastEventIdHeader ?? lastEventIdQuery,
      user,
      res,
    );
  }

  private async handleStream(
    runId: string,
    lastEventId: string | undefined,
    user: AuthenticatedUser,
    res: Response,
  ) {
    const run = await this.prisma.agentRun.findUnique({
      where: { id: runId },
      select: { id: true, warungId: true },
    });

    if (!run) {
      throw new DomainException('NOT_FOUND', 'Agent run tidak ditemukan');
    }

    if (run.warungId && user.warungId && run.warungId !== user.warungId) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Akses ditolak: run bukan milik warung Anda',
      );
    }

    await this.runEventService.streamRun(runId, lastEventId, res);
  }
}
