import { NetworkPolicyError } from './guard';

export class JsonRpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
    this.name = 'JsonRpcError';
  }
}

export type TransportFailure = 'timeout' | 'http' | 'network' | 'blocked' | 'parse';

export class TransportError extends Error {
  constructor(
    readonly kind: TransportFailure,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'TransportError';
  }
}

export interface RpcCallOptions {
  url: string;
  method: string;
  params?: unknown[];
  timeoutMs?: number;
  fetchImpl: typeof fetch;
  id?: number;
}

let nextId = 1;

/** Never log a raw signed transaction or a full block of parameters. */
export function summarizeParams(method: string, params: unknown[]): string {
  if (method === 'eth_sendRawTransaction' || method === 'sendrawtransaction' || method === 'sendRawTransaction') {
    const first = params[0];
    const len = typeof first === 'string' ? first.length : Array.isArray(first) ? first.length : 0;
    return `[payload omitted, ${len} units]`;
  }
  try {
    const s = JSON.stringify(params);
    return s.length > 240 ? `${s.slice(0, 240)}…` : s;
  } catch {
    return '[unserializable params]';
  }
}

export async function rpcCall<T = unknown>(opts: RpcCallOptions): Promise<T> {
  const { url, method, params = [], timeoutMs = 10_000, fetchImpl, id = nextId++ } = opts;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      redirect: 'error',
      credentials: 'omit',
      timeoutMs,
    } as RequestInit);
  } catch (err) {
    if (err instanceof NetworkPolicyError) throw new TransportError('blocked', err.message);
    const e = err as Error & { name?: string };
    if (e?.name === 'AbortError' || /timeout|aborted/i.test(e?.message ?? '')) {
      throw new TransportError('timeout', `${method} timed out after ${timeoutMs}ms`);
    }
    throw new TransportError('network', `${method} failed to reach ${url}: ${e?.message ?? String(err)}`);
  }
  if (!res.ok) {
    // Bitcoin Core (and some EVM nodes) answer JSON-RPC errors with HTTP 500 and a
    // proper error body. Keep that message: "HTTP 500" alone tells the user nothing.
    let detail: { error?: { code?: number; message?: string; data?: unknown } } | undefined;
    try {
      detail = (await res.json()) as { error?: { code?: number; message?: string; data?: unknown } };
    } catch {
      detail = undefined;
    }
    if (detail?.error) throw new JsonRpcError(Number(detail.error.code ?? 0), String(detail.error.message ?? 'JSON-RPC error'), detail.error.data);
    throw new TransportError('http', `${method} returned HTTP ${res.status}`, res.status);
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new TransportError('parse', `${method} returned a body that is not JSON`);
  }
  const payload = body as { result?: T; error?: { code?: number; message?: string; data?: unknown } };
  if (payload?.error) {
    throw new JsonRpcError(Number(payload.error.code ?? 0), String(payload.error.message ?? 'JSON-RPC error'), payload.error.data);
  }
  if (!('result' in (payload ?? {}))) throw new TransportError('parse', `${method} returned no result and no error`);
  return payload.result as T;
}
