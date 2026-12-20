import type { ChainId, ChainSettings, FeeEstimate, HistoryItem, PreparedTx, SendResult } from '../types';
import type { RpcPool } from '../net/pool';

export interface SendRequest {
  to: string;
  amountBaseUnits: string;
}

export interface HealthResult {
  ok: boolean;
  height?: string;
  chainCheck: 'ok' | 'mismatch';
  detail: string;
}

export interface ChainAdapter {
  id: ChainId;
  health(pool: RpcPool, settings: ChainSettings): Promise<HealthResult>;
  balance(pool: RpcPool, settings: ChainSettings, address: string): Promise<{ baseUnits: string; detail?: string }>;
  prepare(pool: RpcPool, settings: ChainSettings, address: string, req: SendRequest): Promise<PreparedTx>;
  signAndBroadcast(pool: RpcPool, settings: ChainSettings, prepared: PreparedTx, privateKey: Uint8Array): Promise<SendResult>;
  history(pool: RpcPool, settings: ChainSettings, address: string, journal: HistoryItem[]): Promise<HistoryItem[]>;
}

export function hexToBigInt(hex: string): bigint {
  if (typeof hex !== 'string' || !/^0x[0-9a-fA-F]+$/.test(hex)) throw new Error(`expected a hex quantity, got ${String(hex).slice(0, 20)}`);
  return BigInt(hex);
}

export function toQuantity(value: bigint): `0x${string}` {
  return `0x${value.toString(16)}`;
}

/**
 * The hash of a transaction is a function of the bytes we signed, so we compute it
 * ourselves. A node that answers with another hash is either broken or lying; the
 * journal keeps the true one and the user is told.
 */
export function reconcileHash(
  chain: SendResult['chain'],
  localHash: string,
  nodeAnswer: unknown,
  endpoint: string,
  caseInsensitive: boolean,
): SendResult {
  const answer = typeof nodeAnswer === 'string' ? nodeAnswer : '';
  const same = caseInsensitive ? answer.toLowerCase() === localHash.toLowerCase() : answer === localHash;
  const result: SendResult = { chain, hash: localHash, endpoint, broadcastAt: Date.now() };
  if (!same) {
    result.nodeHash = answer;
    result.warning = `the node answered with a different transaction id (${answer.slice(0, 20) || 'nothing'}) than the one computed from the signed bytes; the wallet keeps its own (${localHash.slice(0, 20)}…). Treat this endpoint as unreliable.`;
  }
  return result;
}
