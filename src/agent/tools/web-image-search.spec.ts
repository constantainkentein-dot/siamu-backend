import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildCulinaryQueryFallbacks,
  downloadPublicImageBuffer,
  searchFoodImages,
} from './web-image-search.js';

describe('web-image-search', () => {
  const prevDemoMode = process.env.DEMO_MODE;
  const prevFetch = globalThis.fetch;

  afterEach(() => {
    if (prevDemoMode === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = prevDemoMode;
    globalThis.fetch = prevFetch;
  });

  it('builds progressive Indonesian culinary fallback queries by stripping noise words', () => {
    const queries = buildCulinaryQueryFallbacks(
      'Resep Ayam Suwir Pedas Mercon DapurBijak',
    );
    expect(queries[0]).toBe('Ayam Suwir Pedas Mercon');
    expect(queries).toContain('Ayam Suwir Pedas');
    expect(queries).toContain('Ayam Suwir');
    expect(queries).toContain('Ayam');
  });

  it('searches Wikipedia ID & Wikimedia Commons bitmaps cleanly and skips SVGs', async () => {
    delete process.env.DEMO_MODE;
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url.includes('id.wikipedia.org')) {
        return new Response(
          JSON.stringify({
            query: {
              pages: {
                '1': {
                  index: 1,
                  title: 'Icon SVG',
                  fullurl: 'https://id.wikipedia.org/wiki/Icon',
                  thumbnail: {
                    source: 'https://upload.wikimedia.org/wikipedia/commons/a/a1/Icon.svg',
                  },
                },
                '2': {
                  index: 2,
                  title: 'Ayam geprek',
                  fullurl: 'https://id.wikipedia.org/wiki/Ayam_geprek',
                  thumbnail: {
                    source: 'https://upload.wikimedia.org/wikipedia/commons/2/24/Ayam_geprek.png',
                  },
                },
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ query: { pages: {} } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const results = await searchFoodImages('Ayam geprek sambal rawit', { limit: 3 });
    expect(results).toHaveLength(1);
    expect(results[0].judul).toBe('Ayam geprek');
    expect(results[0].provider).toBe('wikipedia_id');
    expect(results[0].imageUrl).toContain('Ayam_geprek.png');
  });

  it('validates SSRF (including post-redirect) and MIME type when downloading images', async () => {
    await expect(
      downloadPublicImageBuffer('http://127.0.0.1/secret.png'),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      url: 'http://169.254.169.254/latest/meta-data',
      headers: new Headers({ 'content-type': 'image/png' }),
      arrayBuffer: async () => new ArrayBuffer(8),
    })) as unknown as typeof fetch;

    await expect(
      downloadPublicImageBuffer('https://upload.wikimedia.org/redirect-to-metadata.png'),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      url: 'https://upload.wikimedia.org/not-an-image.html',
      headers: new Headers({ 'content-type': 'text/html' }),
      arrayBuffer: async () => new ArrayBuffer(8),
    })) as unknown as typeof fetch;

    await expect(
      downloadPublicImageBuffer('https://upload.wikimedia.org/not-an-image.html'),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});
