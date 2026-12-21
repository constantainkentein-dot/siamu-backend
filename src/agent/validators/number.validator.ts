import { Injectable } from '@nestjs/common';
import { roundHalfUp, roundHalfUpDecimals } from '../../common/utils/math.util.js';
import { AgentRuntimeState } from '../agent.context.js';

export interface ExtractedNumberToken {
  raw: string;
  value: number;
  kind: 'currency' | 'percent' | 'number';
}

export interface NumberValidationResult {
  valid: boolean;
  checkedCount: number;
  untracedNumbers: ExtractedNumberToken[];
}

@Injectable()
export class NumberValidator {
  /**
   * Recursively collects all deterministic numeric values emitted by tool outputs (FR-AGN-06).
   */
  collectNumbersFromValue(value: unknown, target: Set<number>): void {
    if (typeof value === 'number' && Number.isFinite(value)) {
      target.add(value);
      target.add(roundHalfUp(value));
      target.add(roundHalfUpDecimals(value, 1));
      target.add(roundHalfUpDecimals(value, 2));
      return;
    }
    if (typeof value === 'string') {
      // Ignore UUIDs or pure ISO dates, but extract formatted currency/percent if present
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        this.collectNumbersFromValue(item, target);
      }
      return;
    }
    if (value && typeof value === 'object') {
      for (const v of Object.values(value as Record<string, unknown>)) {
        this.collectNumbersFromValue(v, target);
      }
    }
  }

  /**
   * Parses Indonesian Rupiah, percentage, and numeric figures from generated summary text,
   * ignoring ISO dates (YYYY-MM-DD) and list ordinals (e.g. "1. ").
   */
  extractBusinessNumbersFromText(text: string): ExtractedNumberToken[] {
    const tokens: ExtractedNumberToken[] = [];

    // Strip UUIDs, ISO dates (YYYY-MM-DD), and list ordinals at line starts so they don't trigger false positives
    const cleaned = text
      .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, ' ')
      .replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ')
      .replace(/(^|\n)\s*\d+\.\s+/g, '$1 ');

    // 1. Currency tokens: "Rp 10.900", "Rp18.000", "Rp 114.000,50"
    const currencyRegex = /Rp\.?\s*(\d+(?:[.,]\d+)*)/gi;
    let match: RegExpExecArray | null;
    const matchedSpans: Array<[number, number]> = [];

    while ((match = currencyRegex.exec(cleaned)) !== null) {
      const val = this.parseIndonesianNumber(match[1]);
      if (val !== null) {
        tokens.push({ raw: match[0], value: val, kind: 'currency' });
        matchedSpans.push([match.index, match.index + match[0].length]);
      }
    }

    // 2. Percentage tokens: "39,4%", "35%"
    const percentRegex = /(\d+(?:[.,]\d+)?)\s*%/g;
    while ((match = percentRegex.exec(cleaned)) !== null) {
      const val = this.parseIndonesianNumber(match[1]);
      if (val !== null) {
        tokens.push({ raw: match[0], value: val, kind: 'percent' });
        matchedSpans.push([match.index, match.index + match[0].length]);
      }
    }

    // 3. Standalone numeric quantities (>= 10 or with decimals, excluding already-matched spans)
    const numberRegex = /\b\d+(?:[.,]\d+)?\b/g;
    while ((match = numberRegex.exec(cleaned)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      const insideMatched = matchedSpans.some(
        ([s, e]) => start >= s && end <= e,
      );
      if (insideMatched) continue;

      const val = this.parseIndonesianNumber(match[0]);
      if (val !== null) {
        tokens.push({ raw: match[0], value: val, kind: 'number' });
      }
    }

    return tokens;
  }

  /**
   * Verifies every business number in the LLM's final summary is traceable to a
   * deterministic tool output from the same run (or explicit user prompt constraints) (FR-AGN-06).
   */
  validateSummaryNumbers(
    text: string,
    runtime: AgentRuntimeState,
  ): NumberValidationResult {
    const tokens = this.extractBusinessNumbersFromText(text);
    const allowed = new Set<number>([
      ...runtime.trackedNumbers,
      ...runtime.allowedPromptNumbers,
    ]);

    const untracedNumbers: ExtractedNumberToken[] = [];

    for (const token of tokens) {
      if (this.isNumberTraceable(token, allowed)) {
        continue;
      }
      // Small structural/conversational single-digit counts (e.g. "2 hari", "3 langkah")
      // when kind === 'number' and <= 10 are only checked strictly if currency/percent
      if (token.kind === 'number' && token.value >= 0 && token.value <= 5) {
        continue;
      }
      untracedNumbers.push(token);
    }

    return {
      valid: untracedNumbers.length === 0,
      checkedCount: tokens.length,
      untracedNumbers,
    };
  }

  private isNumberTraceable(
    token: ExtractedNumberToken,
    allowed: Set<number>,
  ): boolean {
    if (allowed.has(token.value)) return true;

    for (const candidate of allowed) {
      if (token.kind === 'currency') {
        if (Math.abs(candidate - token.value) < 1) return true;
      } else if (token.kind === 'percent') {
        if (Math.abs(candidate - token.value) <= 0.15) return true;
      } else {
        if (Math.abs(candidate - token.value) <= 0.01) return true;
      }
    }
    return false;
  }

  private parseIndonesianNumber(raw: string): number | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    // Thousands separator with dots (e.g., 10.900 or 1.250.000)
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(trimmed)) {
      const normalized = trimmed.replaceAll('.', '').replace(',', '.');
      const num = Number(normalized);
      return Number.isFinite(num) ? num : null;
    }

    // Comma decimal (e.g., 39,4 or 1,5)
    if (/^\d+,\d+$/.test(trimmed)) {
      const num = Number(trimmed.replace(',', '.'));
      return Number.isFinite(num) ? num : null;
    }

    const plain = Number(trimmed.replaceAll(',', ''));
    return Number.isFinite(plain) ? plain : null;
  }
}
