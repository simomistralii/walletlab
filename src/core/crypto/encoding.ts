import { base58, bech32, hex } from '@scure/base';

export const bytesToHex = (b: Uint8Array): string => hex.encode(b);
export const hexToBytes = (h: string): Uint8Array => hex.decode(strip0x(h));
export const strip0x = (h: string): string => (h.startsWith('0x') || h.startsWith('0X') ? h.slice(2) : h);
export const bytesToBase64 = (b: Uint8Array): string => {
  let s = '';
  for (const byte of b) s += String.fromCharCode(byte);
  return btoa(s);
};
export const base64ToBytes = (s: string): Uint8Array => {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
export const toBase58 = (b: Uint8Array): string => base58.encode(b);
export const fromBase58 = (s: string): Uint8Array => base58.decode(s);

/** bech32 (BIP-173) encode for segwit v0 addresses. */
export function segwitAddress(hrp: string, version: number, program: Uint8Array): string {
  const words = bech32.toWords(program);
  return bech32.encode(hrp, [version, ...words]);
}

export function decodeSegwitAddress(address: string): { hrp: string; version: number; program: Uint8Array } {
  const { prefix, words } = bech32.decode(address, 90);
  const [version, ...rest] = words;
  if (version === undefined) throw new Error('segwit address has no witness version');
  return { hrp: prefix, version, program: bech32.fromWords(rest) };
}

export function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] as number) ^ (b[i] as number);
  return diff === 0;
}
