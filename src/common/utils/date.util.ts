const JAKARTA_OFFSET_MS = 7 * 60 * 60 * 1000;

/**
 * Returns YYYY-MM-DD in Asia/Jakarta (UTC+7).
 */
export function getJakartaDateString(date: Date = new Date()): string {
  const jakarta = new Date(date.getTime() + JAKARTA_OFFSET_MS);
  return jakarta.toISOString().slice(0, 10);
}

/**
 * Parses YYYY-MM-DD into a UTC midnight Date (matching @db.Date storage).
 */
export function parseDateOnly(dateStr: string): Date {
  return new Date(`${dateStr.slice(0, 10)}T00:00:00.000Z`);
}

export function formatDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(dateStr: string, days: number): string {
  const d = parseDateOnly(dateStr);
  d.setUTCDate(d.getUTCDate() + days);
  return formatDateOnly(d);
}

export function diffDays(fromDateStr: string, toDateStr: string): number {
  const from = parseDateOnly(fromDateStr).getTime();
  const to = parseDateOnly(toDateStr).getTime();
  return Math.round((to - from) / (24 * 60 * 60 * 1000));
}

/**
 * Resolves day-of-week (0=Sunday..6=Saturday) from an operational YYYY-MM-DD
 * string in Asia/Jakarta context (dates already represent Jakarta calendar days).
 */
export function getJakartaDayOfWeek(dateStr: string): number {
  const d = parseDateOnly(dateStr);
  return d.getUTCDay();
}

export function resolveTipeHari(
  dateStr: string,
  holidayDates?: ReadonlySet<string>,
): 'KERJA' | 'AKHIR_PEKAN' | 'LIBUR' {
  if (holidayDates?.has(dateStr.slice(0, 10))) {
    return 'LIBUR';
  }
  const dow = getJakartaDayOfWeek(dateStr);
  return dow === 0 || dow === 6 ? 'AKHIR_PEKAN' : 'KERJA';
}
