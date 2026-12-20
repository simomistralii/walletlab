import { Keypair, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import { bytesToBase64 } from '../crypto/encoding';

export interface SolanaTransferFields {
  to: string;
  lamports: bigint;
  recentBlockhash: string;
}

export async function buildSolanaTransfer(fields: SolanaTransferFields, privateKey: Uint8Array): Promise<Transaction> {
  // Number() past 2^53 would silently sign a different amount than the preview showed.
  if (fields.lamports <= 0n || fields.lamports > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('lamports out of range');
  const keypair = await Keypair.fromSeed(privateKey);
  const tx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: keypair.publicKey,
      toPubkey: new PublicKey(fields.to),
      lamports: Number(fields.lamports),
    }),
  );
  tx.feePayer = keypair.publicKey;
  tx.recentBlockhash = fields.recentBlockhash as unknown as typeof tx.recentBlockhash;
  return tx;
}

/** Compile the transfer into the message whose fee the node will price. */
export async function solanaMessageForFee(
  fields: SolanaTransferFields,
  privateKey: Uint8Array,
): Promise<{ base64: string; messageBytes: Uint8Array }> {
  const tx = await buildSolanaTransfer(fields, privateKey);
  const bytes = tx.compileMessage().serialize();
  return { base64: bytesToBase64(bytes), messageBytes: bytes };
}

/** Sign locally and return the wire transaction plus its base58 signature. */
export async function signSolanaTransfer(
  fields: SolanaTransferFields,
  privateKey: Uint8Array,
): Promise<{ raw: Uint8Array; base64: string; signature: string }> {
  const keypair = await Keypair.fromSeed(privateKey);
  const tx = await buildSolanaTransfer(fields, privateKey);
  await tx.sign(keypair);
  const raw = await tx.serialize();
  const signature = (tx.signature ?? new Uint8Array()) as Uint8Array;
  return { raw, base64: bytesToBase64(raw), signature: bs58(signature) };
}

function bs58(bytes: Uint8Array): string {
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = '';
  while (n > 0n) {
    out = alphabet[Number(n % 58n)]! + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = '1' + out;
  }
  return out;
}
