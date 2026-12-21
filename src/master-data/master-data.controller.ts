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
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { RequireIdempotency } from '../common/decorators/idempotent.decorator.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import {
  ApiIdempotencyHeader,
  ApiIfMatchHeader,
  ApiZodBody,
} from '../common/swagger/swagger.util.js';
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

@ApiTags('Master Data')
@ApiBearerAuth('JWT-auth')
@Controller()
export class MasterDataController {
  constructor(private readonly masterDataService: MasterDataService) {}

  @Get('bahan')
  @ApiOperation({ summary: 'Daftar master bahan beserta alias dan konversi satuan' })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 50 })
  @ApiQuery({ name: 'cursor', required: false, type: String })
  @ApiResponse({ status: 200, description: 'Daftar bahan' })
  listBahan(@Query('limit') limit?: string, @Query('cursor') cursor?: string) {
    return this.masterDataService.listBahan(
      limit ? Math.min(Number(limit) || 50, 100) : 50,
      cursor,
    );
  }

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post('bahan')
  @ApiOperation({ summary: 'Tambah master bahan baru (khusus pemilik)' })
  @ApiIdempotencyHeader()
  @ApiZodBody(createBahanSchema)
  @ApiResponse({ status: 201, description: 'Bahan berhasil dibuat' })
  createBahan(
    @Body(new ZodValidationPipe(createBahanSchema))
    dto: z.infer<typeof createBahanSchema>,
  ) {
    return this.masterDataService.createBahan(dto);
  }

  @Roles(PeranPengguna.pemilik)
  @Patch('bahan/:id')
  @ApiOperation({ summary: 'Ubah master bahan (khusus pemilik)' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiIfMatchHeader()
  @ApiZodBody(updateBahanSchema)
  @ApiResponse({ status: 200, description: 'Bahan berhasil diperbarui' })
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
  @ApiOperation({ summary: 'Tambah alias nama bahan untuk pencocokan impor CSV/nota' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiZodBody(addAliasSchema)
  @ApiResponse({ status: 201, description: 'Alias bahan ditambahkan' })
  addBahanAlias(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(addAliasSchema))
    dto: z.infer<typeof addAliasSchema>,
  ) {
    return this.masterDataService.addBahanAlias(id, dto);
  }

  @Roles(PeranPengguna.pemilik)
  @Post('bahan/:id/konversi')
  @ApiOperation({ summary: 'Tambah konversi satuan khusus bahan (mis. 1 ikat = 250 gram)' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiZodBody(addKonversiSchema)
  @ApiResponse({ status: 201, description: 'Konversi satuan ditambahkan' })
  addBahanKonversi(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(addKonversiSchema))
    dto: z.infer<typeof addKonversiSchema>,
  ) {
    return this.masterDataService.addBahanKonversi(id, dto);
  }

  @Get('menu')
  @ApiOperation({ summary: 'Daftar menu beserta item resepnya' })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 50 })
  @ApiQuery({ name: 'cursor', required: false, type: String })
  @ApiResponse({ status: 200, description: 'Daftar menu' })
  listMenu(@Query('limit') limit?: string, @Query('cursor') cursor?: string) {
    return this.masterDataService.listMenu(
      limit ? Math.min(Number(limit) || 50, 100) : 50,
      cursor,
    );
  }

  @Roles(PeranPengguna.pemilik)
  @RequireIdempotency()
  @Post('menu')
  @ApiOperation({ summary: 'Tambah menu baru (khusus pemilik)' })
  @ApiIdempotencyHeader()
  @ApiZodBody(createMenuSchema)
  @ApiResponse({ status: 201, description: 'Menu berhasil dibuat' })
  createMenu(
    @Body(new ZodValidationPipe(createMenuSchema))
    dto: z.infer<typeof createMenuSchema>,
  ) {
    return this.masterDataService.createMenu(dto);
  }

  @Roles(PeranPengguna.pemilik)
  @Patch('menu/:id')
  @ApiOperation({ summary: 'Ubah detail menu (khusus pemilik)' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiIfMatchHeader()
  @ApiZodBody(updateMenuSchema)
  @ApiResponse({ status: 200, description: 'Menu berhasil diperbarui' })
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
  @ApiOperation({ summary: 'Simpan / ganti komposisi resep menu (khusus pemilik)' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID menu' })
  @ApiZodBody(upsertResepSchema)
  @ApiResponse({ status: 201, description: 'Resep berhasil disimpan' })
  postResep(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(upsertResepSchema))
    dto: z.infer<typeof upsertResepSchema>,
  ) {
    return this.masterDataService.upsertResep(id, dto);
  }

  @Roles(PeranPengguna.pemilik)
  @Patch('menu/:id/resep')
  @ApiOperation({ summary: 'Perbarui komposisi resep menu (khusus pemilik)' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID menu' })
  @ApiZodBody(upsertResepSchema)
  @ApiResponse({ status: 200, description: 'Resep berhasil diperbarui' })
  patchResep(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(upsertResepSchema))
    dto: z.infer<typeof upsertResepSchema>,
  ) {
    return this.masterDataService.upsertResep(id, dto);
  }

  @Get('supplier')
  @ApiOperation({ summary: 'Daftar supplier dan katalog harga bahan' })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 50 })
  @ApiQuery({ name: 'cursor', required: false, type: String })
  @ApiResponse({ status: 200, description: 'Daftar supplier' })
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
  @ApiOperation({ summary: 'Tambah supplier baru (khusus pemilik)' })
  @ApiIdempotencyHeader()
  @ApiZodBody(createSupplierSchema)
  @ApiResponse({ status: 201, description: 'Supplier berhasil dibuat' })
  createSupplier(
    @Body(new ZodValidationPipe(createSupplierSchema))
    dto: z.infer<typeof createSupplierSchema>,
  ) {
    return this.masterDataService.createSupplier(dto);
  }

  @Roles(PeranPengguna.pemilik)
  @Patch('supplier/:id')
  @ApiOperation({ summary: 'Ubah data supplier (khusus pemilik)' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiIfMatchHeader()
  @ApiZodBody(updateSupplierSchema)
  @ApiResponse({ status: 200, description: 'Supplier berhasil diperbarui' })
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
  @ApiOperation({ summary: 'Catat/perbarui harga bahan pada supplier (khusus pemilik)' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID supplier' })
  @ApiZodBody(addHargaSupplierSchema)
  @ApiResponse({ status: 201, description: 'Harga supplier berhasil ditambahkan' })
  addHargaSupplier(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(addHargaSupplierSchema))
    dto: z.infer<typeof addHargaSupplierSchema>,
  ) {
    return this.masterDataService.addHargaSupplier(id, dto);
  }
}
