import { describe, expect, it } from 'vitest';
import { decryptVault, encryptVault, KDF_ITERATIONS } from '../src/core/crypto/keystore';
import type { VaultPayload } from '../src/core/types';

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const payload: VaultPayload = { v: 1, mnemonic: MNEMONIC, createdAt: 1_700_000_000_000 };
const fast = { iterations: 100_000 };
const PASS = 'correct horse battery staple';

describe('local keystore', () => {
  it('round-trips a mnemonic', async () => {
    const rec = await encryptVault(payload, { passphrase: PASS, ...fast });
    expect((await decryptVault(rec, PASS)).mnemonic).toBe(MNEMONIC);
  });

  it('uses 600k PBKDF2 iterations by default', async () => {
    const rec = await encryptVault(payload, { passphrase: PASS });
    expect(rec.kdf.iterations).toBe(KDF_ITERATIONS);
    expect(rec.kdf.name).toBe('PBKDF2-SHA256');
    expect(rec.cipher.name).toBe('AES-GCM');
  }, 60_000);

  it('rejects the wrong passphrase', async () => {
    const rec = await encryptVault(payload, { passphrase: PASS, ...fast });
    await expect(decryptVault(rec, 'wrong passphrase')).rejects.toThrow(/wrong passphrase|tampered/);
  });

  it('detects tampering with the ciphertext', async () => {
    const rec = await encryptVault(payload, { passphrase: PASS, ...fast });
    const bytes = Buffer.from(rec.ct, 'base64');
    bytes[10] = (bytes[10] ?? 0) ^ 0x01;
    await expect(decryptVault({ ...rec, ct: bytes.toString('base64') }, PASS)).rejects.toThrow(/tampered/);
  });

  it('never writes the mnemonic in the clear', async () => {
    const rec = await encryptVault(payload, { passphrase: PASS, ...fast });
    const serialized = JSON.stringify(rec);
    for (const word of MNEMONIC.split(' ')) expect(serialized).not.toContain(word);
  });

  it('uses a fresh salt and IV for every record', async () => {
    const a = await encryptVault(payload, { passphrase: PASS, ...fast });
    const b = await encryptVault(payload, { passphrase: PASS, ...fast });
    expect(a.kdf.salt).not.toBe(b.kdf.salt);
    expect(a.cipher.iv).not.toBe(b.cipher.iv);
    expect(a.ct).not.toBe(b.ct);
  });

  it('refuses weak parameters and short passphrases', async () => {
    await expect(encryptVault(payload, { passphrase: 'short', ...fast })).rejects.toThrow(/at least 8/);
    await expect(encryptVault(payload, { passphrase: 'long enough passphrase', iterations: 1000 })).rejects.toThrow(/100k/);
  });

  it('refuses a payload with an invalid mnemonic', async () => {
    await expect(
      encryptVault({ v: 1, mnemonic: 'abandon '.repeat(12).trim(), createdAt: 0 }, { passphrase: 'long enough passphrase', ...fast }),
    ).rejects.toThrow(/not a valid BIP-39/);
  });

  it('refuses a record whose format was altered', async () => {
    const rec = await encryptVault(payload, { passphrase: PASS, ...fast });
    await expect(decryptVault({ ...rec, v: 2 as 1 }, PASS)).rejects.toThrow(/unsupported vault version/);
    await expect(decryptVault({ ...rec, kdf: { ...rec.kdf, name: 'scrypt' as never } }, PASS)).rejects.toThrow(/unsupported vault format/);
  });
});
