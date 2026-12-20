import { describe, expect, it } from 'vitest';
import { assertValid, confirmationIndexes, generate, isValid, normalize, toSeed } from '../src/core/crypto/mnemonic';
import { bytesToHex } from '../src/core/crypto/encoding';

// BIP-39 reference vectors: https://github.com/trezor/python-mnemonic/blob/master/vectors.json
// The published seeds use the passphrase "TREZOR", so they test the passphrase path too.
const vectors = [
  { entropy: '00000000000000000000000000000000', mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about', seed: 'c55257c360c07c72029aebc1b53c05ed0362ada38ead3e3e9efa3708e53495531f09a6987599d18264c1e1c92f2cf141630c7a3c4ab7c81b2f001698e7463b04' },
  { entropy: '7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f', mnemonic: 'legal winner thank year wave sausage worth useful legal winner thank yellow', seed: '2e8905819b8723fe2c1d161860e5ee1830318dbf49a83bd451cfb8440c28bd6fa457fe1296106559a3c80937a1c1069be3a3a5bd381ee6260e8d9739fce1f607' },
  { entropy: '80808080808080808080808080808080', mnemonic: 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above', seed: 'd71de856f81a8acc65e6fc851a38d4d7ec216fd0796d0a6827a3ad6ed5511a30fa280f12eb2e47ed2ac03b5c462a0358d18d69fe4f985ec81778c1b370b652a8' }
];

describe('BIP-39', () => {
  it('reproduces the published seed for the reference mnemonic', () => {
    expect(bytesToHex(toSeed(vectors[0]!.mnemonic, 'TREZOR'))).toBe(vectors[0]!.seed);
  });

  it('reproduces the published seed for two more reference vectors', () => {
    for (const v of vectors.slice(1)) expect(bytesToHex(toSeed(v.mnemonic, 'TREZOR'))).toBe(v.seed);
  });

  it('produces a different seed with an empty passphrase', () => {
    expect(bytesToHex(toSeed(vectors[0]!.mnemonic))).not.toBe(vectors[0]!.seed);
  });

  it('accepts a valid phrase and rejects a broken checksum', () => {
    expect(isValid(vectors[0]!.mnemonic)).toBe(true);
    expect(isValid('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon')).toBe(false);
    expect(() => assertValid('not a mnemonic at all')).toThrow(/invalid BIP-39/);
  });

  it('normalises whitespace and case before validating', () => {
    expect(isValid('  Abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about ')).toBe(true);
    expect(normalize('A  B')).toBe('a b');
  });

  it('generates 12 and 24 word phrases that validate', () => {
    for (const words of [12, 24] as const) {
      const m = generate(words);
      expect(m.split(' ')).toHaveLength(words);
      expect(isValid(m)).toBe(true);
    }
  });

  it('generates a different phrase every time', () => {
    expect(new Set(Array.from({ length: 8 }, () => generate(12))).size).toBe(8);
  });

  it('picks in-range, distinct confirmation indexes', () => {
    const idx = confirmationIndexes(12, 3);
    expect(idx).toHaveLength(3);
    expect(new Set(idx).size).toBe(3);
    for (const i of idx) {
      expect(i).toBeGreaterThanOrEqual(0);
      expect(i).toBeLessThan(12);
    }
  });
});
