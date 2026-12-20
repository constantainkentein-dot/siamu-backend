import { DomainException } from '../exceptions/domain.exception.js';

export function parseIfMatchVersion(ifMatchHeader?: string): number {
  if (!ifMatchHeader) {
    throw new DomainException(
      'VERSION_CONFLICT',
      'Header If-Match wajib disertakan untuk pembaruan',
    );
  }
  const cleaned = ifMatchHeader.replace(/^W\//, '').replaceAll('"', '').trim();
  const version = Number.parseInt(cleaned, 10);
  if (!Number.isInteger(version) || version < 1) {
    throw new DomainException(
      'VERSION_CONFLICT',
      'Format header If-Match tidak valid',
    );
  }
  return version;
}
