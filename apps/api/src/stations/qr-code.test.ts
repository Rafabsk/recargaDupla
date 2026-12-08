import { describe, expect, it } from 'vitest';
import { generateQrCode, isQrCode, qrSvg, qrUrl } from './qr-code.js';

describe('QR Code do conector', () => {
  it('gera códigos válidos e sem repetição', () => {
    const codes = new Set(Array.from({ length: 5000 }, generateQrCode));
    expect(codes.size).toBe(5000);
    for (const c of codes) expect(isQrCode(c)).toBe(true);
  });

  it('monta a URL e o SVG', async () => {
    const url = qrUrl('https://recargadupla.com.br/c/', 'ABCDEFGH23');
    expect(url).toBe('https://recargadupla.com.br/c/ABCDEFGH23');
    const svg = await qrSvg(url);
    expect(svg.startsWith('<svg')).toBe(true);
  });

  it('recusa códigos fora do formato', () => {
    expect(isQrCode('ABCDEFGHI1')).toBe(false);
    expect(isQrCode('abc')).toBe(false);
  });
});
