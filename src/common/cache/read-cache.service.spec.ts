import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';
import { CacheInvalidationInterceptor } from './cache-invalidation.interceptor.js';
import { ReadCacheModule } from './read-cache.module.js';
import { ReadCacheService } from './read-cache.service.js';

describe('ReadCacheService', () => {
  it('resolves cleanly through NestJS DI container (ReadCacheModule + CacheInvalidationInterceptor)', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ReadCacheModule],
      providers: [CacheInvalidationInterceptor],
    }).compile();

    const cache = moduleRef.get(ReadCacheService);
    const interceptor = moduleRef.get(CacheInvalidationInterceptor);
    expect(cache).toBeInstanceOf(ReadCacheService);
    expect(interceptor).toBeInstanceOf(CacheInvalidationInterceptor);
    await moduleRef.close();
  });

  it('coalesces 100 concurrent cold requests into a single loader execution (singleflight)', async () => {
    const cache = ReadCacheService.createWithOptions({ defaultTtlMs: 10_000 });
    const loader = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 20));
      return { totalBahanAktif: 12 };
    });

    const results = await Promise.all(
      Array.from({ length: 100 }, () =>
        cache.getOrSet(
          { namespace: 'dashboard', warungId: 'warung-1', key: '2026-12-28' },
          loader,
        ),
      ),
    );

    expect(loader).toHaveBeenCalledTimes(1);
    expect(results).toHaveLength(100);
    expect(results.every((r) => r.totalBahanAktif === 12)).toBe(true);

    // Subsequent call within TTL still hits cache
    const cached = await cache.getOrSet(
      { namespace: 'dashboard', warungId: 'warung-1', key: '2026-12-28' },
      loader,
    );
    expect(cached.totalBahanAktif).toBe(12);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('isolates cache entries per warungId and invalidates only the target warung', async () => {
    const cache = ReadCacheService.createWithOptions({ defaultTtlMs: 10_000 });
    let countA = 0;
    let countB = 0;

    const a1 = await cache.getOrSet(
      { namespace: 'menu', warungId: 'warung-A', key: '50:' },
      async () => ({ items: ++countA }),
    );
    const b1 = await cache.getOrSet(
      { namespace: 'menu', warungId: 'warung-B', key: '50:' },
      async () => ({ items: ++countB }),
    );

    expect(a1.items).toBe(1);
    expect(b1.items).toBe(1);

    cache.invalidateWarung('warung-A');

    const a2 = await cache.getOrSet(
      { namespace: 'menu', warungId: 'warung-A', key: '50:' },
      async () => ({ items: ++countA }),
    );
    const b2 = await cache.getOrSet(
      { namespace: 'menu', warungId: 'warung-B', key: '50:' },
      async () => ({ items: ++countB }),
    );

    expect(a2.items).toBe(2);
    expect(b2.items).toBe(1);
  });

  it('prevents stale in-flight read from poisoning cache after a concurrent mutation invalidation', async () => {
    const cache = ReadCacheService.createWithOptions({ defaultTtlMs: 10_000 });
    let resolveSlowRead!: (v: { price: number }) => void;

    const slowReadPromise = cache.getOrSet(
      { namespace: 'menu', warungId: 'warung-1', key: '50:' },
      () =>
        new Promise<{ price: number }>((resolve) => {
          resolveSlowRead = resolve;
        }),
    );

    // Mutation commits and invalidates while slowRead is still in flight
    cache.invalidateWarung('warung-1');

    // Old read finishes with stale value
    resolveSlowRead({ price: 15000 });
    const oldResult = await slowReadPromise;
    expect(oldResult.price).toBe(15000);

    // Next read MUST hit DB for fresh value (not the stale 15000)
    const freshLoader = vi.fn(async () => ({ price: 18000 }));
    const freshResult = await cache.getOrSet(
      { namespace: 'menu', warungId: 'warung-1', key: '50:' },
      freshLoader,
    );
    expect(freshLoader).toHaveBeenCalledTimes(1);
    expect(freshResult.price).toBe(18000);
  });

  it('refreshes cleanly after TTL expires and supports auth user invalidation', async () => {
    const cache = ReadCacheService.createWithOptions({ defaultTtlMs: 30, authTtlMs: 10_000 });
    let calls = 0;

    const first = await cache.getOrSet(
      { namespace: 'dashboard', warungId: 'warung-1', key: 'today' },
      async () => ++calls,
    );
    expect(first).toBe(1);

    await new Promise((r) => setTimeout(r, 45));

    const second = await cache.getOrSet(
      { namespace: 'dashboard', warungId: 'warung-1', key: 'today' },
      async () => ++calls,
    );
    expect(second).toBe(2);

    let authCalls = 0;
    await cache.getOrSet(
      {
        namespace: 'auth_user',
        key: 'user-1',
        ttlMs: cache.getAuthTtlMs(),
      },
      async () => ({ id: 'user-1', rev: ++authCalls }),
    );
    cache.invalidateUser('user-1');
    const afterInvalidation = await cache.getOrSet(
      {
        namespace: 'auth_user',
        key: 'user-1',
        ttlMs: cache.getAuthTtlMs(),
      },
      async () => ({ id: 'user-1', rev: ++authCalls }),
    );
    expect(afterInvalidation.rev).toBe(2);
  });
});
