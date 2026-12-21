import { HDKey } from '@scure/bip32';
import * as bitcoin from 'bitcoinjs-lib';
import { sha256 } from '@noble/hashes/sha2.js';
import { base58check } from '@scure/base';
import { ed25519 } from '@noble/curves/ed25519.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { privateKeyToAddress } from 'viem/accounts';
import { CHAIN_DEFS } from '../chains/defs';
import type { Account, ChainId, NetworkMode } from '../types';
import { bytesToHex, hexToBytes, segwitAddress, toBase58 } from './encoding';
import { derivePath } from './slip10';

const BTC_NETWORK: Record<NetworkMode, bitcoin.Network> = {
  mainnet: bitcoin.networks.bitcoin,
  testnet: bitcoin.networks.testnet,
  regtest: bitcoin.networks.regtest,
};
const BTC_HRP: Record<NetworkMode, string> = { mainnet: 'bc', testnet: 'tb', regtest: 'bcrt' };

export function btcAddressFromPubkey(pubkey: Uint8Array, mode: NetworkMode): string {
  if (pubkey.length !== 33) throw new Error('expected a compressed 33-byte public key');
  const { address } = bitcoin.payments.p2wpkh({ pubkey, network: BTC_NETWORK[mode] });
  if (!address) throw new Error('could not build a p2wpkh address');
  return address;
}

export function evmAddressFromPrivkey(privkey: Uint8Array): string {
  return privateKeyToAddress(`0x${bytesToHex(privkey)}` as `0x${string}`);
}

export function solAddressFromPrivkey(privkey: Uint8Array): string {
  return toBase58(ed25519.getPublicKey(privkey));
}

export function solPubkeyFromPrivkey(privkey: Uint8Array): Uint8Array {
  return ed25519.getPublicKey(privkey);
}

export function pubkeyFromPrivkey(privkey: Uint8Array): Uint8Array {
  return secp256k1.getPublicKey(privkey, true);
}

export interface DerivedKey {
  privateKey: Uint8Array;
  publicKey: Uint8Array;
  address: string;
  path: string;
}

export function deriveFromSeed(chain: ChainId, mode: NetworkMode, seed: Uint8Array): DerivedKey {
  const def = CHAIN_DEFS[chain];
  const path = def.path[mode];
  if (def.family === 'solana') {
    const node = derivePath(seed, path);
    const publicKey = solPubkeyFromPrivkey(node.privateKey);
    return { privateKey: node.privateKey, publicKey, address: toBase58(publicKey), path };
  }
  const hd = HDKey.fromMasterSeed(seed);
  const child = hd.derive(path);
  if (!child.privateKey) throw new Error('derivation produced no private key');
  const privateKey = child.privateKey;
  if (def.family === 'bitcoin') {
    const publicKey = pubkeyFromPrivkey(privateKey);
    return { privateKey, publicKey, address: btcAddressFromPubkey(publicKey, mode), path };
  }
  const publicKey = secp256k1.getPublicKey(privateKey, false);
  return { privateKey, publicKey, address: evmAddressFromPrivkey(privateKey), path };
}

/** Build an account from a raw private key (import path). */
export function accountFromPrivkey(chain: ChainId, mode: NetworkMode, privkey: Uint8Array): DerivedKey {
  if (privkey.length !== 32) throw new Error('private key must be 32 bytes');
  const def = CHAIN_DEFS[chain];
  const path = `imported:${chain}`;
  if (def.family === 'solana') {
    const publicKey = solPubkeyFromPrivkey(privkey);
    return { privateKey: privkey, publicKey, address: toBase58(publicKey), path };
  }
  const publicKey = pubkeyFromPrivkey(privkey);
  if (def.family === 'bitcoin') {
    return { privateKey: privkey, publicKey, address: btcAddressFromPubkey(publicKey, mode), path };
  }
  return { privateKey: privkey, publicKey, address: evmAddressFromPrivkey(privkey), path };
}

/** Decode a WIF private key (Bitcoin import convenience). */
export function decodeWif(wif: string): { privateKey: Uint8Array; mode: NetworkMode } {
  const payload = base58check(sha256).decode(wif);
  if (payload.length !== 34 || payload[33] !== 1) throw new Error('unsupported WIF (expected a compressed key)');
  const prefix = payload[0];
  if (prefix !== 0x80 && prefix !== 0xef) throw new Error('unsupported WIF version byte');
  return { privateKey: payload.slice(1, 33), mode: prefix === 0x80 ? 'mainnet' : 'testnet' };
}

export function toAccount(chain: ChainId, derived: DerivedKey, source: Account['source']): Account {
  return {
    chain,
    address: derived.address,
    path: derived.path,
    source,
    publicKeyHex: bytesToHex(derived.publicKey),
  };
}

export function normalizePrivkeyInput(input: string): Uint8Array {
  const hex = input.trim().replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error('private key must be 64 hex characters (32 bytes)');
  return hexToBytes(hex);
}

export { BTC_HRP, segwitAddress };
