import { expect, type Page } from '@playwright/test';

/** Create a wallet through the UI, confirm three words, and land on the dashboard. */
export async function createWallet(page: Page, passphrase: string) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'walletlab' })).toBeVisible();
  await page.getByRole('button', { name: /Create a wallet/ }).click();
  await page.getByLabel('Passphrase (encrypts the vault on this device)').fill(passphrase);
  await page.getByLabel('Passphrase again', { exact: true }).fill(passphrase);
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
export async function useMockNode(page: Page, url: string, passphrase: string) {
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
    await page.getByLabel('Passphrase', { exact: true }).fill(passphrase);
    await page.getByRole('button', { name: 'Unlock' }).click();
  }
  await expect(page.getByTestId('card-btc')).toBeVisible({ timeout: 20_000 });
}

