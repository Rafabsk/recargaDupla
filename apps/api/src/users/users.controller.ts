import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { createUserSchema, setRolesSchema, setUserStatusSchema } from '@recargadupla/contracts';
import { CurrentPrincipal, RequirePermission } from '../auth/decorators.js';
import type { Principal } from '../auth/permissions.js';
import { parseInput } from '../common/validation.js';
import { UsersService } from './users.service.js';

@Controller('admin/users')
@RequirePermission('users:manage')
export class UsersController {
  constructor(@Inject(UsersService) private readonly users: UsersService) {}

  @Get()
  list() {
    return this.users.list();
  }

  @Post()
  create(@Body() body: unknown) {
    return this.users.create(parseInput(createUserSchema, body));
  }

  @Get(':id')
  get(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.users.get(id);
  }

  @Put(':id/roles')
  setRoles(
    @CurrentPrincipal() actor: Principal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    return this.users.setRoles(actor.userId, id, parseInput(setRolesSchema, body).roles);
  }

  @Put(':id/status')
  setStatus(
    @CurrentPrincipal() actor: Principal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    return this.users.setStatus(actor.userId, id, parseInput(setUserStatusSchema, body).status);
  }

  @Post(':id/reset-password')
  @HttpCode(200)
  resetPassword(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.users.resetPassword(id);
  }

  @Post(':id/reset-mfa')
  @HttpCode(200)
  resetMfa(@CurrentPrincipal() actor: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.users.resetMfa(actor.userId, id);
  }
}
