import { describe, expect, it } from 'vitest';
import { WalletClient } from '../src/core/client';
import { MemoryStore } from '../src/core/storage/idb';

/**
 * End-to-end against a real EVM node (Anvil, or any node that accepts our raw
 * transaction). Skipped unless RPC_URL is set, so `npm test` stays hermetic.
 *
 *   anvil --chain-id 11155111 --port 8545 &
 *   RPC_URL=http://127.0.0.1:8545 npx vitest run test/realnode.evm.test.ts
 */
const RPC_URL = process.env.RPC_URL;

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

describe.skipIf(!RPC_URL)('a real EVM node accepts what the wallet signs', () => {
  it('sends, mines, and the receipt shows the transfer', async () => {
    const chainIdHex = await rpc<string>('eth_chainId');
    const client = new WalletClient({ store: new MemoryStore() });
    await client.init();
    await client.createWallet({ passphrase: 'real node test passphrase', iterations: 100_000 });
    const account = client.accountFor('eth');
    await client.updateChainSettings('eth', { mode: 'testnet', endpoints: [{ id: 'real', url: RPC_URL! }] });

    // Fund the freshly derived address from the node itself.
    await rpc('anvil_setBalance', [account.address, '0xde0b6b3a7640000']);
    const status = await client.status('eth');
    expect(status.chainCheck).toBe('ok');

    const before = await client.balance('eth');
    const prepared = await client.prepareSend('eth', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', '0.01');
    const result = await client.send('eth', prepared);

    let receipt: { status: string; blockNumber: string; gasUsed: string } | null = null;
    for (let i = 0; i < 40 && !receipt; i++) {
      receipt = await rpc('eth_getTransactionReceipt', [result.hash]);
      if (!receipt) await new Promise((r) => setTimeout(r, 250));
    }
    expect(receipt, 'the node never produced a receipt').not.toBeNull();
    expect(receipt!.status).toBe('0x1');
    const after = await client.balance('eth');

    console.log(
      'REAL_NODE_EVM ' +
        JSON.stringify({
          chainIdHex,
          node: RPC_URL,
          from: account.address,
          to: prepared.to,
          hash: result.hash,
          minedInBlock: Number(receipt!.blockNumber),
          gasUsed: Number(receipt!.gasUsed),
          feePaidWei: prepared.fee.feeBaseUnits,
          balanceBefore: before.formatted,
          balanceAfter: after.formatted,
        }),
    );
  }, 60_000);
});
