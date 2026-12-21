import { afterAll, describe, expect, it } from 'vitest';
import { startMockNode } from './helpers/mock-node';
import { createGuardedFetch, NetworkPolicy } from '../src/core/net/guard';
import { RpcPool } from '../src/core/net/pool';
import { solanaAdapter } from '../src/core/chains/solana';
import { hexToBytes } from '../src/core/crypto/encoding';
import type { ChainSettings } from '../src/core/types';
import vectors from './fixtures/derivation-vectors.json';

const cleanups: Array<() => Promise<void>> = [];
afterAll(async () => {
  for (const fn of cleanups) await fn();
});

const v = vectors.vectors as Record<string, { address: string; privkey_hex: string }>;

async function poolFor(url: string) {
  const settings: ChainSettings = { chain: 'sol', mode: 'testnet', endpoints: [{ id: 'mock', url }] };
  const pool = new RpcPool({ chain: 'sol', endpoints: settings.endpoints, fetchImpl: createGuardedFetch(new NetworkPolicy([url])), timeoutMs: 5000 });
  return { pool, settings };
}

describe('Solana broadcast method names', () => {
  it('uses sendTransaction, which is what current agave nodes expose', async () => {
    const mock = await startMockNode();
    cleanups.push(mock.close);
    const { pool, settings } = await poolFor(mock.url);
    const prepared = await solanaAdapter.prepare(pool, settings, v.sol_main!.address, { to: '11111111111111111111111111111112', amountBaseUnits: '1000' });
    await solanaAdapter.signAndBroadcast(pool, settings, prepared, hexToBytes(v.sol_main!.privkey_hex));
    expect(mock.broadcasts[0]!.method).toBe('sendTransaction');
  });

  it('falls back to sendRawTransaction on a node that only knows the old name', async () => {
    const mock = await startMockNode({ rpcErrorMethods: { sendTransaction: { code: -32601, message: 'Method not found' } } });
    cleanups.push(mock.close);
    const { pool, settings } = await poolFor(mock.url);
    const prepared = await solanaAdapter.prepare(pool, settings, v.sol_main!.address, { to: '11111111111111111111111111111112', amountBaseUnits: '1000' });
    await solanaAdapter.signAndBroadcast(pool, settings, prepared, hexToBytes(v.sol_main!.privkey_hex));
    expect(mock.broadcasts[0]!.method).toBe('sendRawTransaction');
  });

  it('does not retry another method on an unrelated error', async () => {
    const mock = await startMockNode({
      rpcErrorMethods: { sendTransaction: { code: -32002, message: 'Transaction simulation failed' } },
    });
    cleanups.push(mock.close);
    const { pool, settings } = await poolFor(mock.url);
    const prepared = await solanaAdapter.prepare(pool, settings, v.sol_main!.address, { to: '11111111111111111111111111111112', amountBaseUnits: '1000' });
    await expect(solanaAdapter.signAndBroadcast(pool, settings, prepared, hexToBytes(v.sol_main!.privkey_hex))).rejects.toThrow(/simulation failed/);
    expect(mock.broadcasts).toHaveLength(0);
  });
});
