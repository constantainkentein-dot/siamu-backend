import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import { swaggerAuthMiddleware } from './swagger-auth.middleware.js';

function createMockReq(overrides: Partial<Request> = {}): Request {
  return {
    method: 'GET',
    originalUrl: '/docs',
    url: '/docs',
    path: '/docs',
    headers: {},
    accepts: () => 'json',
    ...overrides,
  } as unknown as Request;
}

function createMockRes() {
  const res = {
    statusCode: 200,
    redirectTarget: undefined as string | undefined,
    body: undefined as unknown,
    status: vi.fn(function (this: any, code: number) {
      this.statusCode = code;
      return this;
    }),
    type: vi.fn(function (this: any) {
      return this;
    }),
    send: vi.fn(function (this: any, payload: unknown) {
      this.body = payload;
      return this;
    }),
    json: vi.fn(function (this: any, payload: unknown) {
      this.body = payload;
      return this;
    }),
    redirect: vi.fn(function (this: any, code: number, url: string) {
      this.statusCode = code;
      this.redirectTarget = url;
      return this;
    }),
    setHeader: vi.fn(),
  };
  return res;
}

describe('swaggerAuthMiddleware', () => {
  const prevDocsPublic = process.env.DOCS_PUBLIC;

  afterEach(() => {
    if (prevDocsPublic === undefined) {
      delete process.env.DOCS_PUBLIC;
    } else {
      process.env.DOCS_PUBLIC = prevDocsPublic;
    }
  });

  it('allows unauthenticated access to /docs when DOCS_PUBLIC=true', () => {
    process.env.DOCS_PUBLIC = 'true';
    const req = createMockReq({ originalUrl: '/docs', path: '/docs' });
    const res = createMockRes();
    const next = vi.fn() as unknown as NextFunction;

    swaggerAuthMiddleware(req, res as unknown as Response, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
  });

  it('redirects /docs/login to /docs/ when DOCS_PUBLIC=true', () => {
    process.env.DOCS_PUBLIC = 'true';
    const req = createMockReq({
      originalUrl: '/docs/login',
      path: '/login',
    });
    const res = createMockRes();
    const next = vi.fn() as unknown as NextFunction;

    swaggerAuthMiddleware(req, res as unknown as Response, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith(302, '/docs/');
  });

  it('requires authentication when DOCS_PUBLIC is not true', () => {
    delete process.env.DOCS_PUBLIC;
    const req = createMockReq({ originalUrl: '/docs', path: '/docs' });
    const res = createMockRes();
    const next = vi.fn() as unknown as NextFunction;

    swaggerAuthMiddleware(req, res as unknown as Response, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
  });
});
