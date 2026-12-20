import type { ChainId, VaultPayload, VaultRecord } from '../types';
import { base64ToBytes, bytesToBase64 } from './encoding';
import { isValid } from './mnemonic';

/**
 * Local vault encryption.
 *
 * Design notes, because they are the security argument:
 * - PBKDF2-HMAC-SHA256 with 600k iterations and a random 16-byte salt.
 * - AES-256-GCM with a random 12-byte IV and a version-bound AAD, so a record
 *   moved to another context, or tampered with, fails to decrypt.
 * - The plaintext (mnemonic and/or imported keys) exists only in memory while
 *   the wallet is unlocked. Nothing is written to localStorage, cookies, or logs.
 * - This protects a seed at rest. It cannot protect it from a compromised
 *   machine, a malicious extension, or code injected into this page while it is
 *   unlocked. See SECURITY.md.
 */
export const KDF_ITERATIONS = 600_000;
export const MIN_ITERATIONS = 100_000;
export const MAX_ITERATIONS = 10_000_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const AAD = new TextEncoder().encode('walletlab/keystore/v1');

function subtle(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c?.subtle) throw new Error('WebCrypto is unavailable: this browser context is not secure (use https or localhost)');
  return c.subtle;
}

function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  globalThis.crypto.getRandomValues(out);
  return out;
}

async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const material = await subtle().importKey('raw', new TextEncoder().encode(passphrase.normalize('NFKD')), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export interface CreateVaultOptions {
  passphrase: string;
  iterations?: number;
  label?: string;
}

export function assertPassphrase(passphrase: string): void {
  if (typeof passphrase !== 'string' || passphrase.length < 8) throw new Error('passphrase must be at least 8 characters');
  if (passphrase.length > 1024) throw new Error('passphrase is unreasonably long');
}

export function validatePayload(payload: VaultPayload): void {
  if (!payload.mnemonic && !payload.imported) throw new Error('vault must hold a mnemonic or an imported key');
  if (payload.mnemonic && !isValid(payload.mnemonic)) throw new Error('vault mnemonic is not a valid BIP-39 phrase');
  for (const [chain, key] of Object.entries(payload.imported ?? {})) {
    if (key && !/^[0-9a-fA-F]{64}$/.test(key)) throw new Error(`imported key for ${chain} is not 32 bytes of hex`);
  }
}

export async function encryptVault(payload: VaultPayload, opts: CreateVaultOptions): Promise<VaultRecord> {
  assertPassphrase(opts.passphrase);
  validatePayload(payload);
  const iterations = opts.iterations ?? KDF_ITERATIONS;
  if (!Number.isSafeInteger(iterations) || iterations < MIN_ITERATIONS) throw new Error('refusing a KDF cost below 100k iterations');
  if (iterations > MAX_ITERATIONS) throw new Error('refusing a KDF cost above 10M iterations');
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const key = await deriveKey(opts.passphrase, salt, iterations);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const ciphertext = await subtle().encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: AAD as BufferSource, tagLength: 128 },
    key,
    plaintext as BufferSource,
  );
  return {
    v: 1,
    kdf: { name: 'PBKDF2-SHA256', iterations, salt: bytesToBase64(salt) },
    cipher: { name: 'AES-GCM', iv: bytesToBase64(iv) },
    ct: bytesToBase64(new Uint8Array(ciphertext)),
    createdAt: Date.now(),
    ...(opts.label ? { label: opts.label } : {}),
  };
}

export async function decryptVault(record: VaultRecord, passphrase: string): Promise<VaultPayload> {
  if (record?.v !== 1) throw new Error('unsupported vault version');
  if (record.kdf?.name !== 'PBKDF2-SHA256' || record.cipher?.name !== 'AES-GCM') throw new Error('unsupported vault format');
  const salt = base64ToBytes(record.kdf.salt);
  const iv = base64ToBytes(record.cipher.iv);
  if (salt.length !== SALT_BYTES) throw new Error('vault salt is malformed');
  if (iv.length !== IV_BYTES) throw new Error('vault IV is malformed');
  const iterations = record.kdf.iterations;
  // A record is data from storage: a tampered cost could make unlock hang, or make it trivial.
  if (!Number.isSafeInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
    throw new Error('vault KDF cost is outside the accepted range');
  }
  const key = await deriveKey(passphrase, salt, iterations);
  let plaintext: ArrayBuffer;
  try {
    plaintext = await subtle().decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource, additionalData: AAD as BufferSource, tagLength: 128 },
      key,
      base64ToBytes(record.ct) as BufferSource,
    );
  } catch {
    // GCM authentication failure: wrong passphrase, or the record was altered.
    throw new Error('wrong passphrase, or the vault has been tampered with');
  }
  const payload = JSON.parse(new TextDecoder().decode(plaintext)) as VaultPayload;
  validatePayload(payload);
  return payload;
}

/** Chains that an unlocked payload can produce accounts for. */
export function chainsInPayload(payload: VaultPayload): ChainId[] {
  const chains = new Set<ChainId>();
  if (payload.mnemonic) for (const c of ['btc', 'eth', 'bnb', 'pol', 'sol'] as ChainId[]) chains.add(c);
  for (const c of Object.keys(payload.imported ?? {}) as ChainId[]) chains.add(c);
  return [...chains];
}
