import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { merchantPatchSchema, merchantSchema, siteSchema } from '@recargadupla/contracts';
import { CurrentPrincipal, RequirePermission } from '../auth/decorators.js';
import type { Principal } from '../auth/permissions.js';
import { parseInput } from '../common/validation.js';
import { MerchantsService } from './merchants.service.js';

@Controller('admin/merchants')
export class MerchantsController {
  constructor(@Inject(MerchantsService) private readonly merchants: MerchantsService) {}

  @Get()
  @RequirePermission('merchants:read')
  list(@CurrentPrincipal() principal: Principal) {
    return this.merchants.list(principal);
  }

  @Post()
  @RequirePermission('merchants:write')
  create(@Body() body: unknown) {
    return this.merchants.create(parseInput(merchantSchema, body));
  }

  @Get(':id')
  @RequirePermission('merchants:read')
  get(@CurrentPrincipal() principal: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.merchants.get(principal, id);
  }

  @Patch(':id')
  @RequirePermission('merchants:write')
  update(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.merchants.update(id, parseInput(merchantPatchSchema, body));
  }

  @Post(':id/sites')
  @RequirePermission('merchants:write')
  createSite(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parseInput(siteSchema, body);
    return this.merchants.createSite(id, { ...input, complement: input.complement ?? null });
  }

  @Patch(':id/sites/:siteId')
  @RequirePermission('merchants:write')
  updateSite(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('siteId', new ParseUUIDPipe()) siteId: string,
    @Body() body: unknown,
  ) {
    return this.merchants.updateSite(id, siteId, parseInput(siteSchema.partial(), body));
  }
}
