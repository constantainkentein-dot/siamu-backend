import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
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
import { ApiIdempotencyHeader, ApiZodBody } from '../common/swagger/swagger.util.js';
import { PeranPengguna } from '../generated/prisma/enums.js';
import { type JawabSesiDto, jawabSesiSchema } from '../kuesioner/kuesioner.schemas.js';
import { KuesionerService } from '../kuesioner/kuesioner.service.js';
import {
  type MulaiEvaluasiDto,
  mulaiEvaluasiSchema,
  type UpdateWarungEvalSettingsDto,
  updateWarungEvalSettingsSchema,
} from './evaluasi.schemas.js';
import { EvaluasiService } from './evaluasi.service.js';

@ApiTags('Evaluasi Harian')
@ApiBearerAuth('JWT-auth')
@Controller()
export class EvaluasiController {
  constructor(
    private readonly evaluasiService: EvaluasiService,
    private readonly kuesionerService: KuesionerService,
  ) {}

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post('evaluasi')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Mulai evaluasi harian adaptif (SRS-02)' })
  @ApiIdempotencyHeader()
  @ApiZodBody(mulaiEvaluasiSchema)
  @ApiResponse({ status: 202, description: 'Evaluasi dimulai (atau menunggu jawaban kuesioner)' })
  @ApiResponse({ status: 409, description: 'RUN_AKTIF: masih ada run aktif untuk warung ini' })
  start(
    @Body(new ZodValidationPipe(mulaiEvaluasiSchema)) dto: MulaiEvaluasiDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.evaluasiService.startEvaluation(dto, {
      id: user.id,
      warungId: user.warungId ?? null,
    });
  }

  @Get('evaluasi')
  @ApiOperation({ summary: 'Riwayat evaluasi harian (default 14 hari terakhir)' })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 14 })
  list(
    @Query('limit') limit: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.evaluasiService.listEvaluations(
      limit ? Number(limit) : 14,
      user.warungId ?? null,
    );
  }

  @Get('evaluasi/aktif')
  @ApiOperation({
    summary: 'Ambil sesi evaluasi aktif warung (untuk pemulihan tab/refresh)',
  })
  @ApiResponse({ status: 200, description: 'Evaluasi aktif dan sesi kuesioner jika ada' })
  getActive(@CurrentUser() user: AuthenticatedUser) {
    return this.evaluasiService.getActiveEvaluation({
      id: user.id,
      role: user.peran,
      warungId: user.warungId ?? null,
    });
  }

  @Get('evaluasi/kandidat-agent')
  @ApiOperation({
    summary: 'Daftar rencana menu dari log Agen AI (yang sudah diterapkan / siap dievaluasi)',
  })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 15 })
  @ApiResponse({
    status: 200,
    description: 'Daftar kandidat rencana Agen AI beserta status penerapan & evaluasinya',
  })
  listAgentCandidates(
    @Query('limit') limit: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.evaluasiService.listAgentPlanCandidates(
      user.warungId ?? null,
      limit ? Number(limit) : 15,
    );
  }

  @Get('evaluasi/sesi/:sesiId')
  @ApiOperation({ summary: 'Ambil sesi kuesioner evaluasi (terfilter sesuai peran)' })
  @ApiParam({ name: 'sesiId', format: 'uuid' })
  getSession(
    @Param('sesiId', ParseUUIDPipe) sesiId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.kuesionerService.getSession(
      sesiId,
      user.peran,
      user.warungId ?? null,
    );
  }

  @Get('evaluasi/:id')
  @ApiOperation({ summary: 'Detail evaluasi harian beserta item & saran penyesuaian' })
  @ApiParam({ name: 'id', format: 'uuid' })
  getOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.evaluasiService.getEvaluation(id, user.warungId ?? null);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.staf)
  @Patch('evaluasi/sesi/:sesiId/draf')
  @ApiOperation({ summary: 'Simpan draf jawaban kuesioner evaluasi' })
  @ApiParam({ name: 'sesiId', format: 'uuid' })
  @ApiZodBody(jawabSesiSchema)
  saveDraft(
    @Param('sesiId', ParseUUIDPipe) sesiId: string,
    @Body(new ZodValidationPipe(jawabSesiSchema)) dto: JawabSesiDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.kuesionerService.saveDraft(
      sesiId,
      dto,
      user.peran,
      user.warungId ?? null,
    );
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.staf)
  @RequireIdempotency()
  @Post('evaluasi/sesi/:sesiId/jawab')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Kirim jawaban kuesioner & hitung saran evaluasi adaptif' })
  @ApiParam({ name: 'sesiId', format: 'uuid' })
  @ApiIdempotencyHeader()
  @ApiZodBody(jawabSesiSchema)
  answerSession(
    @Param('sesiId', ParseUUIDPipe) sesiId: string,
    @Body(new ZodValidationPipe(jawabSesiSchema)) dto: JawabSesiDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.evaluasiService.answerEvaluationSession(sesiId, dto, {
      id: user.id,
      role: user.peran,
      warungId: user.warungId ?? null,
    });
  }

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post('evaluasi/saran/:id/terapkan')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Terapkan saran KUANTITAS ke target_porsi_berikut menu' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiIdempotencyHeader()
  terapkanSaran(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.evaluasiService.terapkanSaran(
      id,
      user.id,
      user.warungId ?? null,
    );
  }

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post('evaluasi/saran/:id/abaikan')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Abaikan saran penyesuaian' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiIdempotencyHeader()
  abaikanSaran(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.evaluasiService.abaikanSaran(
      id,
      user.id,
      user.warungId ?? null,
    );
  }

  @Roles(PeranPengguna.pemilik)
  @Patch('warung/pengaturan-evaluasi')
  @ApiOperation({ summary: 'Atur jam operasional, langkah porsi, dan buffer evaluasi' })
  @ApiZodBody(updateWarungEvalSettingsSchema)
  updateWarungSettings(
    @Body(new ZodValidationPipe(updateWarungEvalSettingsSchema))
    dto: UpdateWarungEvalSettingsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.evaluasiService.updateWarungEvalSettings(
      dto,
      user.warungId ?? null,
    );
  }
}
