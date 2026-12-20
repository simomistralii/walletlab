import * as bitcoin from 'bitcoinjs-lib';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import type { NetworkMode } from '../types';
import { derDecodeSignature } from './der';

export const BTC_NETWORK: Record<NetworkMode, bitcoin.Network> = {
  mainnet: bitcoin.networks.bitcoin,
  testnet: bitcoin.networks.testnet,
};

export interface BitcoinUtxo {
  txid: string;
  vout: number;
  /** satoshi */
  value: bigint;
  scriptPubKeyHex: string;
}

export interface BitcoinOutput {
  address: string;
  value: bigint;
}

export const DUST_LIMIT = 546n;

/** Virtual size estimate for a p2wpkh transaction, in vbytes. */
export function estimateVsize(inputCount: number, outputCount: number): number {
  return Math.ceil(10.5 + 68 * inputCount + 31 * outputCount);
}

/**
 * A bitcoinjs Signer backed by @noble/curves rather than a WebAssembly secp256k1
 * build: one audited curve implementation for the whole wallet, no wasm in the
 * page, and nothing that a strict Content-Security-Policy has to allow.
 */
function makeSigner(privateKey: Uint8Array, network: bitcoin.Network) {
  return {
    publicKey: secp256k1.getPublicKey(privateKey, true),
    network,
    sign(hash: Uint8Array): Uint8Array {
      // bitcoinjs v7 takes the 64-byte compact form and DER-encodes it itself.
      return secp256k1.sign(hash, privateKey, { lowS: true });
    },
  };
}

export function verifySignature(msghash: Uint8Array, pubkey: Uint8Array, signature: Uint8Array): boolean {
  try {
    const compact = signature.length === 64 ? signature : derDecodeSignature(signature);
    return secp256k1.verify(compact, msghash, pubkey, { lowS: true });
  } catch {
    return false;
  }
}

export function signBitcoinTransaction(opts: {
  utxos: BitcoinUtxo[];
  outputs: BitcoinOutput[];
  privateKey: Uint8Array;
  mode: NetworkMode;
}): { hex: string; txid: string; vsize: number; verified: boolean } {
  const { utxos, outputs, privateKey, mode } = opts;
  if (utxos.length === 0) throw new Error('no UTXOs to spend');
  if (outputs.length === 0) throw new Error('no outputs');
  const network = BTC_NETWORK[mode];
  const signer = makeSigner(privateKey, network);
  const payment = bitcoin.payments.p2wpkh({ pubkey: signer.publicKey, network });
  if (!payment.output) throw new Error('could not build the p2wpkh script');
  const psbt = new bitcoin.Psbt({ network });
  for (const utxo of utxos) {
    psbt.addInput({ hash: utxo.txid, index: utxo.vout, witnessUtxo: { script: payment.output, value: utxo.value } });
  }
  for (const out of outputs) {
    if (out.value <= 0n) throw new Error('output value must be positive');
    psbt.addOutput({ address: out.address, value: out.value });
  }
  psbt.signAllInputs(signer);

  // Verify every signature before finalising: a bad signature should fail here, not at the node.
  const verified = psbt.validateSignaturesOfAllInputs((pubkey, msghash, signature) => verifySignature(msghash, pubkey, signature));
  if (!verified) throw new Error('PSBT signature validation failed');

  psbt.finalizeAllInputs();
  const tx = psbt.extractTransaction();
  return { hex: tx.toHex(), txid: tx.getId(), vsize: tx.virtualSize(), verified };
}
