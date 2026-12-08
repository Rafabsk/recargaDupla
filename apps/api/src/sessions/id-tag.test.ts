import { describe, expect, it } from 'vitest';
import { generateIdTag } from './id-tag.js';

describe('generateIdTag', () => {
  it('cabe no CiString20 do OCPP 1.6 e usa só o alfabeto seguro', () => {
    for (let i = 0; i < 1000; i++) expect(generateIdTag()).toMatch(/^RD[2-9A-HJ-NP-Z]{18}$/);
  });

  it('não repete', () => {
    const tags = new Set(Array.from({ length: 10_000 }, generateIdTag));
    expect(tags.size).toBe(10_000);
  });
});
