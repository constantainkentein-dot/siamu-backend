import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { ApiZodBody } from '../common/swagger/swagger.util.js';
import { PeranPengguna } from '../generated/prisma/enums.js';
import { AuthService, RequestMeta } from './auth.service.js';
import { CurrentUser } from './decorators/current-user.decorator.js';
import { Public } from './decorators/public.decorator.js';
import { Roles } from './decorators/roles.decorator.js';
import {
  type CreateUserDto,
  createUserSchema,
  type LoginDto,
  loginSchema,
  type LogoutDto,
  logoutSchema,
  type RefreshDto,
  refreshSchema,
  type RegisterDto,
  registerSchema,
  type UpdateUserStatusDto,
  updateUserStatusSchema,
} from './dto/auth.schemas.js';
import type { AuthenticatedUser } from './types/auth.types.js';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post('register')
  @ApiOperation({
    summary: 'Registrasi pengguna baru (pengguna pertama otomatis menjadi pemilik)',
  })
  @ApiZodBody(registerSchema)
  @ApiResponse({ status: 201, description: 'Registrasi berhasil, mengembalikan user & JWT tokens' })
  @ApiResponse({ status: 409, description: 'Email sudah terdaftar' })
  register(
    @Body(new ZodValidationPipe(registerSchema)) dto: RegisterDto,
    @Req() req: Request,
  ) {
    return this.authService.register(dto, this.extractMeta(req));
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Login dengan email dan password' })
  @ApiZodBody(loginSchema)
  @ApiResponse({ status: 200, description: 'Login berhasil, mengembalikan user & JWT tokens' })
  @ApiResponse({ status: 401, description: 'Kredensial salah' })
  login(
    @Body(new ZodValidationPipe(loginSchema)) dto: LoginDto,
    @Req() req: Request,
  ) {
    return this.authService.login(dto, this.extractMeta(req));
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotasi accessToken & refreshToken menggunakan refreshToken' })
  @ApiZodBody(refreshSchema)
  @ApiResponse({ status: 200, description: 'Token baru berhasil diterbitkan' })
  @ApiResponse({ status: 401, description: 'Refresh token tidak valid atau kedaluwarsa' })
  refresh(
    @Body(new ZodValidationPipe(refreshSchema)) dto: RefreshDto,
    @Req() req: Request,
  ) {
    return this.authService.refresh(dto, this.extractMeta(req));
  }

  @ApiBearerAuth('JWT-auth')
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Logout dan cabut refreshToken aktif' })
  @ApiZodBody(logoutSchema)
  @ApiResponse({ status: 200, description: 'Logout berhasil' })
  logout(
    @Body(new ZodValidationPipe(logoutSchema)) dto: LogoutDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.authService.logout(dto, user.id);
  }

  @ApiBearerAuth('JWT-auth')
  @Get('me')
  @ApiOperation({ summary: 'Ambil profil pengguna yang sedang login' })
  @ApiResponse({ status: 200, description: 'Profil pengguna saat ini' })
  me(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.getMe(user.id);
  }

  @ApiBearerAuth('JWT-auth')
  @Roles(PeranPengguna.pemilik)
  @Post('users')
  @ApiOperation({ summary: 'Tambah akun pengguna baru (khusus pemilik)' })
  @ApiZodBody(createUserSchema)
  @ApiResponse({ status: 201, description: 'Akun pengguna berhasil dibuat' })
  @ApiResponse({ status: 403, description: 'Hanya pemilik yang diizinkan' })
  createUser(
    @Body(new ZodValidationPipe(createUserSchema)) dto: CreateUserDto,
  ) {
    return this.authService.createUser(dto);
  }

  @ApiBearerAuth('JWT-auth')
  @Roles(PeranPengguna.pemilik)
  @Patch('users/:id/status')
  @ApiOperation({ summary: 'Aktifkan/nonaktifkan akun pengguna (khusus pemilik)' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'ID pengguna' })
  @ApiZodBody(updateUserStatusSchema)
  @ApiResponse({ status: 200, description: 'Status pengguna diperbarui' })
  updateUserStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateUserStatusSchema))
    dto: UpdateUserStatusDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.authService.updateUserStatus(id, dto, user.id);
  }

  private extractMeta(req: Request): RequestMeta {
    return {
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
    };
  }
}
