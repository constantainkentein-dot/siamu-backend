import { Injectable, Logger } from '@nestjs/common';
import { Agent, type ToolsInput } from '@mastra/core/agent';
import { UnicodeNormalizer } from '@mastra/core/processors';
import { createTool } from '@mastra/core/tools';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { z } from 'zod';
import { AuthenticatedUser } from '../../auth/types/auth.types.js';
import { DomainException } from '../../common/exceptions/domain.exception.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { StorageService } from '../../storage/storage.service.js';
import {
  detectPromptInjection,
  neutralizeInjectionText,
} from '../agent.context.js';
import {
  DapurBijakInputGuardProcessor,
  DapurBijakOutputGuardProcessor,
} from '../agents/menu.planner.agent.js';
import {
  DEFAULT_IMAGE_GEN_MODEL,
  getGoogleApiKey,
  hasConfiguredLlmCredentials,
  normalizeGoogleImageModelId,
  pickAgentModelForAgent,
  resolveAgentModelLabel,
} from '../model/agent-model.factory.js';
import { CostGuardService } from '../policies/cost-guard.service.js';
import {
  downloadPublicImageBuffer,
  searchFoodImages,
  type WebImageCandidate,
} from '../tools/web-image-search.js';

export type MenuPhotoStyle = 'warung_modern' | 'studio_cerah' | 'flat_lay';

export interface GenerateMenuPhotoResult {
  menuId: string;
  fotoStatus: 'diproses' | 'selesai' | 'gagal';
  fotoUrl: string | null;
  storageDriver: 'local' | null;
  model: string;
  simulasi: boolean;
  async: boolean;
  sumberFotoUrl?: string | null;
  judulSumber?: string | null;
  lisensi?: string | null;
  kandidatGambar?: WebImageCandidate[];
  agentQueryUsed?: string | null;
  agentToolCalled?: boolean;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function createPngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/**
 * Pure-Node deterministic valid PNG generator for DEMO_MODE / offline fallback.
 * Produces an authentic PNG binary with zero native canvas/sharp dependencies.
 */
export function buildDeterministicPlaceholderPng(
  seedText: string,
  width = 64,
  height = 64,
): Buffer {
  const hash = createHash('sha256').update(seedText).digest();
  const baseR = 180 + (hash[0] % 60);
  const baseG = 95 + (hash[1] % 90);
  const baseB = 45 + (hash[2] % 60);

  const rawRows: Buffer[] = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 4);
    row[0] = 0; // filter type None
    for (let x = 0; x < width; x++) {
      const idx = 1 + x * 4;
      const dx = (x - width / 2) / (width / 2);
      const dy = (y - height / 2) / (height / 2);
      const dist = Math.sqrt(dx * dx + dy * dy);
      const isPlate = dist < 0.65;
      const isGarnish = dist < 0.28;

      if (isGarnish) {
        row[idx] = Math.min(255, baseR + 20);
        row[idx + 1] = Math.min(255, baseG + 55);
        row[idx + 2] = 60;
        row[idx + 3] = 255;
      } else if (isPlate) {
        row[idx] = 248;
        row[idx + 1] = 244;
        row[idx + 2] = 236;
        row[idx + 3] = 255;
      } else {
        row[idx] = Math.max(0, Math.min(255, baseR - Math.floor((y / height) * 40)));
        row[idx + 1] = Math.max(0, Math.min(255, baseG - Math.floor((x / width) * 25)));
        row[idx + 2] = baseB;
        row[idx + 3] = 255;
      }
    }
    rawRows.push(row);
  }

  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = deflateSync(Buffer.concat(rawRows));
  return Buffer.concat([
    signature,
    createPngChunk('IHDR', ihdr),
    createPngChunk('IDAT', compressed),
    createPngChunk('IEND', Buffer.alloc(0)),
  ]);
}

@Injectable()
export class MenuImageService {
  private readonly logger = new Logger(MenuImageService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storageService: StorageService,
    private readonly costGuard: CostGuardService,
  ) {}

  async generateMenuPhoto(
    menuId: string,
    dto: {
      gayaFoto?: MenuPhotoStyle;
      catatanVisual?: string;
      selectedImageUrl?: string;
      queryGambar?: string;
      async?: boolean;
      modeDemo?: boolean;
    },
    user: AuthenticatedUser,
  ): Promise<GenerateMenuPhotoResult> {
    await this.costGuard.assertWithinRateLimit(user.warungId ?? null);

    const menu = await this.prisma.menu.findUnique({
      where: { id: menuId },
      include: {
        resepItems: {
          include: { bahan: true },
        },
      },
    });

    if (!menu) {
      throw new DomainException('NOT_FOUND', 'Menu tidak ditemukan');
    }

    if (menu.warungId && user.warungId && menu.warungId !== user.warungId) {
      throw new DomainException(
        'FORBIDDEN_ROLE',
        'Akses ditolak: menu bukan milik warung Anda',
      );
    }

    const prompt = this.buildFoodPhotoPrompt({
      namaMenu: menu.nama,
      kategori: menu.kategori,
      deskripsi: menu.deskripsi,
      bahanList: menu.resepItems.map((r) => r.bahan.nama),
      gayaFoto: dto.gayaFoto ?? 'warung_modern',
      catatanVisual: dto.catatanVisual,
    });

    const isDemo = Boolean(dto.modeDemo || process.env.DEMO_MODE === 'true');
    const isAsync = Boolean(dto.async);

    if (isAsync) {
      await this.prisma.menu.update({
        where: { id: menu.id },
        data: {
          fotoStatus: 'diproses',
          version: { increment: 1 },
        },
      });

      void this.processMenuPhotoInBackground(menu, dto, prompt, isDemo);

      return {
        menuId: menu.id,
        fotoStatus: 'diproses',
        fotoUrl: menu.fotoUrl ?? null,
        storageDriver: null,
        model: this.resolveExpectedImageModelLabel(isDemo),
        simulasi: isDemo,
        async: true,
      };
    }

    const generated = await this.resolveOrGeneratePhoto(menu, dto, prompt, isDemo);
    const uploaded = await this.storageService.uploadMenuImage({
      buffer: generated.buffer,
      mimetype: generated.mimetype,
    });

    await this.prisma.menu.update({
      where: { id: menu.id },
      data: {
        fotoUrl: uploaded.url,
        fotoStatus: 'selesai',
        version: { increment: 1 },
      },
    });

    return {
      menuId: menu.id,
      fotoStatus: 'selesai',
      fotoUrl: uploaded.url,
      storageDriver: uploaded.driver,
      model: generated.model,
      simulasi: generated.simulasi,
      async: false,
      sumberFotoUrl: generated.sumberFotoUrl ?? null,
      judulSumber: generated.judulSumber ?? null,
      lisensi: generated.lisensi ?? null,
      kandidatGambar: generated.kandidatGambar ?? [],
      agentQueryUsed: generated.agentQueryUsed ?? null,
      agentToolCalled: generated.agentToolCalled ?? false,
    };
  }

  private async processMenuPhotoInBackground(
    menu: {
      id: string;
      nama: string;
      kategori: string | null;
      deskripsi: string | null;
    },
    dto: {
      selectedImageUrl?: string;
      queryGambar?: string;
      catatanVisual?: string;
    },
    prompt: string,
    isDemo: boolean,
  ): Promise<void> {
    try {
      const generated = await this.resolveOrGeneratePhoto(
        menu,
        dto,
        prompt,
        isDemo,
      );
      const uploaded = await this.storageService.uploadMenuImage({
        buffer: generated.buffer,
        mimetype: generated.mimetype,
      });

      await this.prisma.menu.update({
        where: { id: menu.id },
        data: {
          fotoUrl: uploaded.url,
          fotoStatus: 'selesai',
          version: { increment: 1 },
        },
      });
    } catch (err) {
      this.logger.warn(
        `Async menu photo resolution failed for menuId=${menu.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
      try {
        await this.prisma.menu.update({
          where: { id: menu.id },
          data: {
            fotoStatus: 'gagal',
            version: { increment: 1 },
          },
        });
      } catch {
        // Ignore follow-up DB update failure if menu was deleted
      }
    }
  }

  private async resolveOrGeneratePhoto(
    menu: {
      id: string;
      nama: string;
      kategori: string | null;
      deskripsi: string | null;
    },
    dto: {
      selectedImageUrl?: string;
      queryGambar?: string;
    },
    prompt: string,
    isDemo: boolean,
  ): Promise<{
    buffer: Buffer;
    mimetype: string;
    model: string;
    simulasi: boolean;
    sumberFotoUrl?: string | null;
    judulSumber?: string | null;
    lisensi?: string | null;
    kandidatGambar?: WebImageCandidate[];
    agentQueryUsed?: string | null;
    agentToolCalled?: boolean;
  }> {
    const driver = process.env.IMAGE_GEN_DRIVER?.trim() || 'web_search';
    if (driver !== 'web_search' && !dto.selectedImageUrl) {
      return this.generateImageBuffer(menu.nama, prompt, isDemo);
    }

    const killSwitch = await this.costGuard.isKillSwitchEnabled();

    if (dto.selectedImageUrl) {
      const downloaded = await downloadPublicImageBuffer(dto.selectedImageUrl);
      return {
        buffer: downloaded.buffer,
        mimetype: downloaded.mimetype,
        model: 'web-image-selected',
        simulasi: false,
        sumberFotoUrl: downloaded.finalUrl,
        judulSumber: menu.nama,
        lisensi: 'Dipilih dari hasil pencarian web',
        kandidatGambar: [
          {
            judul: menu.nama,
            imageUrl: downloaded.finalUrl,
            thumbnailUrl: downloaded.finalUrl,
            sumberUrl: downloaded.finalUrl,
            provider: 'wikipedia_id',
          },
        ],
        agentQueryUsed: dto.queryGambar ?? menu.nama,
        agentToolCalled: false,
      };
    }

    if (isDemo || killSwitch) {
      const demoCandidates = await searchFoodImages(
        dto.queryGambar || menu.nama,
        { limit: 3, modeDemo: true },
      );
      return {
        buffer: buildDeterministicPlaceholderPng(menu.nama),
        mimetype: 'image/png',
        model: isDemo ? 'demo-placeholder' : 'kill-switch-placeholder',
        simulasi: true,
        sumberFotoUrl: demoCandidates[0]?.sumberUrl ?? null,
        judulSumber: demoCandidates[0]?.judul ?? menu.nama,
        lisensi: demoCandidates[0]?.lisensi ?? 'Simulasi',
        kandidatGambar: demoCandidates,
        agentQueryUsed: dto.queryGambar || menu.nama,
        agentToolCalled: false,
      };
    }

    const { candidates, selectedIndex, queryUsed, toolCalled, modelUsed } =
      await this.curateFoodPhotoViaMastraAgent(
        menu.nama,
        menu.kategori,
        dto.queryGambar,
      );

    const orderedCandidates =
      selectedIndex >= 0 && selectedIndex < candidates.length
        ? [
            candidates[selectedIndex],
            ...candidates.filter((_, idx) => idx !== selectedIndex),
          ]
        : candidates;

    for (const candidate of orderedCandidates) {
      try {
        const downloaded = await downloadPublicImageBuffer(candidate.imageUrl);
        return {
          buffer: downloaded.buffer,
          mimetype: downloaded.mimetype,
          model: modelUsed,
          simulasi: false,
          sumberFotoUrl: candidate.sumberUrl,
          judulSumber: candidate.judul,
          lisensi: candidate.lisensi ?? candidate.provider,
          kandidatGambar: orderedCandidates,
          agentQueryUsed: queryUsed,
          agentToolCalled: toolCalled,
        };
      } catch (err) {
        this.logger.warn(
          `Skipped candidate image ${candidate.imageUrl}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    return {
      buffer: buildDeterministicPlaceholderPng(menu.nama),
      mimetype: 'image/png',
      model: `${modelUsed} (placeholder-fallback)`,
      simulasi: true,
      sumberFotoUrl: null,
      judulSumber: menu.nama,
      lisensi: 'Fallback Placeholder',
      kandidatGambar: orderedCandidates,
      agentQueryUsed: queryUsed,
      agentToolCalled: toolCalled,
    };
  }

  private async curateFoodPhotoViaMastraAgent(
    namaMenu: string,
    kategori: string | null,
    customQuery?: string,
  ): Promise<{
    candidates: WebImageCandidate[];
    selectedIndex: number;
    queryUsed: string;
    toolCalled: boolean;
    modelUsed: string;
  }> {
    const initialQuery = customQuery?.trim() || namaMenu;

    if (!hasConfiguredLlmCredentials()) {
      const fallback = await searchFoodImages(initialQuery, { limit: 5 });
      return {
        candidates: fallback,
        selectedIndex: 0,
        queryUsed: initialQuery,
        toolCalled: false,
        modelUsed: 'web-image-search',
      };
    }

    const capturedCandidates: WebImageCandidate[] = [];
    const seenUrls = new Set<string>();
    let lastQueryUsed = initialQuery;
    let toolCalled = false;

    const cariGambarTool = createTool({
      id: 'cari_gambar_makanan',
      description:
        'Mencari foto makanan nyata dari Wikipedia Indonesia / Wikimedia Commons berdasarkan kata kunci masakan Indonesia.',
      inputSchema: z.object({
        query: z.string().trim().min(2).max(120),
        limit: z.number().int().min(1).max(6).optional().default(5),
      }),
      execute: async (input) => {
        toolCalled = true;
        lastQueryUsed = input.query;
        const found = await searchFoodImages(input.query, {
          limit: input.limit ?? 5,
        });
        for (const item of found) {
          if (!seenUrls.has(item.imageUrl)) {
            seenUrls.add(item.imageUrl);
            capturedCandidates.push(item);
          }
        }
        return {
          jumlah: found.length,
          kandidat: found.map((c, idx) => ({
            index: idx,
            judul: c.judul,
            provider: c.provider,
            sumberUrl: c.sumberUrl,
          })),
        };
      },
    });

    const model = pickAgentModelForAgent('default');
    const modelLabel = resolveAgentModelLabel('default', model);

    try {
      const agent = new Agent({
        id: 'menu-photo-curator-agent',
        name: 'Agen Kurator Foto Menu DapurBijak',
        instructions: [
          'Anda bertugas mencari foto makanan asli untuk buku menu warung makan Indonesia.',
          'WAJIB memanggil tool `cari_gambar_makanan` minimal 1 kali menggunakan kata kunci masakan Indonesia yang bersih dan umum (misalnya "Ayam geprek", "Soto ayam", "Tahu telur").',
          'Setelah mendapat daftar kandidat, pilih index kandidat terbaik yang paling cocok dengan menu (jika kurang cocok, coba cari sekali lagi dengan kata kunci lebih umum).',
          'Jawab HANYA dengan JSON: { "selectedIndex": number, "alasan": string }.',
        ].join(' '),
        model,
        tools: { cari_gambar_makanan: cariGambarTool } as ToolsInput,
        inputProcessors: [
          new UnicodeNormalizer({
            stripControlChars: true,
            collapseWhitespace: true,
          }),
          new DapurBijakInputGuardProcessor(),
        ],
        outputProcessors: [new DapurBijakOutputGuardProcessor()],
        defaultOptions: { maxSteps: 4 },
      });

      const res = await agent.generate(
        [
          `Nama menu: "${namaMenu}"${kategori ? ` (${kategori})` : ''}.`,
          customQuery ? `Petunjuk pencarian: "${customQuery}"` : '',
          'Cari dan pilih 1 foto terbaik melalui `cari_gambar_makanan`.',
        ]
          .filter(Boolean)
          .join('\n'),
      );

      let selectedIndex = 0;
      try {
        const fenced = res.text.match(/\{[\s\S]*\}/);
        if (fenced) {
          const parsed = JSON.parse(fenced[0]) as { selectedIndex?: unknown };
          if (
            typeof parsed.selectedIndex === 'number' &&
            Number.isInteger(parsed.selectedIndex) &&
            parsed.selectedIndex >= 0 &&
            parsed.selectedIndex < capturedCandidates.length
          ) {
            selectedIndex = parsed.selectedIndex;
          }
        }
      } catch {
        selectedIndex = 0;
      }

      if (capturedCandidates.length === 0) {
        const fallback = await searchFoodImages(initialQuery, { limit: 5 });
        return {
          candidates: fallback,
          selectedIndex: 0,
          queryUsed: lastQueryUsed,
          toolCalled,
          modelUsed: `web-search (${modelLabel})`,
        };
      }

      return {
        candidates: capturedCandidates,
        selectedIndex,
        queryUsed: lastQueryUsed,
        toolCalled,
        modelUsed: `web-search (${modelLabel})`,
      };
    } catch (err) {
      this.logger.warn(
        `Photo curator Mastra agent fallback: ${err instanceof Error ? err.message : String(err)}`,
      );
      const candidates =
        capturedCandidates.length > 0
          ? capturedCandidates
          : await searchFoodImages(initialQuery, { limit: 5 });
      return {
        candidates,
        selectedIndex: 0,
        queryUsed: lastQueryUsed,
        toolCalled,
        modelUsed: 'web-image-search (fallback)',
      };
    }
  }

  private resolveExpectedImageModelLabel(isDemo: boolean): string {
    if (isDemo) return 'demo-placeholder';
    const driver = process.env.IMAGE_GEN_DRIVER?.trim() || 'web_search';
    if (driver === 'web_search') {
      return `web-search (${resolveAgentModelLabel('default')})`;
    }
    if (driver === 'openai_compat') {
      return process.env.IMAGE_GEN_MODEL?.trim() || 'gpt-image-1';
    }
    if (driver === 'huggingface') {
      const raw = process.env.IMAGE_GEN_MODEL?.trim();
      return raw && !raw.startsWith('gemini-') && !raw.startsWith('imagen-')
        ? raw
        : 'black-forest-labs/FLUX.1-schnell';
    }
    return normalizeGoogleImageModelId(
      process.env.IMAGE_GEN_MODEL?.trim() || DEFAULT_IMAGE_GEN_MODEL,
    );
  }

  private buildFoodPhotoPrompt(params: {
    namaMenu: string;
    kategori: string | null;
    deskripsi: string | null;
    bahanList: string[];
    gayaFoto: MenuPhotoStyle;
    catatanVisual?: string;
  }): string {
    const styleGuide: Record<MenuPhotoStyle, string> = {
      warung_modern:
        'authentic warm Indonesian modern warung tabletop presentation on a ceramic plate, natural morning window daylight, appetizing steam, shallow depth of field',
      studio_cerah:
        'bright clean commercial food photography on soft cream backdrop, crisp studio lighting, appetizing glaze and fresh herbs garnish',
      flat_lay:
        'overhead 90-degree flat-lay food photography on warm wooden dining table with small sambal bowl and traditional cutlery accents',
    };

    let cleanNote = '';
    if (params.catatanVisual) {
      const stripped = params.catatanVisual
        .replace(/<[^>]+>/g, ' ')
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .trim();
      const check = detectPromptInjection(stripped);
      if (check.detected) {
        throw new DomainException(
          'VALIDATION_FAILED',
          `Catatan visual ditolak oleh guardrail keamanan (pola terdeteksi: ${check.matchedPatterns.join(', ')})`,
        );
      }
      cleanNote = neutralizeInjectionText(stripped).slice(0, 160);
    }

    return [
      `Realistic high-resolution Indonesian culinary food photograph of "${params.namaMenu}".`,
      params.kategori ? `Dish category: ${params.kategori}.` : '',
      params.bahanList.length > 0
        ? `Visible main ingredients: ${params.bahanList.join(', ')}.`
        : '',
      params.deskripsi ? `Dish description: ${params.deskripsi.slice(0, 180)}.` : '',
      `Style: ${styleGuide[params.gayaFoto]}.`,
      cleanNote ? `Additional visual note: ${cleanNote}.` : '',
      'No text, no typography, no labels, no prices, no watermarks, no logos in the image.',
    ]
      .filter(Boolean)
      .join(' ');
  }

  async generateImageBuffer(
    menuName: string,
    prompt: string,
    isDemo: boolean,
  ): Promise<{
    buffer: Buffer;
    mimetype: string;
    model: string;
    simulasi: boolean;
  }> {
    const killSwitch = await this.costGuard.isKillSwitchEnabled();
    const driver = process.env.IMAGE_GEN_DRIVER?.trim() || 'gemini';
    const googleKey = getGoogleApiKey();
    const openAiBase = process.env.IMAGE_API_BASE_URL?.trim();
    const openAiKey =
      process.env.IMAGE_API_KEY?.trim() || process.env.LLM_API_KEY?.trim();
    const hfToken =
      process.env.HF_API_TOKEN?.trim() || process.env.IMAGE_API_KEY?.trim();

    const hasHuggingFace = driver === 'huggingface' && Boolean(hfToken);
    const hasOpenAiCompat =
      driver === 'openai_compat' && Boolean(openAiBase && openAiKey);
    const hasGemini =
      driver !== 'openai_compat' &&
      driver !== 'huggingface' &&
      Boolean(googleKey);

    if (
      isDemo ||
      killSwitch ||
      (!hasGemini && !hasOpenAiCompat && !hasHuggingFace)
    ) {
      return {
        buffer: buildDeterministicPlaceholderPng(menuName),
        mimetype: 'image/png',
        model: isDemo ? 'demo-placeholder' : 'fallback-placeholder',
        simulasi: true,
      };
    }

    if (hasHuggingFace && hfToken) {
      const model = this.resolveExpectedImageModelLabel(false);
      const url = `https://router.huggingface.co/hf-inference/models/${model}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${hfToken}`,
          Accept: 'image/png',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ inputs: prompt }),
      });

      if (!resp.ok) {
        throw new DomainException(
          'VALIDATION_FAILED',
          `Generasi foto Hugging Face (${model}) gagal (HTTP ${resp.status})`,
        );
      }

      const arrayBuf = await resp.arrayBuffer();
      return {
        buffer: Buffer.from(arrayBuf),
        mimetype: resp.headers.get('content-type') || 'image/png',
        model,
        simulasi: false,
      };
    }

    if (hasOpenAiCompat && openAiBase && openAiKey) {
      const model = process.env.IMAGE_GEN_MODEL?.trim() || 'gpt-image-1';
      const url = `${openAiBase.replace(/\/+$/, '')}/images/generations`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openAiKey}`,
        },
        body: JSON.stringify({
          model,
          prompt,
          n: 1,
          size: '1024x1024',
          response_format: 'b64_json',
        }),
      });

      if (!resp.ok) {
        throw new DomainException(
          'VALIDATION_FAILED',
          `Generasi foto menu gagal (HTTP ${resp.status})`,
        );
      }

      const json = (await resp.json()) as {
        data?: Array<{ b64_json?: string; mime_type?: string }>;
      };
      const b64 = json.data?.[0]?.b64_json;
      if (!b64) {
        throw new DomainException(
          'VALIDATION_FAILED',
          'Provider gambar tidak mengembalikan payload b64_json',
        );
      }

      return {
        buffer: Buffer.from(b64, 'base64'),
        mimetype: json.data?.[0]?.mime_type || 'image/png',
        model,
        simulasi: false,
      };
    }

    const model = normalizeGoogleImageModelId(
      process.env.IMAGE_GEN_MODEL?.trim() || DEFAULT_IMAGE_GEN_MODEL,
    );
    if (!googleKey) {
      return {
        buffer: buildDeterministicPlaceholderPng(menuName),
        mimetype: 'image/png',
        model: 'fallback-placeholder',
        simulasi: true,
      };
    }

    if (model.startsWith('imagen-')) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:predict?key=${encodeURIComponent(googleKey)}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instances: [{ prompt }],
          parameters: { sampleCount: 1 },
        }),
      });

      if (!resp.ok) {
        throw new DomainException(
          'VALIDATION_FAILED',
          `Generasi foto Imagen gagal (HTTP ${resp.status})`,
        );
      }

      const json = (await resp.json()) as {
        predictions?: Array<{ bytesBase64Encoded?: string; mimeType?: string }>;
      };
      const b64 = json.predictions?.[0]?.bytesBase64Encoded;
      if (!b64) {
        throw new DomainException(
          'VALIDATION_FAILED',
          'Model Imagen tidak mengembalikan gambar',
        );
      }

      return {
        buffer: Buffer.from(b64, 'base64'),
        mimetype: json.predictions?.[0]?.mimeType || 'image/png',
        model,
        simulasi: false,
      };
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(googleKey)}`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseModalities: ['IMAGE', 'TEXT'],
        },
      }),
    });

    if (!resp.ok) {
      const hint =
        resp.status === 429
          ? ' (Free Tier Google AI Studio mematok limit: 0 untuk model gambar; aktifkan billing atau pakai IMAGE_GEN_DRIVER=huggingface / openai_compat)'
          : '';
      throw new DomainException(
        'VALIDATION_FAILED',
        `Generasi foto Gemini gagal (HTTP ${resp.status})${hint}`,
      );
    }

    const json = (await resp.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{
            inlineData?: { data?: string; mimeType?: string };
          }>;
        };
      }>;
    };

    const parts = json.candidates?.[0]?.content?.parts ?? [];
    const imagePart = parts.find((p) => Boolean(p.inlineData?.data));
    if (!imagePart?.inlineData?.data) {
      throw new DomainException(
        'VALIDATION_FAILED',
        'Model Gemini tidak mengembalikan data gambar inline',
      );
    }

    return {
      buffer: Buffer.from(imagePart.inlineData.data, 'base64'),
      mimetype: imagePart.inlineData.mimeType || 'image/png',
      model,
      simulasi: false,
    };
  }
}
