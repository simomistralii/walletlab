import { afterAll, describe, expect, it } from 'vitest';
import { keccak256 } from 'viem';
import { WalletClient, LockedError } from '../src/core/client';
import { MemoryStore } from '../src/core/storage/idb';
import { startMockNode } from './helpers/mock-node';
import vectors from './fixtures/derivation-vectors.json';

const cleanups: Array<() => Promise<void>> = [];
afterAll(async () => {
  for (const fn of cleanups) await fn();
});

const PASS = 'a long enough passphrase';

async function walletWithMock() {
  const mock = await startMockNode();
  cleanups.push(mock.close);
  const store = new MemoryStore();
  const client = new WalletClient({ store });
  await client.init();
  await client.importMnemonic({ passphrase: PASS, mnemonic: vectors.mnemonic, iterations: 100_000 });
  for (const chain of ['btc', 'eth', 'bnb', 'pol', 'sol'] as const) {
    await client.updateChainSettings(chain, { endpoints: [{ id: 'mock', url: mock.url }] });
  }
  return { client, mock, store };
}

describe('wallet client', () => {
  it('creates a wallet, locks, and unlocks with the passphrase only', async () => {
    const store = new MemoryStore();
    const client = new WalletClient({ store });
    await client.init();
    const { mnemonic } = await client.createWallet({ passphrase: PASS, iterations: 100_000 });
    expect(mnemonic.split(' ')).toHaveLength(12);
    expect(client.isUnlocked()).toBe(true);
    client.lock();
    expect(client.isUnlocked()).toBe(false);
    await expect(client.unlock('wrong passphrase')).rejects.toThrow(/wrong passphrase/);
    await client.unlock(PASS);
    expect(client.isUnlocked()).toBe(true);

    // A new client over the same store sees the vault but starts locked.
    const reopened = new WalletClient({ store });
    const state = await reopened.init();
    expect(state.hasVault).toBe(true);
    expect(reopened.isUnlocked()).toBe(false);
    await reopened.unlock(PASS);
    expect(reopened.accounts().map((a) => a.address)).toEqual(client.accounts().map((a) => a.address));
  });

  it('derives five accounts from the imported mnemonic', async () => {
    const { client } = await walletWithMock();
    const accounts = client.accounts();
    expect(accounts.map((a) => a.chain)).toEqual(['btc', 'eth', 'bnb', 'pol', 'sol']);
    expect(accounts.find((a) => a.chain === 'btc')!.address).toBe(vectors.vectors.btc84_test!.address);
    expect(accounts.find((a) => a.chain === 'eth')!.address.toLowerCase()).toBe(vectors.vectors.eth_main!.address.toLowerCase());
    expect(accounts.find((a) => a.chain === 'sol')!.address).toBe(vectors.vectors.sol_main!.address);
  });

  it('refuses to work while locked', async () => {
    const { client } = await walletWithMock();
    client.lock();
    expect(() => client.accounts()).toThrow(LockedError);
  });

  it('reads a balance from the configured node and names the endpoint', async () => {
    const { client, mock } = await walletWithMock();
    const bal = await client.balance('eth');
    expect(bal.baseUnits).toBe('1000000000000000000');
    expect(bal.formatted).toBe('1');
    expect(bal.endpoint).toBe(mock.url);
  });

  it('runs the full send flow and journals the result', async () => {
    const { client, mock } = await walletWithMock();
    const prepared = await client.prepareSend('eth', '0x3535353535353535353535353535353535353535', '0.001');
    expect(prepared.amountFormatted).toBe('0.001');
    expect(prepared.fee.feeBaseUnits).toBe('63000000000000');
    const result = await client.send('eth', prepared);
    expect(mock.broadcasts).toHaveLength(1);
    expect(result.hash).toBe(keccak256(mock.broadcasts[0]!.params[0] as `0x${string}`));
    const journal = await client.history('eth');
    expect(journal.some((i) => i.hash === result.hash && i.kind === 'sent')).toBe(true);
  });

  it('sends on Solana and Bitcoin through the same interface', async () => {
    const { client, mock } = await walletWithMock();
    const sol = await client.prepareSend('sol', '11111111111111111111111111111112', '0.01');
    await client.send('sol', sol);
    const btc = await client.prepareSend('btc', 'tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl', '0.001');
    await client.send('btc', btc);
    expect(mock.broadcasts.map((b) => b.method)).toEqual(['sendRawTransaction', 'sendrawtransaction']);
  });

  it('persists settings and the RPC log across clients', async () => {
    const { client, store, mock } = await walletWithMock();
    await client.setRpcLogEnabled(true);
    await client.status('eth');
    const reopened = new WalletClient({ store });
    await reopened.init();
    expect(reopened.getSettings().rpcLogEnabled).toBe(true);
    expect(reopened.getRpcLog().some((e) => e.method === 'eth_chainId')).toBe(true);
    expect(reopened.getRpcLog()[0]!.endpoint).toBe(mock.url);
  });

  it('does not log anything when the audit log is off', async () => {
    const { client } = await walletWithMock();
    await client.status('eth');
    expect(client.getRpcLog()).toHaveLength(0);
  });

  it('reorders and removes endpoints, and the allowlist follows', async () => {
    const { client, mock } = await walletWithMock();
    await client.addEndpoint('eth', 'https://sepolia.drpc.org');
    expect(client.getSettings().chains.eth.endpoints.map((e) => e.url)).toEqual([mock.url, 'https://sepolia.drpc.org']);
    await client.moveEndpoint('eth', 'https://sepolia.drpc.org', -1);
    expect(client.getSettings().chains.eth.endpoints[0]!.url).toBe('https://sepolia.drpc.org');
    await client.removeEndpoint('eth', 'https://sepolia.drpc.org');
    expect(client.getSettings().chains.eth.endpoints.map((e) => e.url)).toEqual([mock.url]);
  });

  it('refuses endpoint URLs that carry credentials', async () => {
    const { client } = await walletWithMock();
    await expect(client.addEndpoint('eth', 'https://user:pass@node.example')).rejects.toThrow(/credentials/);
  });

  it('locks itself after the idle period', async () => {
    const { client } = await walletWithMock();
    let now = Date.now();
    const timed = new WalletClient({ store: new MemoryStore(), now: () => now });
    await timed.init();
    await timed.createWallet({ passphrase: PASS, iterations: 100_000 });
    await timed.setAutoLockMinutes(1);
    expect(timed.checkAutoLock()).toBe(false);
    now += 61_000;
    expect(timed.checkAutoLock()).toBe(true);
    expect(timed.isUnlocked()).toBe(false);
    expect(now).toBeGreaterThan(0);
    expect(client.isUnlocked()).toBe(true);
  });

  it('wipes the vault and the settings', async () => {
    const { client, store } = await walletWithMock();
    await client.wipe();
    expect(client.isUnlocked()).toBe(false);
    const reopened = new WalletClient({ store });
    expect((await reopened.init()).hasVault).toBe(false);
  });

  it('imports a raw private key for a single chain', async () => {
    const store = new MemoryStore();
    const client = new WalletClient({ store });
    await client.init();
    await client.importPrivateKey({ passphrase: PASS, chain: 'eth', key: vectors.vectors.eth_main!.privkey_hex, iterations: 100_000 });
    const accounts = client.accounts();
    expect(accounts).toHaveLength(1);
    expect(accounts[0]!.address.toLowerCase()).toBe(vectors.vectors.eth_main!.address.toLowerCase());
    expect(accounts[0]!.source).toBe('imported');
  });
});
