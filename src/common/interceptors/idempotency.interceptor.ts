import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { Observable, of, from } from 'rxjs';
import { switchMap } from 'rxjs/operators';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { REQUIRE_IDEMPOTENCY_KEY } from '../decorators/idempotent.decorator.js';
import { DomainException } from '../exceptions/domain.exception.js';
import { hashCanonical } from '../utils/math.util.js';

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    const required = this.reflector.getAllAndOverride<boolean>(
      REQUIRE_IDEMPOTENCY_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!required) {
      return next.handle();
    }

    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const rawKey = request.headers['idempotency-key'];
    const key = Array.isArray(rawKey) ? rawKey[0] : rawKey;

    if (!key || !key.trim()) {
      throw new DomainException(
        'VALIDATION_FAILED',
        'Header Idempotency-Key wajib disertakan',
      );
    }

    const trimmedKey = key.trim().slice(0, 128);
    const requestHash = hashCanonical({
      method: request.method,
      path: request.path,
      body: request.body ?? null,
    });

    const existing = await this.prisma.idempotencyKey.findUnique({
      where: { key: trimmedKey },
    });

    if (existing && existing.expiresAt > new Date()) {
      if (existing.requestHash !== requestHash) {
        throw new DomainException(
          'IDEMPOTENCY_CONFLICT',
          'Idempotency-Key sudah digunakan dengan payload berbeda',
        );
      }
      response.status(existing.statusCode);
      return of(existing.response);
    }

    return next.handle().pipe(
      switchMap((body) =>
        from(
          this.saveIdempotency(
            trimmedKey,
            request.method,
            request.path,
            requestHash,
            response.statusCode || 200,
            body,
          ),
        ).pipe(switchMap(() => of(body))),
      ),
    );
  }

  private async saveIdempotency(
    key: string,
    method: string,
    path: string,
    requestHash: string,
    statusCode: number,
    body: unknown,
  ): Promise<void> {
    const expiresAt = new Date(Date.now() + IDEMPOTENCY_TTL_MS);
    const jsonBody = (
      body === undefined ? null : JSON.parse(JSON.stringify(body))
    ) as Prisma.InputJsonValue;

    await this.prisma.idempotencyKey.upsert({
      where: { key },
      create: {
        key,
        method,
        path,
        requestHash,
        statusCode,
        response: jsonBody,
        expiresAt,
      },
      update: {
        method,
        path,
        requestHash,
        statusCode,
        response: jsonBody,
        expiresAt,
      },
    });
  }
}
