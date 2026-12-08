import { randomInt } from 'node:crypto';
import QRCode from 'qrcode';

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/**
 * Código opaco do adesivo do conector: 10 caracteres sem 0/O e 1/I (~50 bits).
 * Não é segredo: identifica o conector; iniciar recarga exige pagamento.
 */
export function generateQrCode(): string {
  let code = '';
  for (let i = 0; i < 10; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

export function isQrCode(value: string): boolean {
  return /^[2-9A-HJ-NP-Z]{10}$/.test(value);
}

export function qrUrl(baseUrl: string, code: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${code}`;
}

/** SVG do QR Code com correção de erro alta (adesivo sujeito a desgaste). */
export function qrSvg(url: string): Promise<string> {
  return QRCode.toString(url, { type: 'svg', errorCorrectionLevel: 'H', margin: 2 });
}
