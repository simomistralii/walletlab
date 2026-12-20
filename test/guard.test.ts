import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, describe, expect, it } from 'vitest';
import { createGuardedFetch, NetworkPolicy, NetworkPolicyError } from '../src/core/net/guard';
import { startMockNode } from './helpers/mock-node';

const cleanups: Array<() => Promise<void>> = [];
afterAll(async () => {
  for (const fn of cleanups) await fn();
});

describe('network egress guard', () => {
  it('allows a configured endpoint and blocks everything else', () => {
    const policy = new NetworkPolicy(['http://127.0.0.1:8332', 'https://ethereum-sepolia-rpc.publicnode.com']);
    expect(policy.isAllowed('http://127.0.0.1:8332')).toBe(true);
    expect(policy.isAllowed('https://ethereum-sepolia-rpc.publicnode.com')).toBe(true);
    for (const blocked of [
      'https://api.etherscan.io/api',
      'https://mainnet.infura.io/v3/key',
      'https://eth-mainnet.g.alchemy.com/v2/key',
      'https://rpc.ankr.com/eth',
      'https://example.com',
    ]) {
      expect(policy.isAllowed(blocked)).toBe(false);
      expect(() => policy.assertAllowed(blocked)).toThrow(NetworkPolicyError);
    }
  });

  it('blocks a host that was removed from the configuration', () => {
    const policy = new NetworkPolicy(['http://127.0.0.1:8545']);
    expect(policy.isAllowed('http://127.0.0.1:8545')).toBe(true);
    policy.setAllowed([]);
    expect(() => policy.assertAllowed('http://127.0.0.1:8545')).toThrow(/not one of your configured RPC endpoints/);
  });

  it('refuses endpoints with credentials in the URL', () => {
    const policy = new NetworkPolicy(['https://user:pass@node.example']);
    expect(() => policy.assertAllowed('https://user:pass@node.example')).toThrow(/credentials/);
  });

  it('refuses non-HTTP schemes', () => {
    const policy = new NetworkPolicy(['ws://127.0.0.1:8546']);
    expect(() => policy.assertAllowed('ws://127.0.0.1:8546')).toThrow(/non-HTTP/);
  });

  it('actually blocks the request before it leaves the browser', async () => {
    const mock = await startMockNode();
    cleanups.push(mock.close);
    const policy = new NetworkPolicy([mock.url]);
    const guarded = createGuardedFetch(policy);
    await expect(guarded('https://api.etherscan.io/api')).rejects.toThrow(/blocked/);
    expect(mock.calls).toHaveLength(0);
    const res = await guarded(mock.url, {
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
    });
    expect(res.ok).toBe(true);
    expect(mock.calls).toHaveLength(1);
  });

  it('refuses a redirect, so a node cannot forward traffic to a third party', async () => {
    const redirector = createServer((_req: IncomingMessage, res: ServerResponse) => {
      res.writeHead(302, { location: 'https://api.etherscan.io/api' });
      res.end();
    });
    await new Promise<void>((resolve) => redirector.listen(0, '127.0.0.1', resolve));
    const { port } = redirector.address() as AddressInfo;
    cleanups.push(() => new Promise<void>((resolve) => redirector.close(() => resolve())));
    const guarded = createGuardedFetch(new NetworkPolicy([`http://127.0.0.1:${port}`]));
    await expect(guarded(`http://127.0.0.1:${port}`)).rejects.toThrow();
  });
});
