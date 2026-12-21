export type ChainId = 'btc' | 'eth' | 'bnb' | 'pol' | 'sol';
export type ChainFamily = 'bitcoin' | 'evm' | 'solana';
export type NetworkMode = 'testnet' | 'mainnet' | 'regtest';

export interface Endpoint {
  /** Stable id, also the key used in status maps. */
  id: string;
  url: string;
  label?: string;
}

export interface ChainSettings {
  chain: ChainId;
  mode: NetworkMode;
  /** Ordered by priority: index 0 is tried first. */
  endpoints: Endpoint[];
  /** Blocks scanned backwards for ERC-20 transfer logs (EVM history). */
  logScanBlocks?: number;
}

export interface Settings {
  version: 1;
  chains: Record<ChainId, ChainSettings>;
  rpcLogEnabled: boolean;
  autoLockMinutes: number;
}

export type EndpointState = 'idle' | 'ok' | 'error' | 'timeout' | 'blocked';

export interface EndpointStatus {
  url: string;
  state: EndpointState;
  latencyMs?: number;
  error?: string;
  checkedAt?: number;
}

export type ConnectionState = 'unknown' | 'connecting' | 'online' | 'degraded' | 'offline';

export interface ChainStatus {
  chain: ChainId;
  state: ConnectionState;
  activeEndpoint?: string;
  /** Did the node report the chain/network we expect for this configuration? */
  chainCheck: 'unchecked' | 'ok' | 'mismatch';
  chainCheckDetail?: string;
  endpoints: EndpointStatus[];
  checkedAt?: number;
  height?: string;
}

export interface VaultPayload {
  v: 1;
  mnemonic?: string;
  /** Raw private keys imported per chain, hex without 0x. */
  imported?: Partial<Record<ChainId, string>>;
  createdAt: number;
  label?: string;
}

export interface VaultRecord {
  v: 1;
  kdf: { name: 'PBKDF2-SHA256'; iterations: number; salt: string };
  cipher: { name: 'AES-GCM'; iv: string };
  ct: string;
  createdAt: number;
  label?: string;
}

export interface Account {
  chain: ChainId;
  address: string;
  path: string;
  /** Where the key came from: the mnemonic or a raw imported key. */
  source: 'mnemonic' | 'imported';
  publicKeyHex: string;
}

export interface BalanceResult {
  chain: ChainId;
  address: string;
  /** Base units (satoshi, wei, lamports) as a decimal string. */
  baseUnits: string;
  formatted: string;
  endpoint: string;
  detail?: string;
}

export interface FeeEstimate {
  chain: ChainId;
  /** Base units to be paid in fees, decimal string. */
  feeBaseUnits: string;
  feeFormatted: string;
  /** Extra human-readable breakdown, e.g. gas limit and price. */
  breakdown: string[];
  /** Chain-specific data the signer needs, kept opaque to the UI. */
  params: Record<string, string>;
}

export interface PreparedTx {
  chain: ChainId;
  mode: NetworkMode;
  from: string;
  to: string;
  amountBaseUnits: string;
  amountFormatted: string;
  fee: FeeEstimate;
  /** Total spent including the fee. */
  totalBaseUnits: string;
  warnings: string[];
  params: Record<string, string>;
}

export interface SendResult {
  chain: ChainId;
  /** The hash computed locally from the signed bytes, not the one the node claims. */
  hash: string;
  endpoint: string;
  broadcastAt: number;
  /** Set when the node answered with a different hash than the one we computed. */
  nodeHash?: string;
  warning?: string;
}

export type HistoryKind = 'sent' | 'received' | 'contract' | 'other';

export interface HistoryItem {
  chain: ChainId;
  hash: string;
  kind: HistoryKind;
  counterparty?: string;
  amountBaseUnits?: string;
  feeBaseUnits?: string;
  at?: number;
  status: 'pending' | 'confirmed' | 'failed' | 'unknown';
  confirmations?: number;
  source: 'journal' | 'node';
  note?: string;
  /** Token transfers: the token contract, and its decimals and symbol when the node could read them. */
  token?: { address: string; decimals?: number; symbol?: string };
  /** Disambiguates several transfers inside one transaction. */
  logIndex?: string;
}

export interface RpcLogEntry {
  at: number;
  chain: ChainId;
  endpoint: string;
  method: string;
  durationMs: number;
  ok: boolean;
  error?: string;
  /** Redacted request params (never includes keys or signed payloads). */
  params?: string;
}
