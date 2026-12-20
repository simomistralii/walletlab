import { test, type Page } from '@playwright/test';
import { startMockNode } from '../test/helpers/mock-node';

const PASS = 'screenshot passphrase 123';
// Written next to the other Playwright output; CI uploads them as an artifact.
const OUT = process.env.WALLETLAB_SHOTS ?? 'test-results/screens';

async function seed(page: Page, url: string) {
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
        ['btc', 'eth', 'bnb', 'pol', 'sol'].map((chain) => [
          chain,
          { chain, mode: 'testnet', endpoints: [{ id: 'mock', url: mockUrl, label: chain === 'btc' ? 'Bitcoin Core, testnet RPC' : 'my own node' }], logScanBlocks: 2000 },
        ]),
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
  if (await page.getByText('Locked.').count()) {
    await page.getByLabel('Passphrase', { exact: true }).fill(PASS);
    await page.getByRole('button', { name: 'Unlock' }).click();
  }
}

test('capture the three screens', async ({ page }) => {
  const node = await startMockNode();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: /Create a wallet/ }).click();
  await page.getByLabel('Passphrase (encrypts the vault on this device)').fill(PASS);
  await page.getByLabel('Passphrase again', { exact: true }).fill(PASS);
  await page.getByRole('button', { name: 'Generate and encrypt' }).click();
  await page.getByTestId('mnemonic').waitFor();
  const words = await page.getByTestId('mnemonic').locator('.word').allTextContents();
  await page.getByRole('button', { name: 'I wrote them down' }).click();
  for (let i = 0; i < 12; i++) {
    const input = page.getByTestId(`confirm-${i}`);
    if (await input.count()) await input.fill(words[i]!);
  }
  await page.getByRole('button', { name: 'Finish' }).click();
  await page.getByTestId('card-btc').waitFor();

  await seed(page, node.url);
  await page.getByTestId('balance-eth').getByText('1', { exact: false }).waitFor({ timeout: 20_000 }).catch(() => {});
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${OUT}/1-dashboard.png`, fullPage: true });

  await page.getByTestId('card-eth').getByRole('button', { name: 'Send' }).click();
  await page.getByLabel('To').fill('0x3535353535353535353535353535353535353535');
  const amount = page.getByLabel(/Amount/);
  await amount.click();
  await amount.pressSequentially('0.05', { delay: 40 });
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'Estimate fee' }).click();
  await page.getByTestId('preview').waitFor({ timeout: 20_000 });
  await page.screenshot({ path: `${OUT}/2-send-preview.png`, fullPage: true });

  await page.getByRole('button', { name: 'settings' }).click();
  await page.getByTestId('settings-eth').waitFor();
  await page.screenshot({ path: `${OUT}/3-settings-endpoints.png`, fullPage: true });

  await node.close();
});
