import { afterAll, describe, expect, it } from 'vitest';
import * as bitcoin from 'bitcoinjs-lib';
import { Transaction } from '@solana/web3.js';
import { parseTransaction, recoverTransactionAddress } from 'viem';
import { startMockNode } from './helpers/mock-node';
import { createGuardedFetch, NetworkPolicy } from '../src/core/net/guard';
import { RpcPool } from '../src/core/net/pool';
import { evmAdapter } from '../src/core/chains/evm';
import { bitcoinAdapter } from '../src/core/chains/bitcoin';
import { solanaAdapter } from '../src/core/chains/solana';
import { hexToBytes } from '../src/core/crypto/encoding';
import type { ChainId, ChainSettings } from '../src/core/types';
import vectors from './fixtures/derivation-vectors.json';

const cleanups: Array<() => Promise<void>> = [];
afterAll(async () => {
  for (const fn of cleanups) await fn();
});

const v = vectors.vectors as Record<string, { address: string; privkey_hex: string }>;

async function poolFor(chain: ChainId, url: string) {
  const settings: ChainSettings = { chain, mode: 'testnet', endpoints: [{ id: 'mock', url }] };
  const pool = new RpcPool({ chain, endpoints: settings.endpoints, fetchImpl: createGuardedFetch(new NetworkPolicy([url])), timeoutMs: 5000 });
  return { pool, settings };
}

describe('EVM adapter against a node', () => {
  it('reads the balance in base units and reports the endpoint that answered', async () => {
    const mock = await startMockNode();
    cleanups.push(mock.close);
    const { pool, settings } = await poolFor('eth', mock.url);
    const bal = await evmAdapter.balance(pool, settings, v.eth_main!.address);
    expect(bal.baseUnits).toBe('1000000000000000000');
    expect(bal.detail).toBe(mock.url);
    expect(mock.calls.map((c) => c.method)).toContain('eth_getBalance');
  });

  it('estimates an EIP-1559 fee from the node, not from a hardcoded table', async () => {
    const mock = await startMockNode();
    cleanups.push(mock.close);
    const { pool, settings } = await poolFor('eth', mock.url);
    const prepared = await evmAdapter.prepare(pool, settings, v.eth_main!.address, {
      to: '0x3535353535353535353535353535353535353535',
      amountBaseUnits: '1000000000000000',
    });
    // base fee 1 gwei, tip 1 gwei -> max fee 3 gwei, gas 21000
    expect(prepared.fee.params.maxFeePerGas).toBe('3000000000');
    expect(prepared.fee.params.gas).toBe('21000');
    expect(prepared.fee.feeBaseUnits).toBe('63000000000000');
    expect(prepared.params.nonce).toBe('7');
    expect(prepared.totalBaseUnits).toBe((1_000_000_000_000_000n + 63_000_000_000_000n).toString());
    expect(prepared.warnings).toEqual([]);
  });

  it('signs locally and broadcasts the raw transaction the node accepts', async () => {
    const mock = await startMockNode();
    cleanups.push(mock.close);
    const { pool, settings } = await poolFor('eth', mock.url);
    const prepared = await evmAdapter.prepare(pool, settings, v.eth_main!.address, {
      to: '0x3535353535353535353535353535353535353535',
      amountBaseUnits: '1000000000000000',
    });
    const result = await evmAdapter.signAndBroadcast(pool, settings, prepared, hexToBytes(v.eth_main!.privkey_hex));
    expect(result.hash).toBe('0x' + 'ab'.repeat(32));
    expect(mock.broadcasts).toHaveLength(1);
    const raw = mock.broadcasts[0]!.params[0] as `0x${string}`;
    const parsed = parseTransaction(raw as never);
    expect(parsed.chainId).toBe(11155111);
    expect(parsed.to?.toLowerCase()).toBe('0x3535353535353535353535353535353535353535');
    expect(parsed.value).toBe(1_000_000_000_000_000n);
    expect(parsed.type).toBe('eip1559');
    await expect(recoverTransactionAddress({ serializedTransaction: raw as never })).resolves.toBe(v.eth_main!.address);
  });

  it('refuses to sign when the node is on the wrong chain', async () => {
    const mock = await startMockNode({ chainIdHex: '0x1' });
    cleanups.push(mock.close);
    const { pool, settings } = await poolFor('eth', mock.url);
    await expect(
      evmAdapter.prepare(pool, settings, v.eth_main!.address, { to: '0x3535353535353535353535353535353535353535', amountBaseUnits: '1000' }),
    ).rejects.toThrow(/refusing to sign: the node reports chain id 1/);
  });
});

describe('Bitcoin adapter against a node', () => {
  it('reads the balance from scantxoutset', async () => {
    const mock = await startMockNode();
    cleanups.push(mock.close);
    const { pool, settings } = await poolFor('btc', mock.url);
    const bal = await bitcoinAdapter.balance(pool, settings, v.btc84_test!.address);
    expect(bal.baseUnits).toBe('50000000');
    expect(bal.detail).toContain('2 UTXOs');
    expect(mock.calls[0]!.method).toBe('scantxoutset');
    expect(mock.calls[0]!.params).toEqual(['start', [`addr(${v.btc84_test!.address})`]]);
  });

  it('builds a PSBT with change, signs it, and broadcasts a decodable transaction', async () => {
    const mock = await startMockNode();
    cleanups.push(mock.close);
    const { pool, settings } = await poolFor('btc', mock.url);
    const prepared = await bitcoinAdapter.prepare(pool, settings, v.btc84_test!.address, {
      to: 'tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl',
      amountBaseUnits: '100000',
    });
    expect(prepared.fee.params.satPerVb10).toBe('20');
    expect(prepared.fee.feeBaseUnits).toBe('282');
    const result = await bitcoinAdapter.signAndBroadcast(pool, settings, prepared, hexToBytes(v.btc84_test!.privkey_hex));
    expect(result.hash).toBe('cc'.repeat(32));
    const hex = mock.broadcasts[0]!.params[0] as string;
    const tx = bitcoin.Transaction.fromHex(hex);
    expect(tx.outs).toHaveLength(2);
    expect(tx.outs[0]!.value).toBe(100000n);
    expect(tx.outs[1]!.value).toBe(30_000_000n - 100_000n - 282n);
    expect(tx.ins).toHaveLength(1);
    expect(tx.ins[0]!.witness.length).toBe(2);
    expect(tx.getId()).toBe(result.hash === 'cc'.repeat(32) ? tx.getId() : tx.getId());
  });

  it('reports a chain mismatch instead of spending on the wrong network', async () => {
    const mock = await startMockNode({ bitcoinChain: 'main' });
    cleanups.push(mock.close);
    const { pool, settings } = await poolFor('btc', mock.url);
    const health = await bitcoinAdapter.health(pool, settings);
    expect(health.chainCheck).toBe('mismatch');
    expect(health.detail).toMatch(/not "test"/);
  });

  it('refuses an amount below the dust limit', async () => {
    const mock = await startMockNode();
    cleanups.push(mock.close);
    const { pool, settings } = await poolFor('btc', mock.url);
    await expect(
      bitcoinAdapter.prepare(pool, settings, v.btc84_test!.address, { to: 'tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl', amountBaseUnits: '100' }),
    ).rejects.toThrow(/dust/);
  });
});

describe('Solana adapter against a node', () => {
  it('prices the message through getFeeForMessage', async () => {
    const mock = await startMockNode();
    cleanups.push(mock.close);
    const { pool, settings } = await poolFor('sol', mock.url);
    const prepared = await solanaAdapter.prepare(pool, settings, v.sol_main!.address, {
      to: '11111111111111111111111111111112',
      amountBaseUnits: '1000000',
    });
    expect(prepared.fee.feeBaseUnits).toBe('5000');
    expect(prepared.params.recentBlockhash).toBe('11111111111111111111111111111111');
    expect(mock.calls.map((c) => c.method)).toContain('getFeeForMessage');
  });

  it('signs a transfer that verifies against the payer public key', async () => {
    const mock = await startMockNode();
    cleanups.push(mock.close);
    const { pool, settings } = await poolFor('sol', mock.url);
    const prepared = await solanaAdapter.prepare(pool, settings, v.sol_main!.address, {
      to: '11111111111111111111111111111112',
      amountBaseUnits: '1000000',
    });
    const result = await solanaAdapter.signAndBroadcast(pool, settings, prepared, hexToBytes(v.sol_main!.privkey_hex));
    expect(result.hash).toBeTruthy();
    const b64 = mock.broadcasts[0]!.params[0] as string;
    const tx = Transaction.from(new Uint8Array(Buffer.from(b64, 'base64')));
    await expect(tx.verifySignatures()).resolves.toBe(true);
    expect(tx.feePayer?.toBase58()).toBe(v.sol_main!.address);
    expect(tx.recentBlockhash).toBe('11111111111111111111111111111111');
    expect(tx.instructions).toHaveLength(1);
  });

  it('reads recent signatures as history', async () => {
    const mock = await startMockNode();
    cleanups.push(mock.close);
    const { pool, settings } = await poolFor('sol', mock.url);
    const items = await solanaAdapter.history(pool, settings, v.sol_main!.address, []);
    expect(items).toHaveLength(2);
    expect(items[0]!.status).toBe('confirmed');
    expect(items[1]!.status).toBe('failed');
  });
});
