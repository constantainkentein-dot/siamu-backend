import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { RequireIdempotency } from '../common/decorators/idempotent.decorator.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { parseIfMatchVersion } from '../common/utils/if-match.util.js';
import { PeranPengguna } from '../generated/prisma/enums.js';
import {
  addAliasSchema,
  addHargaSupplierSchema,
  addKonversiSchema,
  createBahanSchema,
  createMenuSchema,
  createSupplierSchema,
  updateBahanSchema,
  updateMenuSchema,
  updateSupplierSchema,
  upsertResepSchema,
} from './master-data.schemas.js';
import { MasterDataService } from './master-data.service.js';

@Controller()
export class MasterDataController {
  constructor(private readonly masterDataService: MasterDataService) {}

  @Get('bahan')
  listBahan(@Query('limit') limit?: string, @Query('cursor') cursor?: string) {
    return this.masterDataService.listBahan(
      limit ? Math.min(Number(limit) || 50, 100) : 50,
      cursor,
    );
  }

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post('bahan')
  createBahan(
    @Body(new ZodValidationPipe(createBahanSchema))
    dto: z.infer<typeof createBahanSchema>,
  ) {
    return this.masterDataService.createBahan(dto);
  }

  @Roles(PeranPengguna.pemilik)
  @Patch('bahan/:id')
  updateBahan(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateBahanSchema))
    dto: z.infer<typeof updateBahanSchema>,
  ) {
    return this.masterDataService.updateBahan(
      id,
      dto,
      parseIfMatchVersion(ifMatch),
    );
  }

  @Roles(PeranPengguna.pemilik)
  @Post('bahan/:id/alias')
  addBahanAlias(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(addAliasSchema))
    dto: z.infer<typeof addAliasSchema>,
  ) {
    return this.masterDataService.addBahanAlias(id, dto);
  }

  @Roles(PeranPengguna.pemilik)
  @Post('bahan/:id/konversi')
  addBahanKonversi(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(addKonversiSchema))
    dto: z.infer<typeof addKonversiSchema>,
  ) {
    return this.masterDataService.addBahanKonversi(id, dto);
  }

  @Get('menu')
  listMenu(@Query('limit') limit?: string, @Query('cursor') cursor?: string) {
    return this.masterDataService.listMenu(
      limit ? Math.min(Number(limit) || 50, 100) : 50,
      cursor,
    );
  }

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post('menu')
  createMenu(
    @Body(new ZodValidationPipe(createMenuSchema))
    dto: z.infer<typeof createMenuSchema>,
  ) {
    return this.masterDataService.createMenu(dto);
  }

  @Roles(PeranPengguna.pemilik)
  @Patch('menu/:id')
  updateMenu(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateMenuSchema))
    dto: z.infer<typeof updateMenuSchema>,
  ) {
    return this.masterDataService.updateMenu(
      id,
      dto,
      parseIfMatchVersion(ifMatch),
    );
  }

  @Roles(PeranPengguna.pemilik)
  @Post('menu/:id/resep')
  postResep(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(upsertResepSchema))
    dto: z.infer<typeof upsertResepSchema>,
  ) {
    return this.masterDataService.upsertResep(id, dto);
  }

  @Roles(PeranPengguna.pemilik)
  @Patch('menu/:id/resep')
  patchResep(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(upsertResepSchema))
    dto: z.infer<typeof upsertResepSchema>,
  ) {
    return this.masterDataService.upsertResep(id, dto);
  }

  @Get('supplier')
  listSupplier(
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.masterDataService.listSupplier(
      limit ? Math.min(Number(limit) || 50, 100) : 50,
      cursor,
    );
  }

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post('supplier')
  createSupplier(
    @Body(new ZodValidationPipe(createSupplierSchema))
    dto: z.infer<typeof createSupplierSchema>,
  ) {
    return this.masterDataService.createSupplier(dto);
  }

  @Roles(PeranPengguna.pemilik)
  @Patch('supplier/:id')
  updateSupplier(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateSupplierSchema))
    dto: z.infer<typeof updateSupplierSchema>,
  ) {
    return this.masterDataService.updateSupplier(
      id,
      dto,
      parseIfMatchVersion(ifMatch),
    );
  }

  @Roles(PeranPengguna.pemilik)
  @Post('supplier/:id/harga')
  addHargaSupplier(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(addHargaSupplierSchema))
    dto: z.infer<typeof addHargaSupplierSchema>,
  ) {
    return this.masterDataService.addHargaSupplier(id, dto);
  }
}
