import { base58check } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import { getAddress, isAddress } from 'viem';
import { CHAIN_DEFS } from './defs';
import type { ChainId, NetworkMode } from '../types';
import { decodeSegwitAddress } from '../crypto/encoding';

export class AddressError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AddressError';
  }
}

const BTC_HRP: Record<NetworkMode, string> = { mainnet: 'bc', testnet: 'tb', regtest: 'bcrt' };
const BTC_P2PKH: Record<NetworkMode, number> = { mainnet: 0x00, testnet: 0x6f, regtest: 0x6f };
const BTC_P2SH: Record<NetworkMode, number> = { mainnet: 0x05, testnet: 0xc4, regtest: 0xc4 };

/** Validate a destination address for a chain and network, and return it in canonical form. */
export function validateAddress(chain: ChainId, mode: NetworkMode, input: string): string {
  const address = input.trim();
  if (!address) throw new AddressError('destination address is empty');
  const family = CHAIN_DEFS[chain].family;
  if (family === 'evm') {
    if (!/^0x[0-9a-fA-F]{40}$/.test(address)) throw new AddressError('EVM addresses are 0x followed by 40 hex characters');
    // EIP-55: all-lowercase and all-uppercase carry no checksum; mixed case must match it.
    const body = address.slice(2);
    if (body !== body.toUpperCase() && !isAddress(address, { strict: true })) throw new AddressError('EIP-55 checksum does not match: check the address, it may have a typo');
    return getAddress(address);
  }
  if (family === 'solana') {
    // Solana addresses are raw base58 of a 32-byte key, without a checksum.
    let raw: Uint8Array;
    try {
      raw = base58Decode(address);
    } catch {
      throw new AddressError('Solana addresses are base58 of a 32-byte public key');
    }
    if (raw.length !== 32) throw new AddressError('Solana addresses are base58 of a 32-byte public key');
    return address;
  }
  // Bitcoin: bech32 segwit, or base58check P2PKH/P2SH.
  if (/^(bc|tb|bcrt)1/i.test(address)) {
    let decoded;
    try {
      decoded = decodeSegwitAddress(address);
    } catch {
      throw new AddressError('bech32 address failed its checksum');
    }
    if (decoded.hrp !== BTC_HRP[mode]) {
      throw new AddressError(`this is a ${decoded.hrp === 'bc' ? 'mainnet' : 'testnet'} address, but the wallet is configured for ${mode}`);
    }
    if (decoded.version !== 0 || decoded.program.length !== 20) {
      throw new AddressError('only native segwit v0 (p2wpkh) destinations are supported for now');
    }
    return address.toLowerCase();
  }
  let payload: Uint8Array;
  try {
    payload = base58check(sha256).decode(address);
  } catch {
    throw new AddressError('address is neither bech32 nor a valid base58check string');
  }
  if (payload.length !== 21) throw new AddressError('unexpected base58 address length');
  const version = payload[0];
  if (version !== BTC_P2PKH[mode] && version !== BTC_P2SH[mode]) {
    throw new AddressError(`this address belongs to a different Bitcoin network than ${mode}`);
  }
  return address;
}

function base58Decode(s: string): Uint8Array {
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let n = 0n;
  for (const ch of s) {
    const i = alphabet.indexOf(ch);
    if (i < 0) throw new AddressError('not base58');
    n = n * 58n + BigInt(i);
  }
  const bytes: number[] = [];
  while (n > 0n) {
    bytes.unshift(Number(n % 256n));
    n /= 256n;
  }
  for (const ch of s) {
    if (ch !== '1') break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}
