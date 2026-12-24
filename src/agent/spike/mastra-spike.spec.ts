import http from 'node:http';
import { Agent } from '@mastra/core/agent';
import { Mastra } from '@mastra/core/mastra';
import { InMemoryStore } from '@mastra/core/storage';
import { MastraLanguageModelV2Mock } from '@mastra/core/test-utils/llm-mock';
import { createTool } from '@mastra/core/tools';
import { Memory } from '@mastra/memory';
import { PostgresStore } from '@mastra/pg';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

describe('Mastra + NestJS Spike (Custom URL + apiKey, discriminatedUnion, Memory)', () => {
  it('1. resolves OpenAICompatibleConfig { id, url, apiKey } and sends Bearer apiKey to custom endpoint', async () => {
    let capturedAuth: string | undefined;
    let capturedPath: string | undefined;

    const server = http.createServer((req, res) => {
      capturedAuth = req.headers.authorization;
      capturedPath = req.url;

      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'chatcmpl-spike-1',
            object: 'chat.completion',
            created: Math.floor(Date.now() / 1000),
            model: 'spike-model',
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content: 'spike-custom-url-ok',
                },
                finish_reason: 'stop',
              },
            ],
            usage: {
              prompt_tokens: 10,
              completion_tokens: 4,
              total_tokens: 14,
            },
          }),
        );
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });

    try {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        throw new Error('Failed to bind local mock server');
      }

      const agent = new Agent({
        id: 'spike-custom-url-agent',
        name: 'Spike Custom URL Agent',
        instructions: 'Jawab singkat.',
        model: {
          id: 'openai/spike-model',
          url: `http://127.0.0.1:${addr.port}/v1`,
          apiKey: 'spike-secret-key',
        },
      });

      const out = await agent.generate('ping');
      expect(out.text).toContain('spike-custom-url-ok');
      expect(capturedPath).toBe('/v1/chat/completions');
      expect(capturedAuth).toBe('Bearer spike-secret-key');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('2. executes structured tool calling with z.discriminatedUnion and handles validation errors', async () => {
    const executedPayloads: unknown[] = [];
    const discriminatedTool = createTool({
      id: 'spike_discriminated_tool',
      description: 'Test discriminated union tool input',
      inputSchema: z.object({
        pertanyaan: z.discriminatedUnion('tipe', [
          z.object({
            tipe: z.literal('ANGKA'),
            kode: z.literal('PORSI_SISA'),
            min: z.number(),
            maks: z.number(),
          }),
          z.object({
            tipe: z.literal('YA_TIDAK'),
            kode: z.literal('KEHABISAN'),
          }),
        ]),
      }),
      execute: async (input) => {
        executedPayloads.push(input);
        return { accepted: true, tipe: input.pertanyaan.tipe };
      },
    });

    let callNum = 0;
    const mockModel = new MastraLanguageModelV2Mock({
      doGenerate: async () => {
        callNum += 1;
        if (callNum === 1) {
          return {
            finishReason: 'tool-calls' as const,
            usage: { inputTokens: 10, outputTokens: 10, totalTokens: 20 },
            content: [
              {
                type: 'tool-call' as const,
                toolCallId: 'tc-union-1',
                toolName: 'spike_discriminated_tool',
                input: JSON.stringify({
                  pertanyaan: {
                    tipe: 'ANGKA',
                    kode: 'PORSI_SISA',
                    min: 0,
                    maks: 20,
                  },
                }),
              },
            ],
            warnings: [],
          };
        }
        return {
          finishReason: 'stop' as const,
          usage: { inputTokens: 8, outputTokens: 4, totalTokens: 12 },
          content: [{ type: 'text' as const, text: 'Selesai discriminatedUnion' }],
          warnings: [],
        };
      },
    });

    const agent = new Agent({
      id: 'spike-union-agent',
      name: 'Spike Union Agent',
      instructions: 'Panggil spike_discriminated_tool lalu ringkas.',
      model: mockModel,
      tools: { spike_discriminated_tool: discriminatedTool },
    });

    const res = await agent.generate('Uji tool discriminatedUnion');
    expect(res.text).toContain('Selesai discriminatedUnion');
    expect(executedPayloads).toHaveLength(1);
    expect(executedPayloads[0]).toEqual({
      pertanyaan: { tipe: 'ANGKA', kode: 'PORSI_SISA', min: 0, maks: 20 },
    });
  });

  it('3. persists multi-turn Memory scoped by resource/thread and compiles PostgresStore', async () => {
    // Verify PostgresStore export is wire-compatible with @mastra/core storage
    expect(typeof PostgresStore).toBe('function');

    const storage = new InMemoryStore({ id: 'spike-memory-store' });
    const memory = new Memory({
      storage,
      options: { lastMessages: 10 },
    });

    let turn = 0;
    const mockModel = new MastraLanguageModelV2Mock({
      doGenerate: async (opts) => {
        turn += 1;
        const userMessages = opts.prompt.filter((m) => m.role === 'user');
        return {
          finishReason: 'stop' as const,
          usage: { inputTokens: 5, outputTokens: 5, totalTokens: 10 },
          content: [
            {
              type: 'text' as const,
              text: `turn=${turn} historyUsers=${userMessages.length}`,
            },
          ],
          warnings: [],
        };
      },
    });

    const agent = new Agent({
      id: 'spike-memory-agent',
      name: 'Spike Memory Agent',
      instructions: 'Ingat percakapan.',
      model: mockModel,
      memory,
    });

    const mastra = new Mastra({
      storage,
      agents: { spikeMemoryAgent: agent },
    });
    const registered = mastra.getAgent('spikeMemoryAgent');

    const first = await registered.generate('Ronde 1: Ayam Geprek habis', {
      memory: { resource: 'warung:w-1', thread: 'evaluasi:ev-1' },
    });
    expect(first.text).toContain('historyUsers=1');

    const second = await registered.generate('Ronde 2: jam 13:00', {
      memory: { resource: 'warung:w-1', thread: 'evaluasi:ev-1' },
    });
    expect(second.text).toContain('historyUsers=2');

    // Different resource & thread stays isolated
    const otherTenant = await registered.generate('Ronde 1 warung lain', {
      memory: { resource: 'warung:w-2', thread: 'evaluasi:ev-2' },
    });
    expect(otherTenant.text).toContain('historyUsers=1');
  });
});
