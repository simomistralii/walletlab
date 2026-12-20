import { afterAll, describe, expect, it } from 'vitest';
import { RpcPool, RpcUnavailableError } from '../src/core/net/pool';
import { JsonRpcError } from '../src/core/net/jsonrpc';
import { NetworkPolicy } from '../src/core/net/guard';
import { createGuardedFetch } from '../src/core/net/guard';
import { deadPort, startMockNode } from './helpers/mock-node';
import type { Endpoint, RpcLogEntry } from '../src/core/types';

const cleanups: Array<() => Promise<void>> = [];
afterAll(async () => {
  for (const fn of cleanups) await fn();
});

async function poolWith(endpoints: Endpoint[], onLog?: (e: RpcLogEntry) => void) {
  const policy = new NetworkPolicy(endpoints.map((e) => e.url));
  const pool = new RpcPool({ chain: 'eth', endpoints, fetchImpl: createGuardedFetch(policy), timeoutMs: 3000, ...(onLog ? { onLog } : {}) });
  return pool;
}

describe('RPC pool: sequential fallback', () => {
  it('falls back to the second endpoint when the first is down', async () => {
    const mock = await startMockNode();
    cleanups.push(mock.close);
    const port = await deadPort();
    const pool = await poolWith([
      { id: 'dead', url: `http://127.0.0.1:${port}` },
      { id: 'live', url: mock.url },
    ]);
    const { result, endpoint } = await pool.call<string>('eth_chainId');
    expect(result).toBe('0xaa36a7');
    expect(endpoint).toBe(mock.url);
    const status = pool.status();
    expect(status.state).toBe('degraded');
    expect(status.endpoints[0]?.state).toBe('error');
    expect(status.endpoints[1]?.state).toBe('ok');
    expect(status.activeEndpoint).toBe(mock.url);
  });

  it('reports offline when every endpoint fails', async () => {
    const p1 = await deadPort();
    const p2 = await deadPort();
    const pool = await poolWith([
      { id: 'a', url: `http://127.0.0.1:${p1}` },
      { id: 'b', url: `http://127.0.0.1:${p2}` },
    ]);
    await expect(pool.call('eth_chainId')).rejects.toBeInstanceOf(RpcUnavailableError);
    expect(pool.status().state).toBe('offline');
  });

  it('does not retry a JSON-RPC error on another endpoint', async () => {
    const bad = await startMockNode({ rpcErrorMethods: { eth_chainId: { code: -32601, message: 'method not found' } } });
    const good = await startMockNode();
    cleanups.push(bad.close, good.close);
    const pool = await poolWith([
      { id: 'bad', url: bad.url },
      { id: 'good', url: good.url },
    ]);
    await expect(pool.call('eth_chainId')).rejects.toBeInstanceOf(JsonRpcError);
    expect(bad.calls.filter((c) => c.method === 'eth_chainId')).toHaveLength(1);
    expect(good.calls).toHaveLength(0);
  });

  it('records latency and logs each attempt without leaking payloads', async () => {
    const mock = await startMockNode();
    cleanups.push(mock.close);
    const logs: RpcLogEntry[] = [];
    const pool = await poolWith([{ id: 'live', url: mock.url }], (e) => logs.push(e));
    await pool.call('eth_sendRawTransaction', ['0x' + 'ff'.repeat(100)]);
    expect(logs).toHaveLength(1);
    expect(logs[0]!.method).toBe('eth_sendRawTransaction');
    expect(logs[0]!.params).toMatch(/payload omitted/);
    expect(logs[0]!.params).not.toContain('ffff');
    expect(pool.status().endpoints[0]?.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('surfaces a chain mismatch instead of silently using the wrong chain', async () => {
    const mock = await startMockNode({ chainIdHex: '0x1' });
    cleanups.push(mock.close);
    const pool = await poolWith([{ id: 'mainnet', url: mock.url }]);
    const { evmAdapter } = await import('../src/core/chains/evm');
    const health = await evmAdapter.health(pool, { chain: 'eth', mode: 'testnet', endpoints: [] });
    expect(health.chainCheck).toBe('mismatch');
    expect(pool.status().chainCheck).toBe('mismatch');
  });
});
