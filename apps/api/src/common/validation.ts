import { BadRequestException } from '@nestjs/common';
import type { z } from 'zod';

/** Valida a entrada da API e devolve 400 com as mensagens em português. */
export function parseInput<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new BadRequestException({
      message: 'Dados inválidos',
      issues: result.error.issues.map((i) => ({ campo: i.path.join('.'), erro: i.message })),
    });
  }
  return result.data;
}
