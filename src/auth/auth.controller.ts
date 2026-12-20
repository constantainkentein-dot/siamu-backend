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
import type { Request } from 'express';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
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

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post('register')
  register(
    @Body(new ZodValidationPipe(registerSchema)) dto: RegisterDto,
    @Req() req: Request,
  ) {
    return this.authService.register(dto, this.extractMeta(req));
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(
    @Body(new ZodValidationPipe(loginSchema)) dto: LoginDto,
    @Req() req: Request,
  ) {
    return this.authService.login(dto, this.extractMeta(req));
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  refresh(
    @Body(new ZodValidationPipe(refreshSchema)) dto: RefreshDto,
    @Req() req: Request,
  ) {
    return this.authService.refresh(dto, this.extractMeta(req));
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  logout(
    @Body(new ZodValidationPipe(logoutSchema)) dto: LogoutDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.authService.logout(dto, user.id);
  }

  @Get('me')
  me(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.getMe(user.id);
  }

  @Roles(PeranPengguna.pemilik)
  @Post('users')
  createUser(
    @Body(new ZodValidationPipe(createUserSchema)) dto: CreateUserDto,
  ) {
    return this.authService.createUser(dto);
  }

  @Roles(PeranPengguna.pemilik)
  @Patch('users/:id/status')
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
