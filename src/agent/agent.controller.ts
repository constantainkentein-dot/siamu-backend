import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Optional,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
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
import { PeranPengguna } from '../generated/prisma/enums.js';
import {
  type ApplyAgentRunPlanDto,
  applyAgentRunPlanSchema,
  type ExtractNotaDto,
  extractNotaSchema,
  type GenerateCookingStepsDto,
  generateCookingStepsSchema,
  type GenerateMenuPhotoDto,
  generateMenuPhotoSchema,
  type GenerateRecipeDto,
  generateRecipeSchema,
  type JawabAgentRunDto,
  jawabAgentRunSchema,
  type StartAgentRunDto,
  startAgentRunSchema,
  type WebResearchDto,
  webResearchSchema,
} from './agent.schemas.js';
import { AgentService } from './agent.service.js';
import { MenuImageService } from './creative/menu-image.service.js';
import { RecipeCreativeService } from './creative/recipe-creative.service.js';

@ApiTags('Agent AI (Mastra)')
@ApiBearerAuth('JWT-auth')
@Controller('agent')
export class AgentController {
  constructor(
    private readonly agentService: AgentService,
    @Optional() private readonly recipeCreativeService?: RecipeCreativeService,
    @Optional() private readonly menuImageService?: MenuImageService,
  ) {}

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post('run')
  @ApiOperation({
    summary: 'Jalankan Agen Perencana Menu & Stok (Mastra Workflow + Tool Calling)',
    description:
      'Menjalankan siklus agen (baca stok FEFO -> baca resep -> hitung HPP/margin -> cek kelayakan -> simpan draf menu -> hitung restock & draf PO -> buat draf teks menu -> ajukan aksi R2 ke Approval Center).',
  })
  @ApiIdempotencyHeader()
  @ApiZodBody(startAgentRunSchema, {
    examples: {
      llmMode: {
        summary: 'Mode LLM (Mastra Agent + Gemini)',
        value: {
          tanggal: '2026-12-22',
          tujuan: 'Susun menu besok dengan memprioritaskan bahan hampir kedaluwarsa',
          targetPorsi: 20,
          catatan: 'Tanpa seafood',
          mode: 'llm',
          modeDemo: true,
          fallbackOnLlmError: true,
          async: false,
        },
      },
      ruleMode: {
        summary: 'Mode Aturan Deterministik (Tanpa LLM)',
        value: {
          tanggal: '2026-12-22',
          tujuan: 'Susun menu besok',
          targetPorsi: 20,
          mode: 'aturan',
          modeDemo: true,
          async: false,
        },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description: 'Hasil run agen beserta ringkasan, ID draf/approval, dan jejak toolCalls',
    schema: {
      type: 'object',
      properties: {
        runId: { type: 'string', format: 'uuid' },
        status: {
          type: 'string',
          enum: [
            'berjalan',
            'menunggu_jawaban',
            'menunggu_approval',
            'selesai',
            'gagal',
            'dibatasi',
            'dibatalkan',
          ],
        },
        usedFallback: { type: 'boolean' },
        ringkasan: { type: 'string' },
        menuHarianIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
        pesananIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
        hargaRequestIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
        kontenIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
        approvalIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
        sesiPertanyaanAktif: { type: 'object', nullable: true },
        hppPerencanaan: { type: 'object', nullable: true },
        drafResep: { type: 'object', nullable: true },
        fotoReferensi: { type: 'array', items: { type: 'object' } },
        toolCallsCount: { type: 'number' },
        rateLimitWaitCount: { type: 'number' },
        totalRateLimitWaitMs: { type: 'number' },
        numberValidationPassed: { type: 'boolean' },
        errorMessage: { type: 'string', nullable: true },
        toolCalls: { type: 'array', items: { type: 'object' } },
      },
    },
  })
  startRun(
    @Body(new ZodValidationPipe(startAgentRunSchema))
    dto: StartAgentRunDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.agentService.startRun(dto, user);
  }

  @Roles(PeranPengguna.pemilik)
  @Get('run')
  @ApiOperation({ summary: 'Daftar riwayat eksekusi agen (khusus pemilik)' })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 30 })
  @ApiResponse({ status: 200, description: 'Daftar agentRun terbaru beserta jumlah toolCalls' })
  listRuns(@Query('limit') limit?: string) {
    return this.agentService.listRuns(
      limit ? Math.min(Number(limit) || 30, 100) : 30,
    );
  }

  @Roles(PeranPengguna.pemilik)
  @Get('run/:id')
  @ApiOperation({ summary: 'Detail agentRun beserta seluruh log toolCalls' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID agent run' })
  @ApiResponse({ status: 200, description: 'Detail run agen dan jejak langkah tool' })
  @ApiResponse({ status: 404, description: 'Agent run tidak ditemukan' })
  getRun(@Param('id', ParseUUIDPipe) id: string) {
    return this.agentService.getRun(id);
  }

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post('run/:id/jawab')
  @ApiOperation({
    summary: 'Jawab pertanyaan klarifikasi agen (Ronde 1 -> hitung HPP akurat -> output final)',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID agent run berstatus menunggu_jawaban' })
  @ApiIdempotencyHeader()
  @ApiZodBody(jawabAgentRunSchema, {
    examples: {
      contohJawab: {
        summary: 'Contoh jawaban pemilik untuk hitung HPP & lanjutkan run',
        value: {
          versi: 1,
          jawaban: [
            { pertanyaanId: 'plan_target_porsi_1', status: 'DIJAWAB', nilai: 30 },
            { pertanyaanId: 'plan_modal_per_porsi_2', status: 'DIJAWAB', nilai: 10500 },
            { pertanyaanId: 'plan_target_margin_4', status: 'DIJAWAB', nilai: 35 },
          ],
        },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description: 'Run agen dilanjutkan dengan HPP & margin terverifikasi',
  })
  jawabRun(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(jawabAgentRunSchema)) dto: JawabAgentRunDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.agentService.jawabRun(id, dto, user);
  }

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post('run/:id/terapkan')
  @ApiOperation({
    summary: 'Terapkan rencana menu dari agent run menjadi MenuHarian disetujui & siap dievaluasi di /evaluasi',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID agent run yang telah selesai' })
  @ApiIdempotencyHeader()
  @ApiZodBody(applyAgentRunPlanSchema)
  @ApiResponse({
    status: 201,
    description: 'Menu & MenuHarian berhasil diterapkan dan dicatat ke log plan.diterapkan',
  })
  applyRunPlan(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(applyAgentRunPlanSchema)) dto: ApplyAgentRunPlanDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.agentService.applyRunPlan(id, dto, user);
  }

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post('run/:id/batal')
  @ApiOperation({ summary: 'Batalkan run agen yang sedang berjalan' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID agent run' })
  @ApiIdempotencyHeader()
  @ApiResponse({ status: 201, description: 'Run agen dibatalkan' })
  cancelRun(@Param('id', ParseUUIDPipe) id: string) {
    return this.agentService.cancelRun(id);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.staf)
  @RequireIdempotency()
  @Post('nota/ekstrak')
  @ApiOperation({
    summary: 'Ekstrak teks OCR/nota belanja menjadi draf impor stok (tahan prompt injection)',
  })
  @ApiIdempotencyHeader()
  @ApiZodBody(extractNotaSchema, {
    examples: {
      notaContoh: {
        summary: 'Contoh teks nota belanja',
        value: {
          rawText: 'Ayam Fillet 3 kg 114000\nCabai Rawit 0.5 kg 30000',
          nomorNota: 'NOTA-001',
          tglNota: '2026-12-21',
        },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description: 'Hasil ekstraksi disimpan sebagai draf menunggu_konfirmasi',
  })
  extractNota(
    @Body(new ZodValidationPipe(extractNotaSchema))
    dto: ExtractNotaDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.agentService.extractNota(dto, user);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.staf)
  @RequireIdempotency()
  @Post('nota/upload')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
  )
  @ApiOperation({
    summary: 'Unggah foto atau dokumen nota (JPG/PNG/PDF max 10 MB) untuk ekstraksi multimodal menjadi draf impor stok (sinkron atau async=true)',
  })
  @ApiConsumes('multipart/form-data')
  @ApiQuery({
    name: 'async',
    required: false,
    type: Boolean,
    description: 'Jika true, kembalikan 202 diproses segera dan proses Vision OCR di latar belakang',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary' },
        nomorNota: { type: 'string', example: 'NOTA-002' },
        tglNota: { type: 'string', example: '2026-12-21' },
        supplierId: { type: 'string', format: 'uuid' },
        rawText: { type: 'string', description: 'Opsional fallback teks jika tanpa API key vision' },
        async: { type: 'boolean', description: 'Proses ekstraksi di background dan kembalikan 202 diproses' },
      },
    },
  })
  @ApiIdempotencyHeader()
  @ApiResponse({
    status: 201,
    description: 'Mode sinkron: foto nota diekstrak dan disimpan sebagai draf menunggu_konfirmasi',
  })
  @ApiResponse({
    status: 202,
    description: 'Mode async (async=true): file tersimpan dan impor_stok berstatus diproses untuk di-poll via GET /impor-stok/:id',
  })
  async uploadNota(
    @UploadedFile()
    file:
      | { buffer: Buffer; mimetype: string; originalname: string; size: number }
      | undefined,
    @Body()
    body: {
      nomorNota?: string;
      tglNota?: string;
      supplierId?: string;
      rawText?: string;
      async?: string | boolean;
    },
    @Query('async') asyncQuery: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const isAsync =
      asyncQuery === 'true' || body?.async === true || body?.async === 'true';
    const result = await this.agentService.extractNotaFromImage(
      file,
      { ...(body ?? {}), async: isAsync },
      user,
    );
    if (isAsync) {
      res.status(HttpStatus.ACCEPTED);
    }
    return result;
  }

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post('approval/:id/eksekusi')
  @ApiOperation({
    summary: 'Eksekutor tunggal aksi R2 setelah approval berstatus disetujui (khusus pemilik)',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID approval yang sudah disetujui' })
  @ApiIdempotencyHeader()
  @ApiResponse({ status: 201, description: 'Aksi R2 berhasil dieksekusi' })
  @ApiResponse({ status: 403, description: 'Approval belum disetujui Pemilik' })
  @ApiResponse({ status: 409, description: 'Approval kedaluwarsa, sudah dipakai, atau payload berubah' })
  executeApproval(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.agentService.executeApprovedAction(id, user);
  }

  @Roles(PeranPengguna.pemilik, PeranPengguna.staf)
  @Post('riset-web')
  @ApiOperation({
    summary: 'Riset pasar, harga pesaing, atau ide resep via Mastra webSearchTool & webFetchTool (anti-SSRF)',
  })
  @ApiZodBody(webResearchSchema)
  @ApiResponse({ status: 201, description: 'Ringkasan riset web tersanitasi (<untrusted_data>)' })
  runWebResearch(
    @Body(new ZodValidationPipe(webResearchSchema)) dto: WebResearchDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.recipeCreativeService!.runWebResearch(dto, user);
  }

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post('resep/generate')
  @ApiOperation({
    summary: 'Generate draf resep baru & langkah masak dari stok aktif/FEFO (HPP dihitung deterministik)',
  })
  @ApiIdempotencyHeader()
  @ApiZodBody(generateRecipeSchema)
  @ApiResponse({ status: 201, description: 'Draf resep siap review sebelum disimpan ke master Menu' })
  generateRecipeDraft(
    @Body(new ZodValidationPipe(generateRecipeSchema)) dto: GenerateRecipeDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.recipeCreativeService!.generateRecipeDraft(dto, user);
  }

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post('menu/:id/langkah-masak/generate')
  @ApiOperation({
    summary: 'Generate & simpan panduan langkah memasak (step-by-step) untuk menu yang sudah ada',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID Menu' })
  @ApiIdempotencyHeader()
  @ApiZodBody(generateCookingStepsSchema)
  @ApiResponse({ status: 201, description: 'Langkah masak berhasil dibuat dan disimpan ke Menu' })
  generateMenuCookingSteps(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(generateCookingStepsSchema))
    dto: GenerateCookingStepsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.recipeCreativeService!.generateCookingStepsForMenu(id, dto, user);
  }

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post('menu/:id/foto/generate')
  @ApiOperation({
    summary: 'Generate foto menu via Google Gemini Image / OpenAI-compatible API dan simpan persisten ke PVC',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID Menu' })
  @ApiQuery({
    name: 'async',
    required: false,
    type: Boolean,
    description: 'Jika true, kembalikan 202 diproses segera dan generate foto di latar belakang',
  })
  @ApiIdempotencyHeader()
  @ApiZodBody(generateMenuPhotoSchema)
  @ApiResponse({ status: 201, description: 'Foto menu selesai dibuat (mode sinkron)' })
  @ApiResponse({ status: 202, description: 'Generasi foto dimulai di latar belakang (fotoStatus: diproses)' })
  async generateMenuPhoto(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(generateMenuPhotoSchema))
    dto: GenerateMenuPhotoDto,
    @Query('async') asyncQuery: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const isAsync = asyncQuery === 'true' || dto.async === true;
    const result = await this.menuImageService!.generateMenuPhoto(
      id,
      { ...dto, async: isAsync },
      user,
    );
    if (isAsync) {
      res.status(HttpStatus.ACCEPTED);
    }
    return result;
  }
}
