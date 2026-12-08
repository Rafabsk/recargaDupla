// Esquemas de entrada da API. O backend valida com eles (fonte da verdade) e
// os painéis validam com os mesmos antes de enviar.
import { z } from 'zod';
import { isValidCnpj, normalizeCnpj } from './cnpj.js';
import { CONNECTOR_TYPES, ROLES, SESSION_STATES, UFS } from './domain.js';

export const passwordSchema = z
  .string()
  .min(12, 'a senha precisa ter pelo menos 12 caracteres')
  .max(128, 'a senha pode ter no máximo 128 caracteres');

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'informe a senha atual'),
  newPassword: passwordSchema,
});

export const signInSchema = z.object({
  email: z.email('e-mail inválido').max(254),
  password: z.string().min(1, 'informe a senha').max(128),
});

export const totpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'o código tem 6 dígitos');

export const backupCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9-]{10,11}$/, 'código de recuperação inválido');

export const cnpjSchema = z.string().transform(normalizeCnpj).refine(isValidCnpj, 'CNPJ inválido');

export const merchantSchema = z.object({
  legalName: z.string().trim().min(2, 'informe a razão social').max(200),
  tradeName: z.string().trim().min(2, 'informe o nome fantasia').max(120),
  cnpj: cnpjSchema,
});

export const merchantPatchSchema = merchantSchema
  .partial()
  .extend({ status: z.enum(['ACTIVE', 'SUSPENDED']).optional() });

export const siteSchema = z.object({
  name: z.string().trim().min(2, 'informe o nome da unidade').max(120),
  street: z.string().trim().min(2, 'informe o logradouro').max(200),
  number: z.string().trim().min(1, 'informe o número').max(20),
  complement: z.string().trim().max(100).nullish(),
  district: z.string().trim().min(2, 'informe o bairro').max(100),
  city: z.string().trim().min(2, 'informe a cidade').max(100),
  state: z.enum(UFS, { error: 'UF inválida' }),
  postalCode: z
    .string()
    .transform((v) => v.replace(/\D/g, ''))
    .refine((v) => /^\d{8}$/.test(v), 'CEP deve ter 8 dígitos'),
  latitude: z.number().min(-34).max(6).nullish(),
  longitude: z.number().min(-74).max(-28).nullish(),
});

export const ocppIdentitySchema = z
  .string()
  .regex(
    /^[A-Za-z0-9_.:-]{1,48}$/,
    'identificador OCPP deve ter 1 a 48 caracteres: letras, números, _ . : -',
  );

export const connectorSpecSchema = z.object({
  connectorId: z.number().int().min(1, 'conector de 1 a 8').max(8, 'conector de 1 a 8'),
  connectorType: z.enum(CONNECTOR_TYPES, { error: 'tipo de conector inválido' }),
  maxPowerW: z
    .number()
    .int()
    .min(1000, 'potência mínima de 1 kW')
    .max(400_000, 'potência máxima de 400 kW'),
});

export const stationPasswordSchema = z
  .string()
  .regex(
    /^[a-zA-Z0-9*\-_=:+|@.]{16,40}$/,
    'senha deve ter 16 a 40 caracteres: a-z A-Z 0-9 * - _ = : + | @ .',
  );

export const registerStationSchema = z.object({
  ocppIdentity: ocppIdentitySchema,
  siteId: z.uuid('escolha a unidade'),
  connectors: z
    .array(connectorSpecSchema)
    .min(1, 'informe ao menos um conector')
    .max(8)
    .refine(
      (list) => new Set(list.map((c) => c.connectorId)).size === list.length,
      'conector repetido',
    ),
  password: stationPasswordSchema.optional(),
});

export const roleGrantSchema = z.object({
  role: z.enum(ROLES, { error: 'perfil inválido' }),
  merchantId: z.uuid().nullable().default(null),
});

export const createUserSchema = z.object({
  name: z.string().trim().min(2, 'informe o nome').max(120),
  email: z.email('e-mail inválido').max(254),
  roles: z.array(roleGrantSchema).min(1, 'informe ao menos um perfil').max(20),
});

export const setRolesSchema = z.object({ roles: z.array(roleGrantSchema).max(20) });
export const setUserStatusSchema = z.object({ status: z.enum(['ACTIVE', 'DISABLED']) });

export const testSessionSchema = z.object({
  stationId: z.uuid('carregador inválido'),
  connectorId: z.number().int().min(1).max(8),
});

export const sessionListQuerySchema = z.object({
  state: z.enum(SESSION_STATES).optional(),
  stationId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const idempotencyKeySchema = z
  .string({ error: 'cabeçalho Idempotency-Key é obrigatório' })
  .regex(
    /^[A-Za-z0-9_\-:.]{8,128}$/,
    'Idempotency-Key deve ter 8 a 128 caracteres: letras, números, _ - : .',
  );

export type SignInInput = z.input<typeof signInSchema>;
export type MerchantInput = z.input<typeof merchantSchema>;
export type SiteInput = z.input<typeof siteSchema>;
export type RegisterStationInput = z.input<typeof registerStationSchema>;
export type CreateUserInput = z.input<typeof createUserSchema>;
export type RoleGrantInput = z.input<typeof roleGrantSchema>;
