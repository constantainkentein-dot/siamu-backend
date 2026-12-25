import { afterEach, describe, expect, it } from 'vitest';
import {
  createWebResearchTools,
  executeWebResearch,
  fetchPublicWebPage,
  validatePublicWebUrl,
} from './web-research.tools.js';

describe('web-research.tools', () => {
  const prevDemoMode = process.env.DEMO_MODE;
  const prevGoogleKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  const prevGeminiKey = process.env.GEMINI_API_KEY;

  afterEach(() => {
    if (prevDemoMode === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = prevDemoMode;

    if (prevGoogleKey === undefined) delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    else process.env.GOOGLE_GENERATIVE_AI_API_KEY = prevGoogleKey;

    if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGeminiKey;
  });

  it('blocks private, loopback, metadata, CGNAT, k3s internal, and non-HTTP URLs (SSRF guard)', () => {
    const blockedUrls = [
      'http://127.0.0.1:3000/api/v1/health',
      'http://localhost:5432',
      'http://10.43.74.39:5432',
      'http://192.168.1.10/admin',
      'http://172.16.0.5/metrics',
      'http://169.254.169.254/latest/meta-data/',
      'http://100.64.0.1:8080',
      'http://postgres.kenstein.svc.cluster.local:5432',
      'http://siamu-api.internal/secret',
      'http://postgres/db',
      'file:///etc/passwd',
      'ftp://example.com/file.txt',
    ];

    for (const url of blockedUrls) {
      expect(() => validatePublicWebUrl(url)).toThrow();
    }

    const valid = validatePublicWebUrl('https://panelhargapangan.badanpangan.go.id/');
    expect(valid.hostname).toBe('panelhargapangan.badanpangan.go.id');
  });

  it('returns simulated sanitized <untrusted_data> research output in DEMO_MODE', async () => {
    process.env.DEMO_MODE = 'true';
    const result = await executeWebResearch({
      query: 'harga cabai rawit merah hari ini',
      fokus: 'harga_pasar',
    });

    expect(result.simulasi).toBe(true);
    expect(result.model).toBe('demo-replay');
    expect(result.dataTersanitasi).toContain('<untrusted_data origin="web_search"');
    expect(result.sumber.length).toBeGreaterThan(0);
    expect(result.gambar.length).toBeGreaterThan(0);

    const fetched = await fetchPublicWebPage({
      url: 'https://panelhargapangan.badanpangan.go.id/',
      modeDemo: true,
    });
    expect(fetched.simulasi).toBe(true);
    expect(fetched.dataTersanitasi).toContain('<untrusted_data origin="web_page"');
  });

  it('exposes riset_web, baca_halaman_web, and cari_gambar_makanan tools compatible with TOOL_REGISTRY', () => {
    const tools = createWebResearchTools();
    expect(Object.keys(tools)).toEqual([
      'riset_web',
      'baca_halaman_web',
      'cari_gambar_makanan',
    ]);
  });
});
