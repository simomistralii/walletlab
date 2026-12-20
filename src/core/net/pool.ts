import type { ChainId, ChainStatus, Endpoint, EndpointStatus, RpcLogEntry } from '../types';
import { JsonRpcError, rpcCall, summarizeParams, TransportError } from './jsonrpc';

export class RpcUnavailableError extends Error {
  constructor(
    readonly chain: ChainId,
    readonly attempts: EndpointStatus[],
    readonly cause?: unknown,
  ) {
    super(
      `no configured ${chain} endpoint answered. ` +
        attempts.map((a) => `${a.url}: ${a.error ?? a.state}`).join(' | '),
    );
    this.name = 'RpcUnavailableError';
  }
}

export interface RpcPoolOptions {
  chain: ChainId;
  endpoints: Endpoint[];
  fetchImpl: typeof fetch;
  timeoutMs?: number;
  onLog?: (entry: RpcLogEntry) => void;
  onStatus?: (status: ChainStatus) => void;
  now?: () => number;
}

/**
 * Sequential fallback across the endpoints the user configured, in the order
 * the user set. The first endpoint that answers a request wins; the rest are
 * only tried when transport fails (timeout, HTTP error, unreachable).
 *
 * A JSON-RPC error is a *successful* answer from a reachable node (bad params,
 * method not found, insufficient funds). It is surfaced to the caller instead of
 * being retried on the next endpoint, because retrying it just repeats it.
 */
export class RpcPool {
  private statuses = new Map<string, EndpointStatus>();
  private activeEndpoint?: string;
  private lastChainCheck: ChainStatus['chainCheck'] = 'unchecked';
  private lastChainCheckDetail?: string;
  private lastCheckedAt?: number;

  constructor(private opts: RpcPoolOptions) {
    this.syncEndpoints();
  }

  get chain(): ChainId {
    return this.opts.chain;
  }

  private get now(): () => number {
    return this.opts.now ?? Date.now;
  }

  setEndpoints(endpoints: Endpoint[]): void {
    this.opts.endpoints = endpoints;
    this.syncEndpoints();
  }

  private syncEndpoints(): void {
    const keep = new Set(this.opts.endpoints.map((e) => e.url));
    for (const url of [...this.statuses.keys()]) if (!keep.has(url)) this.statuses.delete(url);
    for (const e of this.opts.endpoints) {
      if (!this.statuses.has(e.url)) this.statuses.set(e.url, { url: e.url, state: 'idle' });
    }
    if (this.activeEndpoint && !keep.has(this.activeEndpoint)) this.activeEndpoint = undefined;
  }

  markChainCheck(result: ChainStatus['chainCheck'], detail?: string): void {
    this.lastChainCheck = result;
    this.lastChainCheckDetail = detail;
    this.emit();
  }

  status(): ChainStatus {
    const endpoints = this.opts.endpoints.map(
      (e) => this.statuses.get(e.url) ?? { url: e.url, state: 'idle' as const },
    );
    const states = endpoints.map((e) => e.state);
    let state: ChainStatus['state'] = 'unknown';
    if (this.lastCheckedAt) {
      if (states.every((s) => s === 'error' || s === 'timeout' || s === 'blocked')) state = 'offline';
      else if (states.some((s) => s === 'ok')) {
        const firstOk = states.findIndex((s) => s === 'ok');
        state = firstOk === 0 ? 'online' : 'degraded';
      } else state = 'connecting';
    }
    return {
      chain: this.opts.chain,
      state,
      activeEndpoint: this.activeEndpoint,
      chainCheck: this.lastChainCheck,
      chainCheckDetail: this.lastChainCheckDetail,
      endpoints,
      checkedAt: this.lastCheckedAt,
    };
  }

  private emit(): void {
    this.opts.onStatus?.(this.status());
  }

  private log(entry: RpcLogEntry): void {
    this.opts.onLog?.(entry);
  }

  /** One request with fallback. Returns the result and the endpoint that served it. */
  async call<T>(method: string, params: unknown[] = [], callOpts: { timeoutMs?: number } = {}): Promise<{ result: T; endpoint: string }> {
    const attempts: EndpointStatus[] = [];
    const endpoints = this.opts.endpoints;
    if (endpoints.length === 0) throw new RpcUnavailableError(this.opts.chain, []);
    for (const endpoint of endpoints) {
      const started = this.now();
      try {
        const result = await rpcCall<T>({
          url: endpoint.url,
          method,
          params,
          timeoutMs: callOpts.timeoutMs ?? this.opts.timeoutMs ?? 10_000,
          fetchImpl: this.opts.fetchImpl,
        });
        const duration = this.now() - started;
        this.statuses.set(endpoint.url, { url: endpoint.url, state: 'ok', latencyMs: duration, checkedAt: this.now() });
        this.activeEndpoint = endpoint.url;
        this.lastCheckedAt = this.now();
        this.log({ at: this.now(), chain: this.opts.chain, endpoint: endpoint.url, method, durationMs: duration, ok: true, params: summarizeParams(method, params) });
        this.emit();
        return { result, endpoint: endpoint.url };
      } catch (err) {
        const duration = this.now() - started;
        if (err instanceof JsonRpcError) {
          this.statuses.set(endpoint.url, { url: endpoint.url, state: 'ok', latencyMs: duration, checkedAt: this.now() });
          this.activeEndpoint = endpoint.url;
          this.lastCheckedAt = this.now();
          this.log({ at: this.now(), chain: this.opts.chain, endpoint: endpoint.url, method, durationMs: duration, ok: false, error: `${err.code}: ${err.message}`, params: summarizeParams(method, params) });
          this.emit();
          throw err;
        }
        const kind = err instanceof TransportError ? err.kind : 'network';
        const message = (err as Error)?.message ?? String(err);
        const state = kind === 'timeout' ? 'timeout' : kind === 'blocked' ? 'blocked' : 'error';
        const status: EndpointStatus = { url: endpoint.url, state, latencyMs: duration, error: message, checkedAt: this.now() };
        this.statuses.set(endpoint.url, status);
        attempts.push(status);
        this.lastCheckedAt = this.now();
        this.log({ at: this.now(), chain: this.opts.chain, endpoint: endpoint.url, method, durationMs: duration, ok: false, error: message, params: summarizeParams(method, params) });
      }
    }
    this.emit();
    throw new RpcUnavailableError(this.opts.chain, attempts);
  }
}
