import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/permissions.js';
import { assertCan, merchantFilter } from '../auth/scope.js';
import { DATABASE, type Database } from '../db/database.js';
import { merchants, sites, type Merchant, type MerchantStatus, type Site } from '../db/schema.js';

export interface MerchantInput {
  legalName: string;
  tradeName: string;
  cnpj: string;
}

export type SiteInput = Omit<
  typeof sites.$inferInsert,
  'id' | 'merchantId' | 'createdAt' | 'updatedAt'
>;

@Injectable()
export class MerchantsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(principal: Principal): Promise<Merchant[]> {
    return this.db
      .select()
      .from(merchants)
      .where(merchantFilter(principal, 'merchants:read', merchants.id))
      .orderBy(asc(merchants.tradeName));
  }

  async get(principal: Principal, id: string): Promise<Merchant & { sites: Site[] }> {
    const [row] = await this.db.select().from(merchants).where(eq(merchants.id, id));
    if (!row) throw new NotFoundException('Estabelecimento não encontrado');
    assertCan(principal, 'merchants:read', row.id);
    const siteRows = await this.db
      .select()
      .from(sites)
      .where(eq(sites.merchantId, id))
      .orderBy(asc(sites.name));
    return { ...row, sites: siteRows };
  }

  async create(input: MerchantInput): Promise<Merchant> {
    const [dup] = await this.db
      .select({ id: merchants.id })
      .from(merchants)
      .where(eq(merchants.cnpj, input.cnpj));
    if (dup) throw new ConflictException('Já existe um estabelecimento com este CNPJ');
    return this.db.transaction(async (tx) => {
      const [row] = await tx.insert(merchants).values(input).returning();
      await this.audit.record(
        {
          actorType: 'user',
          action: 'merchant.criado',
          entityType: 'merchant',
          entityId: row!.id,
          data: { ...input },
        },
        tx,
      );
      return row!;
    });
  }

  async update(
    id: string,
    input: Partial<MerchantInput> & { status?: MerchantStatus },
  ): Promise<Merchant> {
    return this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(merchants).where(eq(merchants.id, id)).for('update');
      if (!before) throw new NotFoundException('Estabelecimento não encontrado');
      if (input.cnpj && input.cnpj !== before.cnpj) {
        const [dup] = await tx
          .select({ id: merchants.id })
          .from(merchants)
          .where(eq(merchants.cnpj, input.cnpj));
        if (dup) throw new ConflictException('Já existe um estabelecimento com este CNPJ');
      }
      const [row] = await tx
        .update(merchants)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(merchants.id, id))
        .returning();
      await this.audit.record(
        {
          actorType: 'user',
          action: 'merchant.alterado',
          entityType: 'merchant',
          entityId: id,
          data: { antes: pick(before, Object.keys(input)), depois: input },
        },
        tx,
      );
      return row!;
    });
  }

  async createSite(merchantId: string, input: SiteInput): Promise<Site> {
    const [merchant] = await this.db
      .select({ id: merchants.id })
      .from(merchants)
      .where(eq(merchants.id, merchantId));
    if (!merchant) throw new NotFoundException('Estabelecimento não encontrado');
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(sites)
        .values({ ...input, merchantId })
        .returning();
      await this.audit.record(
        {
          actorType: 'user',
          action: 'site.criado',
          entityType: 'site',
          entityId: row!.id,
          data: { merchantId, ...input },
        },
        tx,
      );
      return row!;
    });
  }

  async updateSite(merchantId: string, siteId: string, input: Partial<SiteInput>): Promise<Site> {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(sites)
        .where(and(eq(sites.id, siteId), eq(sites.merchantId, merchantId)))
        .for('update');
      if (!before) throw new NotFoundException('Unidade não encontrada');
      const [row] = await tx
        .update(sites)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(sites.id, siteId))
        .returning();
      await this.audit.record(
        {
          actorType: 'user',
          action: 'site.alterado',
          entityType: 'site',
          entityId: siteId,
          data: { antes: pick(before, Object.keys(input)), depois: input },
        },
        tx,
      );
      return row!;
    });
  }

  /** Estabelecimento dono da unidade (para conferir escopo). */
  async siteMerchant(siteId: string): Promise<{ site: Site; merchant: Merchant }> {
    const [row] = await this.db
      .select({ site: sites, merchant: merchants })
      .from(sites)
      .innerJoin(merchants, eq(merchants.id, sites.merchantId))
      .where(eq(sites.id, siteId));
    if (!row) throw new NotFoundException('Unidade não encontrada');
    return row;
  }
}

function pick(obj: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((k) => [k, obj[k]]));
}
