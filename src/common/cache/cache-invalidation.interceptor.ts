import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { Observable, tap } from 'rxjs';
import type { AuthenticatedUser } from '../../auth/types/auth.types.js';
import { ReadCacheService } from './read-cache.service.js';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

@Injectable()
export class CacheInvalidationInterceptor implements NestInterceptor {
  constructor(private readonly readCache: ReadCacheService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const req = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();

    if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
      return next.handle();
    }

    const url = req.originalUrl || req.url || '';
    const warungId = req.user?.warungId ?? null;
    const userId = req.user?.id ?? null;
    const paramId = typeof req.params?.id === 'string' ? req.params.id : null;

    return next.handle().pipe(
      tap(() => {
        // Always invalidate tenant read caches immediately on successful mutation
        this.readCache.invalidateWarung(warungId);

        if (url.includes('/pengaturan')) {
          this.readCache.invalidateNamespace('pengaturan');
        }

        if (url.includes('/auth/logout')) {
          this.readCache.invalidateUser(userId);
        } else if (url.includes('/auth/users')) {
          this.readCache.invalidateUser(paramId ?? undefined);
        }
      }),
    );
  }
}
