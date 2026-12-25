import { DomainException } from '../../common/exceptions/domain.exception.js';
import { validatePublicWebUrl } from './url-guard.js';

export interface WebImageCandidate {
  judul: string;
  imageUrl: string;
  thumbnailUrl: string;
  sumberUrl: string;
  provider:
    | 'wikipedia_id'
    | 'wikimedia_commons'
    | 'wikipedia_en'
    | 'pexels'
    | 'unsplash'
    | 'demo';
  lisensi?: string;
}

const USER_AGENT = 'SiamuDapurBijak/1.0 (+https://dapur-ai.siamu.id)';
const ALLOWED_IMAGE_EXT = /\.(jpg|jpeg|png|webp)(?:$|\?)/i;
const ALLOWED_IMAGE_MIME: Record<string, string> = {
  'image/jpeg': 'image/jpeg',
  'image/jpg': 'image/jpeg',
  'image/png': 'image/png',
  'image/webp': 'image/webp',
};
const MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024;

const CULINARY_NOISE_WORDS = new Set([
  'dapur',
  'bijak',
  'dapurbigak',
  'dapurbijak',
  'siamu',
  'warung',
  'hemat',
  'spesial',
  'special',
  'menu',
  'olahan',
  'resep',
  'rumahan',
  'porsi',
  'khas',
  'ala',
  'pak',
  'bu',
  'ibu',
  'bang',
  'mas',
  'mbak',
  'indonesia',
  'harian',
  'praktis',
  'cepat',
  'enak',
  'gurih',
  'lezat',
]);

/**
 * Normalizes custom warung dish names into progressive culinary search queries
 * (e.g. "Ayam Suwir Pedas Mercon DapurBijak" -> ["Ayam Suwir Pedas Mercon", "Ayam Suwir Pedas", "Ayam Suwir", "Ayam"]).
 */
export function buildCulinaryQueryFallbacks(rawName: string): string[] {
  const tokens = rawName
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2);

  const cleaned = tokens.filter((w) => !CULINARY_NOISE_WORDS.has(w.toLowerCase()));
  const baseWords = cleaned.length > 0 ? cleaned : tokens;
  const variants: string[] = [];
  const seen = new Set<string>();

  const pushVariant = (words: string[]) => {
    const q = words.join(' ').trim();
    if (q.length < 3) return;
    const key = q.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      variants.push(q);
    }
  };

  pushVariant(baseWords);
  if (baseWords.length > 3) pushVariant(baseWords.slice(0, 3));
  if (baseWords.length > 2) pushVariant(baseWords.slice(0, 2));
  if (baseWords.length > 1) pushVariant(baseWords.slice(0, 1));

  return variants;
}

function isUsableBitmapUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  if (!ALLOWED_IMAGE_EXT.test(rawUrl)) return false;
  try {
    validatePublicWebUrl(rawUrl);
    return true;
  } catch {
    return false;
  }
}

function scoreTitleMatch(title: string, query: string): number {
  const t = title.toLowerCase();
  const q = query.toLowerCase();
  if (t === q) return 0;
  if (t.startsWith(q)) return 1;
  if (t.includes(q)) return 2;
  const qWords = q.split(/\s+/).filter(Boolean);
  const hits = qWords.filter((w) => t.includes(w)).length;
  return 10 - hits;
}

async function searchWikipediaHost(
  host: 'id.wikipedia.org' | 'en.wikipedia.org',
  provider: 'wikipedia_id' | 'wikipedia_en',
  query: string,
  limit: number,
): Promise<WebImageCandidate[]> {
  const url = `https://${host}/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=6&prop=pageimages|info&piprop=thumbnail|original&pithumbsize=800&inprop=url&format=json`;
  const resp = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(7_000),
  });
  if (!resp.ok) return [];

  const data = (await resp.json()) as {
    query?: {
      pages?: Record<
        string,
        {
          index?: number;
          title?: string;
          fullurl?: string;
          thumbnail?: { source?: string };
          original?: { source?: string };
        }
      >;
    };
  };

  const pages = Object.values(data.query?.pages ?? {}).sort((a, b) => {
    const scoreDiff =
      scoreTitleMatch(a.title ?? '', query) -
      scoreTitleMatch(b.title ?? '', query);
    if (scoreDiff !== 0) return scoreDiff;
    return (a.index ?? 99) - (b.index ?? 99);
  });

  const results: WebImageCandidate[] = [];
  for (const page of pages) {
    const thumb = page.thumbnail?.source;
    const orig = page.original?.source;
    const chosenThumb = isUsableBitmapUrl(thumb)
      ? thumb!
      : isUsableBitmapUrl(orig)
        ? orig!
        : null;
    if (!chosenThumb) continue;

    const chosenImage = isUsableBitmapUrl(thumb)
      ? thumb!
      : chosenThumb;

    results.push({
      judul: page.title || query,
      imageUrl: chosenImage,
      thumbnailUrl: chosenThumb,
      sumberUrl: page.fullurl || `https://${host}`,
      provider,
      lisensi: 'Wikimedia / Creative Commons',
    });

    if (results.length >= limit) break;
  }

  return results;
}

async function searchWikimediaCommons(
  query: string,
  limit: number,
): Promise<WebImageCandidate[]> {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(`filetype:bitmap ${query}`)}&gsrlimit=8&prop=imageinfo&iiprop=url|mime&iiurlwidth=800&format=json`;
  const resp = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(7_000),
  });
  if (!resp.ok) return [];

  const data = (await resp.json()) as {
    query?: {
      pages?: Record<
        string,
        {
          index?: number;
          title?: string;
          imageinfo?: Array<{
            url?: string;
            thumburl?: string;
            descriptionurl?: string;
            mime?: string;
          }>;
        }
      >;
    };
  };

  const pages = Object.values(data.query?.pages ?? {}).sort(
    (a, b) => (a.index ?? 99) - (b.index ?? 99),
  );

  const results: WebImageCandidate[] = [];
  for (const page of pages) {
    const info = page.imageinfo?.[0];
    if (!info) continue;
    if (!info.mime || !ALLOWED_IMAGE_MIME[info.mime.toLowerCase()]) continue;
    const candidateUrl = info.thumburl || info.url;
    if (!isUsableBitmapUrl(candidateUrl)) continue;

    const cleanTitle = (page.title || query)
      .replace(/^File:/i, '')
      .replace(/\.[^.]+$/, '')
      .replace(/_/g, ' ');

    results.push({
      judul: cleanTitle,
      imageUrl: candidateUrl!,
      thumbnailUrl: candidateUrl!,
      sumberUrl: info.descriptionurl || 'https://commons.wikimedia.org',
      provider: 'wikimedia_commons',
      lisensi: 'Wikimedia Commons',
    });

    if (results.length >= limit) break;
  }

  return results;
}

async function searchOptionalPexels(
  query: string,
  limit: number,
): Promise<WebImageCandidate[]> {
  const key = process.env.PEXELS_API_KEY?.trim();
  if (!key) return [];
  const resp = await fetch(
    `https://api.pexels.com/v1/search?query=${encodeURIComponent(`${query} food`)}&per_page=${Math.min(limit, 5)}`,
    {
      headers: { Authorization: key, 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(7_000),
    },
  );
  if (!resp.ok) return [];
  const json = (await resp.json()) as {
    photos?: Array<{
      url?: string;
      alt?: string;
      photographer?: string;
      src?: { large?: string; medium?: string };
    }>;
  };
  return (json.photos ?? [])
    .filter((p) => p.src?.large || p.src?.medium)
    .map((p) => ({
      judul: p.alt || query,
      imageUrl: p.src!.large || p.src!.medium!,
      thumbnailUrl: p.src!.medium || p.src!.large!,
      sumberUrl: p.url || 'https://www.pexels.com',
      provider: 'pexels' as const,
      lisensi: p.photographer ? `Pexels (${p.photographer})` : 'Pexels',
    }));
}

async function searchOptionalUnsplash(
  query: string,
  limit: number,
): Promise<WebImageCandidate[]> {
  const key = process.env.UNSPLASH_ACCESS_KEY?.trim();
  if (!key) return [];
  const resp = await fetch(
    `https://api.unsplash.com/search/photos?query=${encodeURIComponent(`${query} food`)}&per_page=${Math.min(limit, 5)}`,
    {
      headers: {
        Authorization: `Client-ID ${key}`,
        'User-Agent': USER_AGENT,
      },
      signal: AbortSignal.timeout(7_000),
    },
  );
  if (!resp.ok) return [];
  const json = (await resp.json()) as {
    results?: Array<{
      alt_description?: string | null;
      links?: { html?: string };
      urls?: { regular?: string; small?: string };
      user?: { name?: string };
    }>;
  };
  return (json.results ?? [])
    .filter((p) => p.urls?.regular || p.urls?.small)
    .map((p) => ({
      judul: p.alt_description || query,
      imageUrl: p.urls!.regular || p.urls!.small!,
      thumbnailUrl: p.urls!.small || p.urls!.regular!,
      sumberUrl: p.links?.html || 'https://unsplash.com',
      provider: 'unsplash' as const,
      lisensi: p.user?.name ? `Unsplash (${p.user.name})` : 'Unsplash',
    }));
}

/**
 * Searches real dish / food images from public web sources without requiring paid image-gen billing.
 * Waterfall order: Wikipedia ID -> Wikimedia Commons -> Wikipedia EN -> optional Pexels/Unsplash.
 */
export async function searchFoodImages(
  query: string,
  opts?: { limit?: number; modeDemo?: boolean },
): Promise<WebImageCandidate[]> {
  const limit = Math.max(1, Math.min(8, opts?.limit ?? 4));
  const isDemo = Boolean(opts?.modeDemo || process.env.DEMO_MODE === 'true');

  if (isDemo) {
    return [
      {
        judul: `Simulasi Foto ${query}`,
        imageUrl: `https://upload.wikimedia.org/wikipedia/commons/2/24/Ayam_geprek.png`,
        thumbnailUrl: `https://upload.wikimedia.org/wikipedia/commons/2/24/Ayam_geprek.png`,
        sumberUrl: 'https://id.wikipedia.org/wiki/Ayam_geprek',
        provider: 'demo',
        lisensi: 'Simulasi Demo Mode',
      },
    ];
  }

  const queries = buildCulinaryQueryFallbacks(query);
  if (queries.length === 0) return [];

  const collected: WebImageCandidate[] = [];
  const seenUrls = new Set<string>();
  const addUnique = (items: WebImageCandidate[]) => {
    for (const item of items) {
      if (seenUrls.has(item.imageUrl)) continue;
      seenUrls.add(item.imageUrl);
      collected.push(item);
      if (collected.length >= limit) break;
    }
  };

  for (const q of queries) {
    if (collected.length >= limit) break;
    try {
      const idWiki = await searchWikipediaHost(
        'id.wikipedia.org',
        'wikipedia_id',
        q,
        limit - collected.length,
      );
      addUnique(idWiki);
    } catch {
      // Continue waterfall gracefully
    }

    if (collected.length < limit) {
      try {
        const commons = await searchWikimediaCommons(q, limit - collected.length);
        addUnique(commons);
      } catch {
        // Continue waterfall
      }
    }
  }

  if (collected.length < limit) {
    try {
      const enWiki = await searchWikipediaHost(
        'en.wikipedia.org',
        'wikipedia_en',
        queries[0],
        limit - collected.length,
      );
      addUnique(enWiki);
    } catch {
      // Ignore fallback error
    }
  }

  if (collected.length < limit) {
    try {
      addUnique(await searchOptionalPexels(queries[0], limit - collected.length));
    } catch {
      // Optional
    }
  }

  if (collected.length < limit) {
    try {
      addUnique(await searchOptionalUnsplash(queries[0], limit - collected.length));
    } catch {
      // Optional
    }
  }

  return collected.slice(0, limit);
}

/**
 * Fetches a concise factual Indonesian Wikipedia intro snippet as a real fallback
 * when Google Search Grounding is rate-limited.
 */
export async function fetchWikipediaIndonesiaSummary(
  query: string,
): Promise<{ judul: string; ringkasan: string; url: string } | null> {
  const candidates = buildCulinaryQueryFallbacks(query);
  for (const q of candidates.slice(0, 2)) {
    try {
      const url = `https://id.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrlimit=2&prop=extracts|info&exintro=1&explaintext=1&exchars=650&inprop=url&format=json`;
      const resp = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(7_000),
      });
      if (!resp.ok) continue;

      const data = (await resp.json()) as {
        query?: {
          pages?: Record<
            string,
            { index?: number; title?: string; extract?: string; fullurl?: string }
          >;
        };
      };
      const pages = Object.values(data.query?.pages ?? [])
        .filter((p) => p.extract && p.extract.trim().length > 30)
        .sort((a, b) => (a.index ?? 99) - (b.index ?? 99));

      if (pages[0]) {
        return {
          judul: pages[0].title || q,
          ringkasan: pages[0].extract!.trim(),
          url: pages[0].fullurl || 'https://id.wikipedia.org',
        };
      }
    } catch {
      // Try next fallback query
    }
  }
  return null;
}

/**
 * Downloads an image from a verified public URL with SSRF protection (including post-redirect check),
 * MIME allowlist verification, and a 5 MB size cap before saving to local PVC storage.
 */
export async function downloadPublicImageBuffer(rawUrl: string): Promise<{
  buffer: Buffer;
  mimetype: string;
  finalUrl: string;
}> {
  const validated = validatePublicWebUrl(rawUrl);

  const resp = await fetch(validated.toString(), {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'image/jpeg,image/png,image/webp,image/*;q=0.8',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(10_000),
  });

  if (!resp.ok) {
    throw new DomainException(
      'VALIDATION_FAILED',
      `Gagal mengunduh gambar dari internet (HTTP ${resp.status})`,
    );
  }

  const finalUrl = resp.url || validated.toString();
  validatePublicWebUrl(finalUrl);

  const rawContentType = (resp.headers.get('content-type') || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const mimetype = ALLOWED_IMAGE_MIME[rawContentType];
  if (!mimetype) {
    throw new DomainException(
      'VALIDATION_FAILED',
      `Tipe file bukan gambar yang diizinkan (${rawContentType || 'unknown'})`,
    );
  }

  const contentLength = Number(resp.headers.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_DOWNLOAD_BYTES) {
    throw new DomainException(
      'VALIDATION_FAILED',
      'Ukuran gambar melebihi batas maksimum 5 MB',
    );
  }

  const buf = Buffer.from(await resp.arrayBuffer());
  if (buf.length === 0 || buf.length > MAX_DOWNLOAD_BYTES) {
    throw new DomainException(
      'VALIDATION_FAILED',
      buf.length === 0
        ? 'File gambar kosong'
        : 'Ukuran gambar melebihi batas maksimum 5 MB',
    );
  }

  return { buffer: buf, mimetype, finalUrl };
}
