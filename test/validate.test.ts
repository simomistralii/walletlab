import { describe, expect, it } from 'vitest';
import { validateAddress } from '../src/core/chains/validate';

describe('address validation', () => {
  it('accepts a checksummed EVM address and canonicalises case', () => {
    expect(validateAddress('eth', 'testnet', '0x9858EfFD232B4033E47d90003D41EC34EcaEda94')).toBe('0x9858EfFD232B4033E47d90003D41EC34EcaEda94');
    expect(validateAddress('bnb', 'testnet', '0x9858effd232b4033e47d90003d41ec34ecaeda94')).toBe('0x9858EfFD232B4033E47d90003D41EC34EcaEda94');
  });

  it('rejects an EVM address with a broken EIP-55 checksum', () => {
    expect(() => validateAddress('eth', 'testnet', '0x9858EfFD232B4033E47d90003D41EC34EcaEda95')).toThrow(/checksum/);
    expect(() => validateAddress('eth', 'testnet', '9858EfFD232B4033E47d90003D41EC34EcaEda94')).toThrow(/0x/);
  });

  it('checks the Bitcoin network of the destination', () => {
    expect(validateAddress('btc', 'testnet', 'tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl')).toBe('tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl');
    expect(validateAddress('btc', 'mainnet', 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu')).toBe('bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu');
    expect(() => validateAddress('btc', 'testnet', 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu')).toThrow(/mainnet address/);
    expect(() => validateAddress('btc', 'mainnet', 'tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl')).toThrow(/testnet address/);
  });

  it('rejects a bech32 address with a bad checksum', () => {
    expect(() => validateAddress('btc', 'testnet', 'tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkm')).toThrow(/checksum/);
  });

  it('accepts a Solana address and rejects the wrong length', () => {
    expect(validateAddress('sol', 'testnet', 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk')).toBe('HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk');
    expect(() => validateAddress('sol', 'testnet', 'not-a-solana-address')).toThrow(/base58/);
  });
});
