import { CHAIN_IDS, CHAIN_DEFS, defaultSettings } from './chains/defs';
import { adapterFor } from './chains';
import { accountFromPrivkey, deriveFromSeed, normalizePrivkeyInput, toAccount, decodeWif } from './crypto/derive';
import { assertValid, generate, toSeed, type WordCount } from './crypto/mnemonic';
import { decryptVault, encryptVault, type CreateVaultOptions } from './crypto/keystore';
import { createGuardedFetch, NetworkPolicy } from './net/guard';
import { RpcPool } from './net/pool';
import { MemoryStore, type KeyValueStore } from './storage/idb';
import type {
  Account,
  BalanceResult,
  ChainId,
  ChainSettings,
  ChainStatus,
  NetworkMode,
  HistoryItem,
  PreparedTx,
  RpcLogEntry,
  SendResult,
  Settings,
  VaultPayload,
  VaultRecord,
} from './types';
import { formatChainAmount, parseChainAmount } from './amounts';
import { bytesToHex } from './crypto/encoding';

const VAULT_KEY = 'current';
const SETTINGS_KEY = 'settings';
const JOURNAL_KEY = 'journal';
const LOG_KEY = 'log';
const MAX_LOG = 500;
const MAX_JOURNAL = 200;

export interface WalletClientOptions {
  store?: KeyValueStore;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export interface CreateResult {
  mnemonic: string;
  record: VaultRecord;
}

export class LockedError extends Error {
  constructor() {
    super('the wallet is locked');
    this.name = 'LockedError';
  }
}

/**
 * The wallet as the UI sees it: vault, settings, per-chain RPC pools and the
 * local journal. No secret leaves this object except as a signature.
 */
export class WalletClient {
  private store: KeyValueStore;
  private fetchImpl: typeof fetch;
  private now: () => number;
  private policy = new NetworkPolicy();
  private pools = new Map<ChainId, RpcPool>();
  private settings!: Settings;
  private payload?: VaultPayload;
  private vaultRecord?: VaultRecord;
  private rpcLog: RpcLogEntry[] = [];
  private lastActivity = 0;
  private listeners = new Set<() => void>();

  constructor(opts: WalletClientOptions = {}) {
    this.store = opts.store ?? new MemoryStore();
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.now = opts.now ?? Date.now;
  }

  async init(): Promise<{ hasVault: boolean; label?: string }> {
    this.vaultRecord = await this.store.get<VaultRecord>('vault', VAULT_KEY);
    const stored = await this.store.get<Settings>('settings', SETTINGS_KEY);
    this.settings = stored ? this.mergeSettings(stored) : { version: 1, chains: defaultSettings(), rpcLogEnabled: false, autoLockMinutes: 15 };
    this.rpcLog = (await this.store.get<RpcLogEntry[]>('rpclog', LOG_KEY)) ?? [];
    this.syncPolicy();
    return { hasVault: Boolean(this.vaultRecord), ...(this.vaultRecord?.label ? { label: this.vaultRecord.label } : {}) };
  }

  private mergeSettings(stored: Settings): Settings {
    const chains = defaultSettings();
    for (const id of CHAIN_IDS) {
      const s = stored.chains?.[id];
      if (!s) continue;
      chains[id] = {
        chain: id,
        mode: s.mode === 'mainnet' ? 'mainnet' : s.mode === 'regtest' ? 'regtest' : 'testnet',
        endpoints: Array.isArray(s.endpoints) ? s.endpoints.filter((e) => typeof e?.url === 'string') : chains[id].endpoints,
        logScanBlocks: typeof s.logScanBlocks === 'number' ? s.logScanBlocks : chains[id].logScanBlocks,
      };
    }
    return {
      version: 1,
      chains,
      rpcLogEnabled: Boolean(stored.rpcLogEnabled),
      autoLockMinutes: typeof stored.autoLockMinutes === 'number' ? stored.autoLockMinutes : 15,
    };
  }

  private syncPolicy(): void {
    const urls = CHAIN_IDS.flatMap((id) => this.settings.chains[id].endpoints.map((e) => e.url));
    this.policy.setAllowed(urls);
    for (const id of CHAIN_IDS) {
      const existing = this.pools.get(id);
      if (existing) existing.setEndpoints(this.settings.chains[id].endpoints);
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }

  pool(chain: ChainId): RpcPool {
    let pool = this.pools.get(chain);
    if (!pool) {
      pool = new RpcPool({
        chain,
        endpoints: this.settings.chains[chain].endpoints,
        fetchImpl: createGuardedFetch(this.policy, this.fetchImpl),
        onLog: (entry) => void this.recordLog(entry),
        onStatus: () => this.emit(),
        now: this.now,
      });
      this.pools.set(chain, pool);
    }
    return pool;
  }

  private async recordLog(entry: RpcLogEntry): Promise<void> {
    if (!this.settings.rpcLogEnabled) return;
    this.rpcLog = [entry, ...this.rpcLog].slice(0, MAX_LOG);
    await this.store.put('rpclog', LOG_KEY, this.rpcLog);
  }

  getRpcLog(): RpcLogEntry[] {
    return this.rpcLog;
  }

  async clearRpcLog(): Promise<void> {
    this.rpcLog = [];
    await this.store.put('rpclog', LOG_KEY, this.rpcLog);
  }

  getSettings(): Settings {
    return this.settings;
  }

  isUnlocked(): boolean {
    return Boolean(this.payload);
  }

  vaultLabel(): string | undefined {
    return this.vaultRecord?.label;
  }

  async createWallet(opts: { passphrase: string; wordCount?: WordCount; label?: string; iterations?: number }): Promise<CreateResult> {
    const mnemonic = generate(opts.wordCount ?? 12);
    const payload: VaultPayload = { v: 1, mnemonic, createdAt: this.now(), ...(opts.label ? { label: opts.label } : {}) };
    const record = await encryptVault(payload, this.buildCreateOptions(opts));
    await this.store.put('vault', VAULT_KEY, record);
    this.vaultRecord = record;
    this.payload = payload;
    this.touch();
    this.emit();
    return { mnemonic, record };
  }

  async importMnemonic(opts: { passphrase: string; mnemonic: string; label?: string; iterations?: number }): Promise<void> {
    const mnemonic = assertValid(opts.mnemonic);
    const payload: VaultPayload = { v: 1, mnemonic, createdAt: this.now(), ...(opts.label ? { label: opts.label } : {}) };
    const record = await encryptVault(payload, this.buildCreateOptions(opts));
    await this.store.put('vault', VAULT_KEY, record);
    this.vaultRecord = record;
    this.payload = payload;
    this.touch();
    this.emit();
  }

  async importPrivateKey(opts: { passphrase: string; chain: ChainId; key: string; label?: string; iterations?: number }): Promise<void> {
    let keyHex: string;
    let chain = opts.chain;
    if (chain === 'btc' && !/^[0-9a-fA-F]{64}$/.test(opts.key.trim().replace(/^0x/i, ''))) {
      const decoded = decodeWif(opts.key.trim());
      const mode = this.settings.chains.btc.mode;
      if (decoded.mode !== mode) {
        throw new Error(`this WIF key is for Bitcoin ${decoded.mode}, but the wallet is set to ${mode}; switch the network in settings first`);
      }
      keyHex = bytesToHex(decoded.privateKey);
    } else {
      keyHex = bytesToHex(normalizePrivkeyInput(opts.key));
    }
    // Prove the key is usable before it is stored.
    accountFromPrivkey(chain, this.settings.chains[chain].mode, normalizePrivkeyInput(keyHex));
    const payload: VaultPayload = { v: 1, imported: { [chain]: keyHex }, createdAt: this.now(), ...(opts.label ? { label: opts.label } : {}) };
    const record = await encryptVault(payload, this.buildCreateOptions(opts));
    await this.store.put('vault', VAULT_KEY, record);
    this.vaultRecord = record;
    this.payload = payload;
    this.touch();
    this.emit();
  }

  private buildCreateOptions(opts: { passphrase: string; label?: string; iterations?: number }): CreateVaultOptions {
    return { passphrase: opts.passphrase, ...(opts.label ? { label: opts.label } : {}), ...(opts.iterations ? { iterations: opts.iterations } : {}) };
  }

  async unlock(passphrase: string): Promise<void> {
    if (!this.vaultRecord) throw new Error('there is no wallet on this device yet');
    this.payload = await decryptVault(this.vaultRecord, passphrase);
    this.touch();
    this.emit();
  }

  lock(): void {
    this.payload = undefined;
    this.emit();
  }

  touch(): void {
    this.lastActivity = this.now();
  }

  /** Lock automatically after the configured idle period. */
  checkAutoLock(): boolean {
    if (!this.payload) return false;
    const limit = this.settings.autoLockMinutes * 60_000;
    if (limit > 0 && this.now() - this.lastActivity > limit) {
      this.lock();
      return true;
    }
    return false;
  }

  async wipe(): Promise<void> {
    this.payload = undefined;
    this.vaultRecord = undefined;
    for (const store of ['vault', 'settings', 'journal', 'rpclog']) await this.store.clear(store);
    this.rpcLog = [];
    this.settings = { version: 1, chains: defaultSettings(), rpcLogEnabled: false, autoLockMinutes: 15 };
    this.syncPolicy();
    this.emit();
  }

  private requirePayload(): VaultPayload {
    if (!this.payload) throw new LockedError();
    return this.payload;
  }

  accounts(): Account[] {
    const payload = this.requirePayload();
    const out: Account[] = [];
    for (const chain of CHAIN_IDS) {
      const mode = this.settings.chains[chain].mode;
      const imported = payload.imported?.[chain];
      if (imported) {
        out.push(toAccount(chain, accountFromPrivkey(chain, mode, normalizePrivkeyInput(imported)), 'imported'));
      } else if (payload.mnemonic) {
        out.push(toAccount(chain, deriveFromSeed(chain, mode, toSeed(payload.mnemonic)), 'mnemonic'));
      }
    }
    return out;
  }

  accountFor(chain: ChainId): Account {
    const account = this.accounts().find((a) => a.chain === chain);
    if (!account) throw new Error(`this wallet holds no key for ${CHAIN_DEFS[chain].name}`);
    return account;
  }

  privateKeyFor(chain: ChainId): Uint8Array {
    const payload = this.requirePayload();
    const mode = this.settings.chains[chain].mode;
    const imported = payload.imported?.[chain];
    if (imported) return normalizePrivkeyInput(imported);
    if (!payload.mnemonic) throw new Error(`no key for ${chain}`);
    return deriveFromSeed(chain, mode, toSeed(payload.mnemonic)).privateKey;
  }

  async updateChainSettings(chain: ChainId, patch: Partial<ChainSettings>): Promise<void> {
    this.settings.chains[chain] = {
      ...this.settings.chains[chain],
      ...patch,
      chain,
    };
    this.syncPolicy();
    await this.store.put('settings', SETTINGS_KEY, this.settings);
    this.emit();
  }

  async setMode(chain: ChainId, mode: NetworkMode): Promise<void> {
    const presets = CHAIN_DEFS[chain].presets[mode].map((e) => ({ ...e }));
    await this.updateChainSettings(chain, { mode, endpoints: presets });
  }

  async addEndpoint(chain: ChainId, url: string, label?: string): Promise<void> {
    const trimmed = url.trim();
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('endpoints must be http or https');
    if (parsed.username || parsed.password) throw new Error('do not put credentials in the URL: use a node that accepts your IP, or a local proxy');
    const endpoints = [...this.settings.chains[chain].endpoints];
    if (endpoints.some((e) => e.url === trimmed)) throw new Error('that endpoint is already in the list');
    endpoints.push({ id: `custom-${this.now()}`, url: trimmed, ...(label ? { label } : {}) });
    await this.updateChainSettings(chain, { endpoints });
  }

  async removeEndpoint(chain: ChainId, url: string): Promise<void> {
    await this.updateChainSettings(chain, { endpoints: this.settings.chains[chain].endpoints.filter((e) => e.url !== url) });
  }

  async moveEndpoint(chain: ChainId, url: string, direction: -1 | 1): Promise<void> {
    const endpoints = [...this.settings.chains[chain].endpoints];
    const index = endpoints.findIndex((e) => e.url === url);
    const next = index + direction;
    if (index < 0 || next < 0 || next >= endpoints.length) return;
    const [item] = endpoints.splice(index, 1);
    endpoints.splice(next, 0, item!);
    await this.updateChainSettings(chain, { endpoints });
  }

  async setRpcLogEnabled(enabled: boolean): Promise<void> {
    this.settings = { ...this.settings, rpcLogEnabled: enabled };
    await this.store.put('settings', SETTINGS_KEY, this.settings);
    this.emit();
  }

  async setAutoLockMinutes(minutes: number): Promise<void> {
    this.settings = { ...this.settings, autoLockMinutes: Math.max(0, Math.round(minutes)) };
    await this.store.put('settings', SETTINGS_KEY, this.settings);
    this.emit();
  }

  async status(chain: ChainId): Promise<ChainStatus> {
    const pool = this.pool(chain);
    try {
      await adapterFor(chain).health(pool, this.settings.chains[chain]);
    } catch {
      // health() already recorded the failure in the pool; the status below carries it.
    }
    return pool.status();
  }

  async balance(chain: ChainId): Promise<BalanceResult> {
    const account = this.accountFor(chain);
    const pool = this.pool(chain);
    const { result, endpoint } = await (async () => {
      const adapter = adapterFor(chain);
      const raw = await adapter.balance(pool, this.settings.chains[chain], account.address);
      return { result: raw, endpoint: pool.status().activeEndpoint ?? this.settings.chains[chain].endpoints[0]?.url ?? '' };
    })();
    return {
      chain,
      address: account.address,
      baseUnits: result.baseUnits,
      formatted: formatChainAmount(result.baseUnits, chain),
      endpoint,
      ...(result.detail ? { detail: result.detail } : {}),
    };
  }

  async prepareSend(chain: ChainId, to: string, amount: string): Promise<PreparedTx> {
    const account = this.accountFor(chain);
    const baseUnits = parseChainAmount(amount, chain).toString();
    const prepared = await adapterFor(chain).prepare(this.pool(chain), this.settings.chains[chain], account.address, { to, amountBaseUnits: baseUnits });
    this.touch();
    return prepared;
  }

  async send(chain: ChainId, prepared: PreparedTx): Promise<SendResult> {
    if (prepared.chain !== chain) throw new Error('prepared transaction is for another chain');
    const account = this.accountFor(chain);
    if (prepared.from !== account.address || prepared.mode !== this.settings.chains[chain].mode) {
      throw new Error('this preview was built for another account or network; estimate the fee again');
    }
    const result = await adapterFor(chain).signAndBroadcast(this.pool(chain), this.settings.chains[chain], prepared, this.privateKeyFor(chain));
    await this.appendJournal({
      chain,
      hash: result.hash,
      ...(result.warning ? { note: result.warning } : {}),
      kind: 'sent',
      counterparty: prepared.to,
      amountBaseUnits: prepared.amountBaseUnits,
      feeBaseUnits: prepared.fee.feeBaseUnits,
      at: result.broadcastAt,
      status: 'pending',
      source: 'journal',
    });
    this.touch();
    this.emit();
    return result;
  }

  async journal(): Promise<HistoryItem[]> {
    return (await this.store.get<HistoryItem[]>('journal', JOURNAL_KEY)) ?? [];
  }

  private async appendJournal(item: HistoryItem): Promise<void> {
    const existing = await this.journal();
    const next = [item, ...existing].slice(0, MAX_JOURNAL);
    await this.store.put('journal', JOURNAL_KEY, next);
  }

  async history(chain: ChainId): Promise<HistoryItem[]> {
    const account = this.accountFor(chain);
    const all = await this.journal();
    const forChain = all.filter((i) => i.chain === chain);
    try {
      return await adapterFor(chain).history(this.pool(chain), this.settings.chains[chain], account.address, forChain);
    } catch (err) {
      // A node that cannot answer history should not hide what this device sent.
      return forChain.map((i) => ({ ...i, note: `${i.note ?? ''} (node history unavailable: ${(err as Error).message})`.trim() }));
    }
  }
}
