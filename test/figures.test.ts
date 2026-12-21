/**
 * Keeps the README honest: the figures are regenerated from the code and compared with the
 * committed files, and the numbers in the README are recounted from the test files.
 *
 *   npm run figures   # rewrite them after a change that alters a picture or a count
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bannerFacts, countTests, guardVerdicts, recordNodeMap, renderAll } from '../tools/figures';

const ROOT = resolve(__dirname, '..');
const ASSETS = join(ROOT, 'docs', 'assets');
const WRITE = process.env.WALLETLAB_WRITE_FIGURES === '1';
const README = join(ROOT, 'README.md');

export function numbersBlock(): string {
  const { unit, browser } = countTests(ROOT);
  return `**${unit}** unit and integration tests and **${browser}** browser flows, all run in CI on every pull request.`;
}

describe('README figures and numbers', () => {
  it('every committed figure matches what the code draws today', async () => {
    const figures = await renderAll();
    if (WRITE) {
      mkdirSync(ASSETS, { recursive: true });
      for (const [name, svg] of Object.entries(figures)) writeFileSync(join(ASSETS, name), svg + '\n');
    }
    for (const [name, svg] of Object.entries(figures)) {
      const path = join(ASSETS, name);
      expect(existsSync(path), `${name} is missing: run npm run figures`).toBe(true);
      expect(readFileSync(path, 'utf8'), `${name} is stale: run npm run figures`).toBe(svg + '\n');
    }
  });

  it('the figures are self-contained: no script, no external reference', async () => {
    for (const svg of Object.values(await renderAll())) {
      expect(svg).not.toMatch(/<script|javascript:|href="http|xlink:href|@import|url\(http/i);
      expect(svg).toContain('prefers-reduced-motion');
    }
  });

  it('the README states the current test counts', { timeout: 120_000 }, () => {
    const block = numbersBlock();
    if (WRITE) {
      const readme = readFileSync(README, 'utf8');
      writeFileSync(README, readme.replace(/(<!-- numbers:start -->\n)[\s\S]*?(\n<!-- numbers:end -->)/, `$1${block}$2`));
    }
    expect(readFileSync(README, 'utf8')).toContain(`<!-- numbers:start -->\n${block}\n<!-- numbers:end -->`);
  });

  it('every npm command the README shows exists in package.json', () => {
    const scripts = Object.keys(JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts as Record<string, string>);
    const shown = [...readFileSync(README, 'utf8').matchAll(/npm run ([a-z0-9:]+)/g)].map((m) => m[1]!);
    expect(shown.length).toBeGreaterThan(0);
    for (const name of shown) expect(scripts, `README shows "npm run ${name}"`).toContain(name);
  });

  it('the banner shows the addresses the wallet derives, and the real KDF cost', () => {
    const facts = bannerFacts();
    expect(facts.kdfIterations).toBe(600_000);
    // Cross-checked against the independent vectors in test/fixtures.
    const vectors = JSON.parse(readFileSync(join(ROOT, 'test/fixtures/derivation-vectors.json'), 'utf8')).vectors;
    expect(facts.addresses.find((a) => a.chain === 'btc')!.address).toBe(vectors.btc84_test.address);
    expect(facts.addresses.find((a) => a.chain === 'eth')!.address).toBe(vectors.eth_main.address);
    expect(facts.addresses.find((a) => a.chain === 'sol')!.address).toBe(vectors.sol_main.address);
  });

  it('the node map lists only real methods, and only one call per chain carries a signed transaction', async () => {
    const map = await recordNodeMap();
    expect(map.evm['sign & send']).toContain('eth_sendRawTransaction');
    expect(map.bitcoin['sign & send']).toContain('sendrawtransaction');
    // Agave dropped the sendRawTransaction alias: the adapter sends with sendTransaction
    // and falls back to the old name only on -32601 (see docs/REAL-NODE.md).
    expect(map.solana['sign & send']).toContain('sendTransaction');
    expect(map.solana.check).toContain('getGenesisHash');
    expect(map.evm.history).toEqual(['eth_blockNumber', 'eth_getLogs', 'eth_call']);
    // Every RPC method named anywhere in the adapters appears in the map, so the map is complete.
    const sources = ['bitcoin', 'evm', 'solana'].map((f) => readFileSync(join(ROOT, 'src/core/chains', `${f}.ts`), 'utf8')).join('\n');
    const named = new Set([...sources.matchAll(/call<[^>]*>\('([A-Za-z_]+)'/g), ...sources.matchAll(/call(?:<[^(]*>)?\(\s*'([A-Za-z_]+)'/g)].map((m) => m[1]!));
    const mapped = new Set(Object.values(map).flatMap((family) => Object.values(family).flat()));
    // Named in the adapter only as the -32601 fallback for nodes older than agave, so the
    // recorded run never calls it.
    mapped.add('sendRawTransaction');
    expect([...named].filter((m) => !mapped.has(m))).toEqual([]);
    for (const family of Object.values(map)) {
      const sends = Object.values(family).flat().filter((m) => /^(eth_sendRawTransaction|sendrawtransaction|sendTransaction|sendRawTransaction)$/.test(m));
      expect(sends).toHaveLength(1);
    }
  });

  it('the guard figure says what the guard does', () => {
    const rows = guardVerdicts();
    expect(rows.filter((r) => r.allowed).map((r) => r.url)).toEqual(['http://127.0.0.1:8545']);
    expect(rows.find((r) => r.url.startsWith('ws:'))!.reason).toMatch(/http/);
    expect(rows.find((r) => r.url.includes('@'))!.reason).toMatch(/credentials/);
  });
});
