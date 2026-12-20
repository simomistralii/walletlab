import { describe, expect, it } from 'vitest';
import vectors from './fixtures/derivation-vectors.json';
import { accountFromPrivkey, decodeWif, deriveFromSeed, normalizePrivkeyInput } from '../src/core/crypto/derive';
import { toSeed } from '../src/core/crypto/mnemonic';
import { bytesToHex } from '../src/core/crypto/encoding';

const seed = toSeed(vectors.mnemonic);
const v = vectors.vectors as Record<string, { path: string; address: string; pubkey_hex: string; privkey_hex: string }>;

describe('multi-chain derivation', () => {
  it('reproduces the BIP-39 seed from the published test mnemonic', () => {
    expect(bytesToHex(seed)).toBe(vectors.seed_hex);
  });

  it('derives the mainnet BIP-84 address for Bitcoin', () => {
    const d = deriveFromSeed('btc', 'mainnet', seed);
    expect(d.path).toBe("m/84'/0'/0'/0/0");
    expect(d.address).toBe(v.btc84_main!.address);
    expect(bytesToHex(d.privateKey)).toBe(v.btc84_main!.privkey_hex);
  });

  it('derives the testnet BIP-84 address for Bitcoin', () => {
    const d = deriveFromSeed('btc', 'testnet', seed);
    expect(d.path).toBe("m/84'/1'/0'/0/0");
    expect(d.address).toBe(v.btc84_test!.address);
    expect(d.address.startsWith('tb1q')).toBe(true);
  });

  it('derives the BIP-44 Ethereum address', () => {
    const d = deriveFromSeed('eth', 'mainnet', seed);
    expect(d.path).toBe("m/44'/60'/0'/0/0");
    expect(d.address.toLowerCase()).toBe(v.eth_main!.address.toLowerCase());
  });

  it('derives the same EVM address on every EVM chain', () => {
    const addresses = (['eth', 'bnb', 'pol'] as const).map((c) => deriveFromSeed(c, 'testnet', seed).address);
    expect(new Set(addresses).size).toBe(1);
    expect(addresses[0]!.toLowerCase()).toBe(v.eth_main!.address.toLowerCase());
  });

  it('derives the Solana address through SLIP-0010 ed25519', () => {
    const d = deriveFromSeed('sol', 'testnet', seed);
    expect(d.path).toBe("m/44'/501'/0'/0'");
    expect(d.address).toBe(v.sol_main!.address);
    expect(bytesToHex(d.privateKey)).toBe(v.sol_main!.privkey_hex);
  });

  it('produces different Bitcoin addresses on testnet and mainnet from one seed', () => {
    expect(deriveFromSeed('btc', 'testnet', seed).address).not.toBe(deriveFromSeed('btc', 'mainnet', seed).address);
  });

  it('rebuilds the same account from an imported private key', () => {
    expect(accountFromPrivkey('eth', 'testnet', normalizePrivkeyInput(v.eth_main!.privkey_hex)).address.toLowerCase()).toBe(
      v.eth_main!.address.toLowerCase(),
    );
    expect(accountFromPrivkey('btc', 'mainnet', normalizePrivkeyInput(v.btc84_main!.privkey_hex)).address).toBe(v.btc84_main!.address);
    expect(accountFromPrivkey('sol', 'testnet', normalizePrivkeyInput(v.sol_main!.privkey_hex)).address).toBe(v.sol_main!.address);
  });

  it('rejects malformed private keys', () => {
    expect(() => normalizePrivkeyInput('abcd')).toThrow(/64 hex/);
    expect(() => normalizePrivkeyInput('zz'.repeat(32))).toThrow(/64 hex/);
  });

  it('decodes a WIF private key and reports its network', () => {
    const decoded = decodeWif('KyZpNDKnfs94vbrwhJneDi77V6jF64PWPF8x5cdJb8ifgg2DUc9d');
    expect(bytesToHex(decoded.privateKey)).toBe(v.btc84_main!.privkey_hex);
    expect(decoded.mode).toBe('mainnet');
  });
});
