import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { PeranPengguna } from '../../generated/prisma/enums.js';
import { RolesGuard } from './roles.guard.js';

function createMockContext(user?: { peran: PeranPengguna }): ExecutionContext {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  it('allows access when no roles metadata is defined', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(undefined),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(guard.canActivate(createMockContext())).toBe(true);
  });

  it('allows access when user has required role (pemilik)', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue([PeranPengguna.pemilik]),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(
      guard.canActivate(createMockContext({ peran: PeranPengguna.pemilik })),
    ).toBe(true);
  });

  it('throws ForbiddenException when staf accesses pemilik-only route', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue([PeranPengguna.pemilik]),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(() =>
      guard.canActivate(createMockContext({ peran: PeranPengguna.staf })),
    ).toThrow(ForbiddenException);
  });

  it('throws ForbiddenException when user is missing on role-protected route', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue([PeranPengguna.pemilik]),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(() => guard.canActivate(createMockContext(undefined))).toThrow(
      ForbiddenException,
    );
  });
});
