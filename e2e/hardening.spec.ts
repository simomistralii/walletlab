import { expect, test } from '@playwright/test';
import { keccak256 } from 'viem';
import { startMockNode, type MockNode, type MockNodeOptions } from '../test/helpers/mock-node';
import { createWallet, useMockNode } from './helpers';
import { CHAIN_DEFS } from '../src/core/chains/defs';

// What a user would try, and what a hostile or misconfigured node would do, in the real
// production build in a real browser. Each flow starts from an empty browser profile.

const PASS = 'hardening passphrase 123';
const MAINNET_GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const nodes: MockNode[] = [];

async function node(opts: MockNodeOptions = {}): Promise<MockNode> {
  const n = await startMockNode(opts);
  nodes.push(n);
  return n;
}

test.afterEach(async () => {
  while (nodes.length) await nodes.pop()!.close();
});

test('the vault the app writes uses the documented 600,000-iteration KDF', async ({ page }) => {
  await createWallet(page, PASS);
  await expect(page.getByTestId('card-btc')).toBeVisible();
  const record = await page.evaluate(async () => {
    const db: IDBDatabase = await new Promise((resolve, reject) => {
      const req = indexedDB.open('walletlab', 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const value = await new Promise<unknown>((resolve, reject) => {
      const r = db.transaction('vault', 'readonly').objectStore('vault').get('current');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    db.close();
    return value as { kdf: { name: string; iterations: number }; cipher: { name: string }; ct: string };
  });
  expect(record.kdf).toMatchObject({ name: 'PBKDF2-SHA256', iterations: 600_000 });
  expect(record.cipher.name).toBe('AES-GCM');
  // Nothing readable is stored next to the ciphertext.
  expect(JSON.stringify(record)).not.toMatch(/abandon|mnemonic|0x[0-9a-f]{40}|tb1q/i);
});

test('every request the page makes goes to the app itself or to a configured node', async ({ page, baseURL }) => {
  const n = await node();
  const seen: Array<{ url: string; phase: 'presets' | 'own node' }> = [];
  // The first page load runs on the presets; the reload in useMockNode switches to the user's node.
  let loads = 0;
  page.on('load', () => loads++);
  page.on('request', (req) => {
    if (/^https?:/.test(req.url())) seen.push({ url: req.url(), phase: loads >= 2 ? 'own node' : 'presets' });
  });
  // A new wallet starts on the documented testnet presets, which are its configured endpoints.
  await createWallet(page, PASS);
  await expect(page.getByTestId('card-btc')).toBeVisible();
  await useMockNode(page, n.url, PASS);
  await expect(page.getByTestId('balance-eth')).toContainText('1', { timeout: 20_000 });
  await page.getByTestId('card-eth').getByRole('button', { name: 'Send' }).click();
  await page.getByLabel('To').fill('0x3535353535353535353535353535353535353535');
  await page.getByLabel(/Amount \(ETH\)/).fill('0.001');
  await page.getByRole('button', { name: 'Estimate fee' }).click();
  await page.getByRole('button', { name: 'Sign locally and broadcast' }).click();
  await expect(page.getByTestId('sent')).toBeVisible();
  await page.getByRole('button', { name: 'history' }).click();
  await page.getByRole('button', { name: 'settings' }).click();

  const app = new URL(baseURL!).origin;
  const presets = new Set(
    Object.values(CHAIN_DEFS).flatMap((def) => def.presets.testnet.map((e) => new URL(e.url).origin)),
  );
  const outside = seen.filter(({ url, phase: p }) => {
    const origin = new URL(url).origin;
    if (origin === app) return false;
    return p === 'presets' ? !presets.has(origin) : origin !== new URL(n.url).origin;
  });
  expect(outside).toEqual([]);
  expect(seen.some(({ url }) => url.startsWith(n.url))).toBe(true);
});

test('a node that lies about the transaction id is caught, and the real id is kept', async ({ page }) => {
  const n = await node({ sendResult: '0x' + 'ab'.repeat(32) });
  await createWallet(page, PASS);
  await useMockNode(page, n.url, PASS);
  await page.getByTestId('card-eth').getByRole('button', { name: 'Send' }).click();
  await page.getByLabel('To').fill('0x3535353535353535353535353535353535353535');
  await page.getByLabel(/Amount \(ETH\)/).fill('0.001');
  await page.getByRole('button', { name: 'Estimate fee' }).click();
  await page.getByRole('button', { name: 'Sign locally and broadcast' }).click();
  await expect(page.getByTestId('sent')).toBeVisible();
  const real = keccak256(n.broadcasts[0]!.params[0] as `0x${string}`);
  await expect(page.getByTestId('sent-hash')).toHaveText(real);
  await expect(page.getByTestId('sent').getByRole('alert')).toContainText('different transaction id');
});

test('a Solana node on mainnet-beta is flagged and refused while the wallet is on testnet', async ({ page }) => {
  const n = await node({ genesisHash: MAINNET_GENESIS });
  await createWallet(page, PASS);
  await useMockNode(page, n.url, PASS);
  await expect(page.getByTestId('card-sol')).toContainText('wrong chain', { timeout: 20_000 });
  await expect(page.getByTestId('card-sol')).toContainText('mainnet-beta');

  await page.getByTestId('card-sol').getByRole('button', { name: 'Send' }).click();
  await page.getByLabel('To').fill('11111111111111111111111111111112');
  await page.getByLabel(/Amount \(SOL\)/).fill('0.01');
  await page.getByRole('button', { name: 'Estimate fee' }).click();
  await expect(page.getByRole('alert')).toContainText('refusing to sign');
  await expect(page.getByTestId('preview')).toHaveCount(0);
  expect(n.broadcasts).toHaveLength(0);
});

test('token transfers are shown in the token’s own units, not as ETH', async ({ page }) => {
  const opts: MockNodeOptions = {
    ethCall: {
      '0x313ce567': '0x' + '6'.padStart(64, '0'),
      '0x95d89b41': '0x' + '20'.padStart(64, '0') + '4'.padStart(64, '0') + Buffer.from('USDC').toString('hex').padEnd(64, '0'),
    },
  };
  const n = await node(opts);
  await createWallet(page, PASS);
  await useMockNode(page, n.url, PASS);
  const me = (await page.getByTestId('card-eth').locator('code').first().getAttribute('title'))!;
  const topic = (a: string) => '0x' + '0'.repeat(24) + a.slice(2).toLowerCase();
  // The node now holds one incoming transfer of 2.5 USDC (6 decimals).
  opts.logs = [
    {
      transactionHash: '0x' + '0e'.repeat(32),
      logIndex: '0x0',
      blockNumber: '0x1000',
      address: '0x2222222222222222222222222222222222222222',
      topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', topic('0x1111111111111111111111111111111111111111'), topic(me)],
      data: '0x' + (2_500_000).toString(16).padStart(64, '0'),
    },
  ];
  await page.getByRole('button', { name: 'history' }).click();
  await page.locator('main select').selectOption('eth');
  const row = page.locator('ul.history li', { hasText: '0x' + '0e'.repeat(32) });
  await expect(row).toContainText('2.5 USDC');
  await expect(row).toContainText('received from');
  await expect(row).not.toContainText('ETH');
});

test('bad input is refused with a reason, and nothing is signed', async ({ page }) => {
  const n = await node();
  await createWallet(page, PASS);
  await useMockNode(page, n.url, PASS);
  await page.getByTestId('card-eth').getByRole('button', { name: 'Send' }).click();
  const cases: Array<[string, string, RegExp]> = [
    ['nonsense', '0.1', /0x followed by 40 hex/],
    ['0x9858EfFD232B4033E47d90003D41EC34EcaEda95', '0.1', /checksum/],
    ['0x3535353535353535353535353535353535353535', '-1', /plain decimal/],
    ['0x3535353535353535353535353535353535353535', '1e3', /plain decimal/],
    ['0x3535353535353535353535353535353535353535', '0.0000000000000000001', /too many decimals/],
    ['0x3535353535353535353535353535353535353535', '0', /greater than zero/],
  ];
  for (const [to, amount, message] of cases) {
    await page.getByLabel('To').fill(to);
    await page.getByLabel(/Amount \(ETH\)/).fill(amount);
    await page.getByRole('button', { name: 'Estimate fee' }).click();
    await expect(page.getByRole('alert')).toContainText(message);
    await expect(page.getByTestId('preview')).toHaveCount(0);
  }
  // A mainnet Bitcoin address while the wallet is on testnet.
  await page.locator('main select').first().selectOption('btc');
  await page.getByLabel('To').fill('bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu');
  await page.getByLabel(/Amount \(BTC\)/).fill('0.001');
  await page.getByRole('button', { name: 'Estimate fee' }).click();
  await expect(page.getByRole('alert')).toContainText('mainnet address');
  expect(n.broadcasts).toHaveLength(0);
});

test('an edited form drops the old preview, so it cannot be signed by mistake', async ({ page }) => {
  const n = await node();
  await createWallet(page, PASS);
  await useMockNode(page, n.url, PASS);
  await page.getByTestId('card-eth').getByRole('button', { name: 'Send' }).click();
  await page.getByLabel('To').fill('0x3535353535353535353535353535353535353535');
  await page.getByLabel(/Amount \(ETH\)/).fill('0.001');
  await page.getByRole('button', { name: 'Estimate fee' }).click();
  await expect(page.getByTestId('preview')).toBeVisible();
  await page.getByLabel(/Amount \(ETH\)/).fill('0.5');
  await expect(page.getByTestId('preview')).toHaveCount(0);
  expect(n.broadcasts).toHaveLength(0);
});

test('an IPv6 loopback node is labelled local', async ({ page }) => {
  const n = await node();
  await createWallet(page, PASS);
  await useMockNode(page, n.url, PASS);
  await page.getByRole('button', { name: 'settings' }).click();
  const section = page.getByTestId('settings-eth');
  await section.getByPlaceholder('http://127.0.0.1:8545').fill('http://[::1]:8545');
  await section.getByRole('button', { name: 'Add endpoint' }).click();
  const row = section.locator('li', { hasText: '[::1]' });
  await expect(row).toContainText('local');
  await expect(row).not.toContainText('third-party');
});

test('the built page allows no outside scripts and no WebAssembly', async ({ request }) => {
  const html = await (await request.get('/')).text();
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? '';
  expect(csp).toContain("script-src 'self'");
  expect(csp).not.toContain('wasm-unsafe-eval');
  expect(csp).not.toContain('unsafe-eval');
  expect(html).not.toMatch(/<script[^>]+src="https?:/);
  expect(html).not.toMatch(/<link[^>]+href="https?:/);
});

test('locks itself after the idle period, and a wipe leaves nothing behind', async ({ page }) => {
  // Closes #5. The page clock is faked so the 15-minute idle timer can be skipped.
  await page.clock.install();
  const n = await node();
  await createWallet(page, PASS);
  await useMockNode(page, n.url, PASS);
  await expect(page.getByTestId('card-btc')).toBeVisible();

  await page.clock.fastForward('16:00');
  await expect(page.locator('p.lede')).toContainText('Locked.', { timeout: 20_000 });
  await expect(page.getByTestId('card-btc')).toHaveCount(0);

  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Delete the wallet from this device' }).click();
  await expect(page.getByRole('button', { name: /Create a wallet/ })).toBeVisible();
  const left = await page.evaluate(async () => {
    const db: IDBDatabase = await new Promise((resolve, reject) => {
      const req = indexedDB.open('walletlab', 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const count = (store: string) =>
      new Promise<number>((resolve, reject) => {
        const r = db.transaction(store, 'readonly').objectStore(store).count();
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    const out = { vault: await count('vault'), settings: await count('settings'), journal: await count('journal'), rpclog: await count('rpclog') };
    db.close();
    return out;
  });
  expect(left).toEqual({ vault: 0, settings: 0, journal: 0, rpclog: 0 });
  await page.reload();
  await expect(page.getByRole('button', { name: /Create a wallet/ })).toBeVisible();
});
