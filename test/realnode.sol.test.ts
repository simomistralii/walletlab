import { describe, expect, it } from 'vitest';
import { WalletClient } from '../src/core/client';
import { MemoryStore } from '../src/core/storage/idb';

/**
 * End-to-end against a real Solana node (solana-test-validator, or devnet).
 * Skipped unless SOL_RPC_URL is set.
 *
 *   solana-test-validator --reset --quiet &
 *   SOL_RPC_URL=http://127.0.0.1:8899 npx vitest run test/realnode.sol.test.ts
 */
const RPC_URL = process.env.SOL_RPC_URL;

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

describe.skipIf(!RPC_URL)('a real Solana node accepts what the wallet signs', () => {
  it('sends a transfer, and the node confirms it', async () => {
    const client = new WalletClient({ store: new MemoryStore() });
    await client.init();
    await client.createWallet({ passphrase: 'real node test passphrase', iterations: 100_000 });
    const account = client.accountFor('sol');
    await client.updateChainSettings('sol', { mode: 'testnet', endpoints: [{ id: 'real', url: RPC_URL! }] });
    await client.setRpcLogEnabled(true);

    // The validator needs a first slot before an airdrop can land in a block.
    for (let i = 0; i < 120; i++) {
      const slot = await rpc<number>('getSlot');
      if (slot > 0) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    await rpc('requestAirdrop', [account.address, 2_000_000_000]);
    let funded = 0;
    for (let i = 0; i < 120 && funded === 0; i++) {
      const bal = await rpc<{ value: number }>('getBalance', [account.address]);
      funded = bal.value;
      if (!funded) await new Promise((r) => setTimeout(r, 500));
    }
    expect(funded).toBeGreaterThan(0);

    const status = await client.status('sol');
    expect(status.chainCheck).toBe('ok');

    const before = await client.balance('sol');
    const prepared = await client.prepareSend('sol', '11111111111111111111111111111112', '0.01').catch((err) => {
      console.log('RPC_LOG ' + JSON.stringify(client.getRpcLog().map((e) => `${e.method} ok=${e.ok} ${e.error ?? ''}`)));
      throw err;
    });
    const result = await client.send('sol', prepared).catch((err) => {
      console.log('RPC_LOG ' + JSON.stringify(client.getRpcLog().map((e) => `${e.method} ok=${e.ok} ${e.error ?? ''}`)));
      throw err;
    });

    let confirmed: { confirmationStatus?: string; err: unknown; slot: number } | null = null;
    for (let i = 0; i < 60 && !confirmed; i++) {
      const s = await rpc<{ value: Array<{ confirmationStatus?: string; err: unknown; slot: number } | null> }>('getSignatureStatuses', [
        [result.hash],
        { searchTransactionHistory: true },
      ]);
      confirmed = s.value[0] ?? null;
      if (!confirmed) await new Promise((r) => setTimeout(r, 500));
    }
    expect(confirmed, 'the node never confirmed the signature').not.toBeNull();
    expect(confirmed!.err).toBeNull();
    // The balance moves only once the node applies the block, so give it a moment.
    let after = await client.balance('sol');
    for (let i = 0; i < 40 && after.baseUnits === before.baseUnits; i++) {
      await new Promise((r) => setTimeout(r, 500));
      after = await client.balance('sol');
    }

    console.log(
      'REAL_NODE_SOL ' +
        JSON.stringify({
          node: RPC_URL,
          from: account.address,
          to: prepared.to,
          signature: result.hash,
          confirmationStatus: confirmed!.confirmationStatus,
          slot: confirmed!.slot,
          feeLamports: prepared.fee.feeBaseUnits,
          balanceBefore: before.formatted,
          balanceAfter: after.formatted,
        }),
    );
  }, 90_000);
});
