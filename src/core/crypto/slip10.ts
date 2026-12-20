import { hmac } from '@noble/hashes/hmac.js';
import { sha512 } from '@noble/hashes/sha2.js';

/**
 * SLIP-0010 hierarchical derivation for ed25519 (the scheme Solana wallets use).
 * ed25519 only supports hardened derivation, so every index must be hardened.
 * Spec: https://github.com/satoshilabs/slips/blob/master/slip-0010.md
 */
export interface Slip10Node {
  privateKey: Uint8Array;
  chainCode: Uint8Array;
}

const ED25519_CURVE = new TextEncoder().encode('ed25519 seed');
export const HARDENED = 0x80000000;

export function masterNodeFromSeed(seed: Uint8Array): Slip10Node {
  if (seed.length < 16 || seed.length > 64) throw new Error('SLIP-0010 seed must be 16..64 bytes');
  const I = hmac(sha512, ED25519_CURVE, seed);
  return { privateKey: I.slice(0, 32), chainCode: I.slice(32) };
}

export function deriveChild(node: Slip10Node, index: number): Slip10Node {
  if (!Number.isInteger(index) || index < 0 || index > 0xffffffff) throw new Error('invalid child index');
  if ((index & HARDENED) === 0) throw new Error('ed25519 SLIP-0010 supports hardened derivation only');
  const data = new Uint8Array(1 + 32 + 4);
  data[0] = 0;
  data.set(node.privateKey, 1);
  new DataView(data.buffer).setUint32(33, index, false);
  const I = hmac(sha512, node.chainCode, data);
  return { privateKey: I.slice(0, 32), chainCode: I.slice(32) };
}

/** Parse "m/44'/501'/0'/0'" into hardened indexes. */
export function parsePath(path: string): number[] {
  if (!/^m(\/\d+')*$/.test(path)) throw new Error(`unsupported SLIP-0010 path: ${path} (ed25519 requires hardened segments)`);
  return path
    .split('/')
    .slice(1)
    .map((seg) => Number(seg.replace("'", '')) + HARDENED);
}

export function derivePath(seed: Uint8Array, path: string): Slip10Node {
  return parsePath(path).reduce((node, index) => deriveChild(node, index), masterNodeFromSeed(seed));
}
