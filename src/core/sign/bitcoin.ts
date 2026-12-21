import * as bitcoin from 'bitcoinjs-lib';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import type { NetworkMode } from '../types';
import { derDecodeSignature } from './der';

export const BTC_NETWORK: Record<NetworkMode, bitcoin.Network> = {
  mainnet: bitcoin.networks.bitcoin,
  testnet: bitcoin.networks.testnet,
  regtest: bitcoin.networks.regtest,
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

/** Virtual size of one output paying to this address: 31 for p2wpkh, 32 for p2sh, 34 for p2pkh. */
export function outputVbytes(address: string): number {
  if (/^(bc|tb)1/i.test(address)) return 31;
  try {
    const { version } = bitcoin.address.fromBase58Check(address);
    return version === 0x05 || version === 0xc4 ? 32 : 34;
  } catch {
    return 34; // unknown: assume the largest supported output so the fee is never under-estimated
  }
}

/**
 * Virtual size estimate for a transaction spending p2wpkh inputs, in vbytes.
 * Every output is counted as p2wpkh (31 vB) except the first, which can be given
 * its real size: a p2pkh destination is 34 vB, a p2sh one 32 vB.
 */
export function estimateVsize(inputCount: number, outputCount: number, firstOutputVbytes = 31): number {
  return Math.ceil(10.5 + 68 * inputCount + 31 * (outputCount - 1) + firstOutputVbytes);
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
      // prehash must be false: the sighash is already a digest, and noble v2 would
      // otherwise SHA-256 it a second time (a signature that verifies against noble
      // and is rejected by Bitcoin Core).
      return secp256k1.sign(hash, privateKey, { lowS: true, prehash: false });
    },
  };
}

export function verifySignature(msghash: Uint8Array, pubkey: Uint8Array, signature: Uint8Array): boolean {
  try {
    const compact = signature.length === 64 ? signature : derDecodeSignature(signature);
    return secp256k1.verify(compact, msghash, pubkey, { lowS: true, prehash: false });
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
  const ownScript = Buffer.from(payment.output).toString('hex');
  const psbt = new bitcoin.Psbt({ network });
  for (const utxo of utxos) {
    // The witness UTXO below is our own script; if the node reported a coin locked to
    // anything else, signing it would produce an invalid transaction at best.
    if (utxo.scriptPubKeyHex && utxo.scriptPubKeyHex.toLowerCase() !== ownScript) {
      throw new Error(`UTXO ${utxo.txid}:${utxo.vout} is not locked to this key's p2wpkh script; refusing to sign it`);
    }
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
