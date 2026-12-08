import { createHash, timingSafeEqual } from 'node:crypto';

/** Comparação de segredos em tempo constante. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}
