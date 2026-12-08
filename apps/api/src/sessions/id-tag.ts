import { randomInt } from 'node:crypto';

// Sem 0/O e 1/I para facilitar leitura em logs e no visor do carregador.
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/**
 * idTag de uso único (CiString20 no OCPP 1.6). Prefixo "RD" + 18 caracteres
 * aleatórios de fonte criptográfica: ~90 bits, impossível de adivinhar.
 */
export function generateIdTag(): string {
  let tag = 'RD';
  for (let i = 0; i < 18; i++) tag += ALPHABET[randomInt(ALPHABET.length)];
  return tag;
}
