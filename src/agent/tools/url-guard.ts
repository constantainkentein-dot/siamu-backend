import { DomainException } from '../../common/exceptions/domain.exception.js';

const PRIVATE_HOSTNAME_PATTERNS = [
  /^localhost$/i,
  /\.local$/i,
  /\.localhost$/i,
  /\.internal$/i,
  /\.cluster\.local$/i,
  /\.svc$/i,
];

function isPrivateOrReservedIpv4(hostname: string): boolean {
  const parts = hostname.split('.');
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p))) {
    return false;
  }
  const nums = parts.map(Number);
  if (nums.some((n) => n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = nums;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // Cloud/k8s metadata & link-local
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT / Tailscale
  return false;
}

function isPrivateOrReservedIpv6(hostname: string): boolean {
  const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!normalized.includes(':')) return false;
  if (normalized === '::1' || normalized === '::') return true;
  if (
    normalized.startsWith('fc') ||
    normalized.startsWith('fd') ||
    normalized.startsWith('fe80') ||
    normalized.startsWith('::ffff:')
  ) {
    return true;
  }
  return false;
}

/**
 * Strict SSRF guard for agent browsing/fetching URLs and image downloads.
 * Allows only public http/https URLs and blocks loopback, LAN, CGNAT, metadata, and k3s internal hostnames.
 */
export function validatePublicWebUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new DomainException('VALIDATION_FAILED', 'Format URL web tidak valid');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new DomainException(
      'VALIDATION_FAILED',
      'Hanya URL http:// atau https:// yang diizinkan untuk browsing',
    );
  }

  const hostname = parsed.hostname.trim().toLowerCase();
  if (!hostname) {
    throw new DomainException('VALIDATION_FAILED', 'Hostname URL tidak boleh kosong');
  }

  if (PRIVATE_HOSTNAME_PATTERNS.some((re) => re.test(hostname))) {
    throw new DomainException(
      'VALIDATION_FAILED',
      `Akses ke host lokal/internal (${hostname}) diblokir oleh kebijakan keamanan`,
    );
  }

  if (isPrivateOrReservedIpv4(hostname) || isPrivateOrReservedIpv6(hostname)) {
    throw new DomainException(
      'VALIDATION_FAILED',
      `Akses ke alamat IP privat/reserved (${hostname}) diblokir oleh kebijakan keamanan`,
    );
  }

  if (!hostname.includes('.')) {
    throw new DomainException(
      'VALIDATION_FAILED',
      `Host tanpa domain publik (${hostname}) diblokir oleh kebijakan keamanan`,
    );
  }

  return parsed;
}
