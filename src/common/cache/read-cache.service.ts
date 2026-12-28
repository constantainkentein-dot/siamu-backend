import { Injectable } from '@nestjs/common';

export interface ReadCacheOptions {
  namespace: string;
  warungId?: string | null;
  key: string;
  ttlMs?: number;
}

interface CacheEntry {
  value: unknown;
  expiresAt: number;
  namespace: string;
  scope: string;
}

const DEFAULT_MAX_ENTRIES = 1000;
const GLOBAL_SCOPE = '__all__';

const WARUNG_DATA_NAMESPACES = new Set([
  'dashboard',
  'menu',
  'bahan',
  'supplier',
  'stok_summary',
  'stok_batches',
  'approval',
]);

@Injectable()
export class ReadCacheService {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly scopeGeneration = new Map<string, number>();
  private maxEntries: number;
  private defaultTtlMs: number;
  private authTtlMs: number;

  constructor() {
    const isTestEnv = Boolean(process.env.VITEST);
    const envReadTtl = process.env.READ_CACHE_TTL_MS;
    const envAuthTtl = process.env.AUTH_CACHE_TTL_MS;

    this.defaultTtlMs =
      envReadTtl !== undefined
        ? Math.max(0, Number(envReadTtl) || 0)
        : isTestEnv
          ? 0
          : 10_000;

    this.authTtlMs =
      envAuthTtl !== undefined
        ? Math.max(0, Number(envAuthTtl) || 0)
        : isTestEnv
          ? 0
          : 15_000;

    this.maxEntries = DEFAULT_MAX_ENTRIES;
  }

  static createWithOptions(opts: {
    defaultTtlMs?: number;
    authTtlMs?: number;
    maxEntries?: number;
  }): ReadCacheService {
    const instance = new ReadCacheService();
    if (opts.defaultTtlMs !== undefined) {
      instance.defaultTtlMs = opts.defaultTtlMs;
    }
    if (opts.authTtlMs !== undefined) {
      instance.authTtlMs = opts.authTtlMs;
    }
    if (opts.maxEntries !== undefined) {
      instance.maxEntries = opts.maxEntries;
    }
    return instance;
  }

  getDefaultTtlMs(): number {
    return this.defaultTtlMs;
  }

  getAuthTtlMs(): number {
    return this.authTtlMs;
  }

  async getOrSet<T>(
    opts: ReadCacheOptions,
    loader: () => Promise<T>,
  ): Promise<T> {
    const ttlMs = opts.ttlMs ?? this.defaultTtlMs;
    if (ttlMs <= 0) {
      return loader();
    }

    const scope = opts.warungId ?? GLOBAL_SCOPE;
    const fullKey = `${opts.namespace}::${scope}::${opts.key}`;
    const now = Date.now();

    const cached = this.entries.get(fullKey);
    if (cached && cached.expiresAt > now) {
      return cached.value as T;
    }
    if (cached) {
      this.entries.delete(fullKey);
    }

    // Singleflight: coalesce concurrent cold misses into one DB execution
    const pending = this.inflight.get(fullKey);
    if (pending) {
      return pending as Promise<T>;
    }

    const startGen = this.getGeneration(opts.namespace, scope);
    const loadPromise = loader()
      .then((value) => {
        // Guard against stale write-during-read race condition
        if (this.getGeneration(opts.namespace, scope) === startGen) {
          this.setEntry(fullKey, {
            value,
            expiresAt: Date.now() + ttlMs,
            namespace: opts.namespace,
            scope,
          });
        }
        return value;
      })
      .finally(() => {
        if (this.inflight.get(fullKey) === loadPromise) {
          this.inflight.delete(fullKey);
        }
      });

    this.inflight.set(fullKey, loadPromise);
    return loadPromise;
  }

  invalidateWarung(warungId?: string | null): void {
    const targetScopes = warungId
      ? new Set([warungId, GLOBAL_SCOPE])
      : null;

    for (const ns of WARUNG_DATA_NAMESPACES) {
      if (targetScopes) {
        for (const sc of targetScopes) {
          this.bumpGeneration(ns, sc);
        }
      } else {
        this.bumpAllGenerationsForNamespace(ns);
      }
    }

    for (const [k, entry] of this.entries) {
      if (!WARUNG_DATA_NAMESPACES.has(entry.namespace)) continue;
      if (!targetScopes || targetScopes.has(entry.scope)) {
        this.entries.delete(k);
      }
    }

    for (const k of this.inflight.keys()) {
      const [ns, sc] = k.split('::');
      if (!WARUNG_DATA_NAMESPACES.has(ns)) continue;
      if (!targetScopes || targetScopes.has(sc)) {
        this.inflight.delete(k);
      }
    }
  }

  invalidateNamespace(namespace: string): void {
    this.bumpAllGenerationsForNamespace(namespace);
    for (const [k, entry] of this.entries) {
      if (entry.namespace === namespace) {
        this.entries.delete(k);
      }
    }
    for (const k of this.inflight.keys()) {
      if (k.startsWith(`${namespace}::`)) {
        this.inflight.delete(k);
      }
    }
  }

  invalidateUser(userId?: string | null): void {
    if (!userId) {
      this.invalidateNamespace('auth_user');
      return;
    }
    const fullKey = `auth_user::${GLOBAL_SCOPE}::${userId}`;
    this.bumpGeneration('auth_user', GLOBAL_SCOPE);
    this.entries.delete(fullKey);
    this.inflight.delete(fullKey);
  }

  clear(): void {
    this.entries.clear();
    this.inflight.clear();
    this.scopeGeneration.clear();
  }

  getStats() {
    return {
      size: this.entries.size,
      inflight: this.inflight.size,
      defaultTtlMs: this.defaultTtlMs,
      authTtlMs: this.authTtlMs,
    };
  }

  private setEntry(fullKey: string, entry: CacheEntry) {
    if (this.entries.size >= this.maxEntries && !this.entries.has(fullKey)) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(fullKey, entry);
  }

  private genKey(namespace: string, scope: string): string {
    return `${namespace}::${scope}`;
  }

  private getGeneration(namespace: string, scope: string): number {
    return (
      (this.scopeGeneration.get(this.genKey(namespace, scope)) ?? 0) +
      (this.scopeGeneration.get(`${namespace}::*`) ?? 0)
    );
  }

  private bumpGeneration(namespace: string, scope: string): void {
    const gk = this.genKey(namespace, scope);
    this.scopeGeneration.set(gk, (this.scopeGeneration.get(gk) ?? 0) + 1);
  }

  private bumpAllGenerationsForNamespace(namespace: string): void {
    const gk = `${namespace}::*`;
    this.scopeGeneration.set(gk, (this.scopeGeneration.get(gk) ?? 0) + 1);
  }
}
