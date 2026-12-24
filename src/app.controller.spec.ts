import { Test, TestingModule } from '@nestjs/testing';
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { PrismaService } from './prisma/prisma.service.js';

describe('AppController', () => {
  let appController: AppController;
  let prismaMock: { $queryRaw: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    prismaMock = {
      $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]),
    };

    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        AppService,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  describe('root', () => {
    it('should return "Hello World!"', () => {
      expect(appController.getHello()).toBe('Hello World!');
    });

    it('GET /health verifies PostgreSQL connectivity and reports runtime flags', async () => {
      const res = await appController.getHealth();
      expect(res.status).toBe('ok');
      expect(res.db).toBe('up');
      expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
    });
  });
});
