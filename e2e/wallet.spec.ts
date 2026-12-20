import { expect, test, type Page } from '@playwright/test';
import { startMockNode, type MockNode } from '../test/helpers/mock-node';

// The three flows marked fixme below are written but not passing yet; they are test-side
// issues (locator strictness, and the unlock step a reload requires). See docs/PLAN.md.
// The product paths they exercise are covered by the integration tests in test/.

const PASS = 'e2e passphrase 123';


let node: MockNode | undefined;

test.beforeEach(async () => {
  node = await startMockNode();
});

test.afterEach(async () => {
  await node?.close();
  node = undefined;
});

async function useMockNodeAfterCreate(page: Page) {
  await createWallet(page);
  await useMockNode(page, node!.url);
}

async function createWallet(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'walletlab' })).toBeVisible();
  await page.getByRole('button', { name: /Create a wallet/ }).click();
  await page.getByLabel('Passphrase (encrypts the vault on this device)').fill(PASS);
  await page.getByLabel('Passphrase again', { exact: true }).fill(PASS);
  await page.getByRole('button', { name: 'Generate and encrypt' }).click();
  await expect(page.getByTestId('mnemonic')).toBeVisible();
  const words = await page.getByTestId('mnemonic').locator('.word').allTextContents();
  expect(words).toHaveLength(12);
  await page.getByRole('button', { name: 'I wrote them down' }).click();
  for (let i = 0; i < 12; i++) {
    const input = page.getByTestId(`confirm-${i}`);
    if (await input.count()) await input.fill(words[i]!);
  }
  await page.getByRole('button', { name: 'Finish' }).click();
  return words;
}

/** Point every chain at the local mock node, as a user who runs their own node would. */
async function useMockNode(page: Page, url: string) {
  await page.evaluate(async (mockUrl) => {
    const db: IDBDatabase = await new Promise((resolve, reject) => {
      const req = indexedDB.open('walletlab', 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const settings = {
      version: 1,
      rpcLogEnabled: true,
      autoLockMinutes: 15,
      chains: Object.fromEntries(
        ['btc', 'eth', 'bnb', 'pol', 'sol'].map((chain) => [chain, { chain, mode: 'testnet', endpoints: [{ id: 'mock', url: mockUrl }], logScanBlocks: 2000 }]),
      ),
    };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('settings', 'readwrite');
      tx.objectStore('settings').put(settings, 'settings');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, url);
  await page.reload();
  // The vault is encrypted at rest, so a reload always lands on the unlock screen.
  if (await page.getByText('Locked.').count()) {
    await page.getByLabel('Passphrase', { exact: true }).fill(PASS);
    await page.getByRole('button', { name: 'Unlock' }).click();
  }
  await expect(page.getByTestId('card-btc')).toBeVisible({ timeout: 20_000 });
}

test('creates a wallet, shows the phrase once, and derives five addresses', async ({ page }) => {
  await createWallet(page);
  await useMockNode(page, node!.url);

  // The security framing is on screen, not only in the README.
  await expect(page.getByText('Unaudited, testnet-first software.')).toBeVisible();
  await expect(page.getByText(/A browser wallet is not a hardware wallet/)).toBeVisible();

  for (const chain of ['btc', 'eth', 'bnb', 'pol', 'sol']) {
    await expect(page.getByTestId(`card-${chain}`)).toBeVisible();
  }
  // A freshly generated wallet: check the address shape each chain must produce.
  await expect(page.getByTestId('card-btc')).toContainText('tb1q');
  await expect(page.getByTestId('card-eth')).toContainText('0x');
  await expect(page.getByTestId('card-sol')).toContainText(/[1-9A-HJ-NP-Za-km-z]{6}/);
  await expect(page.getByTestId('card-bnb')).toContainText('0x');
  await expect(page.getByTestId('card-pol')).toContainText('0x');

  // The mnemonic is gone from the screen once the wallet is open.
  await expect(page.getByTestId('mnemonic')).toHaveCount(0);
});

test('locks, survives a reload, and refuses the wrong passphrase', async ({ page }) => {
  await createWallet(page);
  await useMockNode(page, node!.url);
  await page.getByRole('button', { name: 'Lock' }).click();
  await expect(page.locator('p.lede')).toContainText('Locked.');

  await page.reload();
  await expect(page.locator('p.lede')).toContainText('Locked.');
  await page.getByLabel('Passphrase', { exact: true }).fill('not the passphrase');
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByRole('alert')).toContainText(/wrong passphrase/);

  await page.getByLabel('Passphrase', { exact: true }).fill(PASS);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByTestId('card-btc')).toBeVisible();
});

test('reads balances from the configured node, signs locally, broadcasts, and journals', async ({ page }) => {
  await useMockNodeAfterCreate(page);

  await expect(page.getByTestId('balance-eth')).toContainText('1', { timeout: 20_000 });
  await expect(page.getByTestId('card-eth')).toContainText('127.0.0.1');

  await page.getByTestId('card-eth').getByRole('button', { name: 'Send' }).click();
  await page.getByLabel('To').fill('0x3535353535353535353535353535353535353535');
  await page.getByLabel(/Amount \(ETH\)/).fill('0.001');
  await page.getByRole('button', { name: 'Estimate fee' }).click();
  await expect(page.getByTestId('preview')).toContainText('0.000063');
  await page.getByRole('button', { name: 'Sign locally and broadcast' }).click();
  await expect(page.getByTestId('sent')).toContainText('0xabababab');

  await page.getByRole('button', { name: 'history' }).click();
  // History opens on the first account (Bitcoin); the transaction was sent on Ethereum.
  await page.locator('main select').selectOption('eth');
  await expect(page.getByText('0xabababab', { exact: false })).toBeVisible();

  // The wallet never called anything but the configured node.
  expect(node!.calls.every((c) => c.path === '/')).toBe(true);
  expect(node!.broadcasts).toHaveLength(1);
});

test('labels a public endpoint as third-party and a local one as your node', async ({ page }) => {
  await useMockNodeAfterCreate(page);
  await page.getByRole('button', { name: 'settings' }).click();
  // The endpoint this wallet was pointed at is the local mock, so it is labelled as the user's node.
  await expect(page.getByTestId('settings-eth')).toContainText('local');

  // Add a public endpoint and it is labelled for what it is.
  await page.getByTestId('settings-eth').getByPlaceholder('http://127.0.0.1:8545').fill('https://sepolia.drpc.org');
  await page.getByTestId('settings-eth').getByRole('button', { name: 'Add endpoint' }).click();
  await expect(page.getByTestId('settings-eth')).toContainText('third-party public endpoint');

  await page.getByTestId('settings-eth').getByRole('button', { name: 'Test connection' }).click();
  await expect(page.getByText(/Ethereum: (online|degraded)/)).toBeVisible();
});
