import { Controller, Get, Param, Res } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { PeranPengguna } from '../generated/prisma/enums.js';
import { StorageService } from './storage.service.js';

@ApiTags('Storage')
@ApiBearerAuth('JWT-auth')
@Controller('storage')
export class StorageController {
  constructor(private readonly storageService: StorageService) {}

  @Roles(PeranPengguna.pemilik, PeranPengguna.staf)
  @Get('nota/:date/:filename')
  @ApiOperation({
    summary: 'Unduh / pratinjau file nota (JPG/PNG/PDF) yang tersimpan',
  })
  @ApiParam({ name: 'date', example: '2026-12-23' })
  @ApiParam({ name: 'filename', example: '550e8400-e29b-41d4-a716-446655440000.jpg' })
  @ApiResponse({ status: 200, description: 'Stream binary file nota' })
  @ApiResponse({ status: 404, description: 'File nota tidak ditemukan' })
  async getNotaFile(
    @Param('date') date: string,
    @Param('filename') filename: string,
    @Res() res: Response,
  ) {
    const { buffer, mimetype } = await this.storageService.readNota(
      date,
      filename,
    );
    res.setHeader('Content-Type', mimetype);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    res.send(buffer);
  }
}
