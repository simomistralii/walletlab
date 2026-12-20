import { describe, expect, it } from 'vitest';
import { bytesToHex, hexToBytes } from '../src/core/crypto/encoding';
import { deriveChild, derivePath, masterNodeFromSeed, parsePath } from '../src/core/crypto/slip10';

// SLIP-0010, test vector 1 for ed25519:
// https://github.com/satoshilabs/slips/blob/master/slip-0010.md
const seed = hexToBytes('000102030405060708090a0b0c0d0e0f');
const vectors = [
  { path: 'm', private: '2b4be7f19ee27bbf30c667b642d5f4aa69fd169872f8fc3059c08ebae2eb19e7', chainCode: '90046a93de5380a72b5e45010748567d5ea02bbf6522f979e05c0d8d8ca9fffb' },
  { path: "m/0'", private: '68e0fe46dfb67e368c75379acec591dad19df3cde26e63b93a8e704f1dade7a3', chainCode: '8b59aa11380b624e81507a27fedda59fea6d0b779a778918a2fd3590e16e9c69' },
  { path: "m/0'/1'", private: 'b1d0bad404bf35da785a64ca1ac54b2617211d2777696fbffaf208f746ae84f2', chainCode: 'a320425f77d1b5c2505a6b1b27382b37368ee640e3557c315416801243552f14' },
  { path: "m/0'/1'/2'", private: '92a5b23c0b8a99e37d07df3fb9966917f5d06e02ddbd909c7e184371463e9fc9', chainCode: '2e69929e00b5ab250f49c3fb1c12f252de4fed2c1db88387094a0f8c4c9ccd6c' },
  { path: "m/0'/1'/2'/2'", private: '30d1dc7e5fc04c31219ab25a27ae00b50f6fd66622f6e9c913253d6511d1e662', chainCode: '8f6d87f93d750e0efccda017d662a1b31a266e4a6f5993b15f5c1f07f74dd5cc' },
  { path: "m/0'/1'/2'/2'/1000000000'", private: '8f94d394a8e8fd6b1bc2f3f49f5c47e385281d5c17e65324b0f62483e37e8793', chainCode: '68789923a0cac2cd5a29172a475fe9e0fb14cd6adb5ad98a3fa70333e7afa230' },
];

describe('SLIP-0010 ed25519', () => {
  for (const v of vectors) {
    it(`matches the published vector for ${v.path}`, () => {
      const node = derivePath(seed, v.path);
      expect(bytesToHex(node.privateKey)).toBe(v.private);
      expect(bytesToHex(node.chainCode)).toBe(v.chainCode);
    });
  }

  it('rejects non-hardened indexes, which ed25519 does not support', () => {
    const master = masterNodeFromSeed(seed);
    expect(() => deriveChild(master, 0)).toThrow(/hardened/);
    expect(() => parsePath('m/44/501')).toThrow(/hardened/);
  });

  it('rejects seeds outside the 16..64 byte range', () => {
    expect(() => masterNodeFromSeed(new Uint8Array(8))).toThrow(/16\.\.64/);
  });
});
