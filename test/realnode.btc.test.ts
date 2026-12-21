import { describe, expect, it } from 'vitest';
import { WalletClient } from '../src/core/client';
import { MemoryStore } from '../src/core/storage/idb';

/**
 * End-to-end against a real Bitcoin Core node in regtest.
 *
 *   bitcoind -regtest -rpcuser=dev -rpcpassword=dev -rpcport=18443 -fallbackfee=0.0002 -txindex &
 *   node scripts/bitcoin-rpc-proxy.mjs 18332 18443 dev dev &
 *   BTC_RPC_URL=http://127.0.0.1:18332 npx vitest run test/realnode.btc.test.ts
 */
const RPC_URL = process.env.BTC_RPC_URL;

async function rpc<T>(method: string, params: unknown[] = []): Promise<T> {
  const res = await fetch(RPC_URL!, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: T; error?: { message: string } };
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result as T;
}

describe.skipIf(!RPC_URL)('a real Bitcoin Core node accepts what the wallet signs', () => {
  it('scans the UTXO set, signs a PSBT, broadcasts, and the node mines it', async () => {
    await rpc('createwallet', ['harness']).catch(() => undefined);
    const coreAddress = await rpc<string>('getnewaddress');
    await rpc('generatetoaddress', [101, coreAddress]);

    const client = new WalletClient({ store: new MemoryStore() });
    await client.init();
    await client.createWallet({ passphrase: 'real node test passphrase', iterations: 100_000 });
    await client.updateChainSettings('btc', { mode: 'regtest', endpoints: [{ id: 'real', url: RPC_URL! }] });
    const account = client.accountFor('btc');

    // Fund the wallet's own address from Core, then confirm.
    const fundingTxid = await rpc<string>('sendtoaddress', [account.address, 0.5]);
    await rpc('generatetoaddress', [1, coreAddress]);

    const status = await client.status('btc');
    expect(status.chainCheck).toBe('ok');

    const before = await client.balance('btc');
    expect(BigInt(before.baseUnits)).toBeGreaterThan(0n);

    const prepared = await client.prepareSend('btc', coreAddress, '0.1');
    const result = await client.send('btc', prepared);

    await rpc('generatetoaddress', [1, coreAddress]);
    const tx = await rpc<{ confirmations?: number; blockhash?: string }>('getrawtransaction', [result.hash, true]);
    expect(tx.confirmations ?? 0).toBeGreaterThan(0);

    const after = await client.balance('btc');
    console.log(
      'REAL_NODE_BTC ' +
        JSON.stringify({
          node: RPC_URL,
          chain: await rpc<string>('getblockchaininfo').then((b: unknown) => (b as { chain: string }).chain),
          from: account.address,
          to: prepared.to,
          fundingTxid,
          spendTxid: result.hash,
          confirmations: tx.confirmations,
          blockhash: tx.blockhash,
          feeSat: prepared.fee.feeBaseUnits,
          balanceBefore: before.formatted,
          balanceAfter: after.formatted,
        }),
    );
  }, 120_000);
});
