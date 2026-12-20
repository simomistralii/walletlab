/**
 * Draws the README's figures from the code itself.
 *
 * Nothing in these pictures is typed by hand:
 * - the banner derives the five addresses of the BIP-39 test phrase with the wallet's own
 *   derivation code, and takes the KDF cost from the keystore;
 * - the node map is recorded by running every chain adapter against the local mock node,
 *   so it lists the RPC methods the wallet really calls, step by step;
 * - the guard figure asks the real NetworkPolicy what it does with each URL.
 *
 *     npm run figures            # rewrite docs/assets/*.svg and the README numbers
 *     npm test                   # test/figures.test.ts fails if anything here is stale
 *
 * The test phrase is public (it is in the BIP-39 vectors), which is why its addresses are
 * safe to print. No other phrase or key appears in any figure.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CHAIN_DEFS, CHAIN_IDS } from '../src/core/chains/defs';
import { deriveFromSeed } from '../src/core/crypto/derive';
import { toSeed } from '../src/core/crypto/mnemonic';
import { KDF_ITERATIONS } from '../src/core/crypto/keystore';
import { createGuardedFetch, NetworkPolicy } from '../src/core/net/guard';
import { RpcPool } from '../src/core/net/pool';
import { adapterFor } from '../src/core/chains';
import type { ChainFamily, ChainId, ChainSettings } from '../src/core/types';
import { startMockNode } from '../test/helpers/mock-node';

export const TEST_PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

const BG0 = '#060a12';
const BG1 = '#0d1424';
const INK = '#e8f1f8';
const INK2 = '#8fa3b5';
const GRID = '#1d2a3c';
const MINT = '#46d3a4'; // the app's own accent (src/styles.css)
const CYAN = '#5ef2ff';
const RED = '#ff6b7a';
const AMBER = '#f0b429';
const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace";
const SANS = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";

const CHAIN_COLOR: Record<ChainId, string> = { btc: '#f7931a', eth: '#8c9eff', bnb: '#f3ba2f', pol: '#a46bff', sol: '#14f195' };

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const short = (s: string, keep = 9) => (s.length <= keep * 2 + 1 ? s : `${s.slice(0, keep)}…${s.slice(-keep)}`);
const text = (x: number, y: number, body: string, size = 14, fill = INK, extra = '') =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}"${extra ? ' ' + extra : ''}>${esc(body)}</text>`;

function head(width: number, height: number, label: string, css: string): string[] {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(label)}">`,
    `<title>${esc(label)}</title>`,
    '<defs>',
    `<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${BG0}"/><stop offset="1" stop-color="${BG1}"/></linearGradient>`,
    `<linearGradient id="flow" x1="0" x2="1"><stop offset="0" stop-color="${MINT}"/><stop offset="1" stop-color="${CYAN}"/></linearGradient>`,
    `<pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0V24" fill="none" stroke="${GRID}" stroke-width="0.6"/></pattern>`,
    '</defs>',
    `<style>text{font-family:${SANS}}.mono{font-family:${MONO}}${css}@media (prefers-reduced-motion: reduce){*{animation:none!important}}</style>`,
    `<rect width="${width}" height="${height}" rx="18" fill="url(#bg)"/>`,
    `<rect width="${width}" height="${height}" rx="18" fill="url(#grid)" opacity="0.55"/>`,
  ];
}

// ---------------------------------------------------------------------------- banner

export interface BannerFacts {
  addresses: Array<{ chain: ChainId; name: string; path: string; address: string }>;
  kdfIterations: number;
}

export function bannerFacts(): BannerFacts {
  const seed = toSeed(TEST_PHRASE);
  return {
    addresses: CHAIN_IDS.map((chain) => {
      const d = deriveFromSeed(chain, 'testnet', seed);
      return { chain, name: CHAIN_DEFS[chain].name, path: d.path, address: d.address };
    }),
    kdfIterations: KDF_ITERATIONS,
  };
}

export function banner(f: BannerFacts = bannerFacts()): string {
  const W = 1200;
  const H = 340;
  const label = 'walletlab: one phrase, five chains, signed in your browser, sent only to your own nodes';
  const css = [
    '@keyframes dash{to{stroke-dashoffset:-60}}',
    '@keyframes glow{0%,100%{opacity:.45}50%{opacity:1}}',
    '@keyframes scan{0%{transform:translateY(0)}100%{transform:translateY(300px)}}',
    '@keyframes blink{0%,49%{opacity:1}50%,100%{opacity:0}}',
    '@keyframes deny{0%,60%{opacity:.25}70%,90%{opacity:1}100%{opacity:.25}}',
    '.wire{stroke-dasharray:4 16;animation:dash 1.8s linear infinite}',
    '.glow{animation:glow 3.2s ease-in-out infinite}',
    '.scan{animation:scan 6s linear infinite}',
    '.caret{animation:blink 1s step-end infinite}',
    '.deny{animation:deny 4s ease-in-out infinite}',
  ].join('');
  const out = head(W, H, label, css);
  out.push(`<rect class="scan" x="0" y="20" width="${W}" height="2" fill="${CYAN}" opacity="0.08"/>`);
  // Wordmark
  out.push(text(48, 86, 'walletlab', 50, INK, 'font-weight="700" letter-spacing="-1.5"'));
  out.push(`<rect class="caret" x="292" y="50" width="16" height="40" fill="${MINT}"/>`);
  out.push(text(50, 120, 'Your keys. Your nodes. Nothing in between.', 19, INK2));
  out.push(text(50, 150, '5 chains · local signing · no telemetry', 13, MINT, 'class="mono"'));
  // Vault
  const vx = 50;
  const vy = 176;
  out.push(`<rect x="${vx}" y="${vy}" width="300" height="104" rx="12" fill="#0b1220" stroke="${MINT}" stroke-opacity="0.6"/>`);
  out.push(text(vx + 18, vy + 28, 'vault · IndexedDB', 12, INK2, 'class="mono"'));
  out.push(text(vx + 18, vy + 54, `PBKDF2-SHA256 × ${f.kdfIterations.toLocaleString('en-US')}`, 14, INK, 'class="mono"'));
  out.push(text(vx + 18, vy + 78, 'AES-256-GCM · random salt + IV', 14, INK, 'class="mono"'));
  out.push(`<circle class="glow" cx="${vx + 274}" cy="${vy + 24}" r="5" fill="${MINT}"/>`);
  // Seed hub
  const hx = 470;
  const hy = 228;
  out.push(`<line class="wire" x1="${vx + 300}" y1="${hy}" x2="${hx - 44}" y2="${hy}" stroke="url(#flow)" stroke-width="2"/>`);
  out.push(`<circle class="glow" cx="${hx}" cy="${hy}" r="40" fill="none" stroke="${CYAN}" stroke-width="1.5"/>`);
  out.push(`<circle cx="${hx}" cy="${hy}" r="30" fill="#0b1220" stroke="${MINT}"/>`);
  out.push(text(hx - 17, hy + 5, 'seed', 14, INK, 'class="mono"'));
  // Five addresses
  const ax = 600;
  f.addresses.forEach((a, i) => {
    const y = 38 + i * 54;
    out.push(`<path class="wire" style="animation-delay:${(i * 0.3).toFixed(1)}s" d="M${hx + 40} ${hy} C ${hx + 90} ${hy}, ${ax - 60} ${y + 14}, ${ax} ${y + 14}" fill="none" stroke="${CHAIN_COLOR[a.chain]}" stroke-width="1.6" opacity="0.85"/>`);
    out.push(`<rect x="${ax}" y="${y}" width="340" height="38" rx="9" fill="#0b1220" stroke="${CHAIN_COLOR[a.chain]}" stroke-opacity="0.7"/>`);
    out.push(`<circle class="glow" style="animation-delay:${(i * 0.5).toFixed(1)}s" cx="${ax + 16}" cy="${y + 19}" r="5" fill="${CHAIN_COLOR[a.chain]}"/>`);
    out.push(text(ax + 30, y + 16, `${a.name} · ${a.path}`, 11, INK2, 'class="mono"'));
    out.push(text(ax + 30, y + 31, short(a.address, 13), 13, INK, 'class="mono"'));
  });
  // Your node vs. everyone else
  const nx = 1000;
  out.push(`<line class="wire" x1="${ax + 340}" y1="${hy - 60}" x2="${nx}" y2="${hy - 60}" stroke="url(#flow)" stroke-width="2"/>`);
  out.push(`<rect x="${nx}" y="${hy - 92}" width="160" height="64" rx="12" fill="#0b1220" stroke="${MINT}"/>`);
  out.push(text(nx + 18, hy - 64, 'your node', 16, INK, 'font-weight="600"'));
  out.push(text(nx + 18, hy - 44, 'JSON-RPC only', 12, MINT, 'class="mono"'));
  out.push(`<g class="deny"><rect x="${nx}" y="${hy + 8}" width="160" height="64" rx="12" fill="none" stroke="${RED}" stroke-dasharray="5 5"/>`);
  out.push(text(nx + 18, hy + 36, 'explorers, APIs,', 13, RED));
  out.push(text(nx + 18, hy + 56, 'analytics: blocked', 13, RED));
  out.push(`<line x1="${nx + 8}" y1="${hy + 66}" x2="${nx + 152}" y2="${hy + 14}" stroke="${RED}" stroke-width="1.5"/></g>`);
  out.push(text(48, H - 16, 'Addresses of the public BIP-39 test phrase, derived by the wallet’s own code (testnet paths). Never fund them.', 11, INK2));
  out.push('</svg>');
  return out.join('\n');
}

// ---------------------------------------------------------------------------- node map

export type Step = 'check' | 'balance' | 'preview' | 'sign & send' | 'history';
export const STEPS: Step[] = ['check', 'balance', 'preview', 'sign & send', 'history'];
export type NodeMap = Record<ChainFamily, Record<Step, string[]>>;

const SAMPLE: Record<ChainFamily, { chain: ChainId; to: string; amount: string }> = {
  bitcoin: { chain: 'btc', to: 'tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl', amount: '100000' },
  evm: { chain: 'eth', to: '0x3535353535353535353535353535353535353535', amount: '1000000000000000' },
  solana: { chain: 'sol', to: '11111111111111111111111111111112', amount: '1000000' },
};

/** Run every adapter step against the mock node and record which RPC methods it called. */
export async function recordNodeMap(): Promise<NodeMap> {
  const seed = toSeed(TEST_PHRASE);
  const out = {} as NodeMap;
  for (const family of ['bitcoin', 'evm', 'solana'] as ChainFamily[]) {
    const { chain, to, amount } = SAMPLE[family];
    // A node with one ERC-20 transfer to the address, so the history step shows every call it can make.
    const me = deriveFromSeed(chain, 'testnet', seed).address;
    const mock = await startMockNode(
      family === 'evm'
        ? {
            logs: [
              {
                transactionHash: '0x' + '0e'.repeat(32),
                logIndex: '0x0',
                blockNumber: '0x1000',
                address: '0x2222222222222222222222222222222222222222',
                topics: [
                  '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
                  '0x' + '0'.repeat(24) + '11'.repeat(20),
                  '0x' + '0'.repeat(24) + me.slice(2).toLowerCase(),
                ],
                data: '0x' + '1'.padStart(64, '0'),
              },
            ],
            ethCall: { '0x313ce567': '0x' + '6'.padStart(64, '0') },
          }
        : {},
    );
    try {
      const settings: ChainSettings = { chain, mode: 'testnet', endpoints: [{ id: 'mock', url: mock.url }], logScanBlocks: 2000 };
      const pool = new RpcPool({ chain, endpoints: settings.endpoints, fetchImpl: createGuardedFetch(new NetworkPolicy([mock.url])), timeoutMs: 5000 });
      const adapter = adapterFor(chain);
      const key = deriveFromSeed(chain, 'testnet', seed);
      const steps = {} as Record<Step, string[]>;
      const record = async (step: Step, fn: () => Promise<unknown>) => {
        const before = mock.calls.length;
        await fn();
        steps[step] = [...new Set(mock.calls.slice(before).map((c) => c.method))];
      };
      await record('check', () => adapter.health(pool, settings));
      await record('balance', () => adapter.balance(pool, settings, key.address));
      let prepared: Awaited<ReturnType<typeof adapter.prepare>> | undefined;
      await record('preview', async () => {
        prepared = await adapter.prepare(pool, settings, key.address, { to, amountBaseUnits: amount });
      });
      let sent: Awaited<ReturnType<typeof adapter.signAndBroadcast>> | undefined;
      await record('sign & send', async () => {
        sent = await adapter.signAndBroadcast(pool, settings, prepared!, key.privateKey);
      });
      // History is read with the journal entry the wallet keeps for what it just sent.
      const journal = [{ chain, hash: sent!.hash, kind: 'sent' as const, status: 'pending' as const, source: 'journal' as const }];
      await record('history', () => adapter.history(pool, settings, key.address, journal));
      if (family === 'evm') {
        // A node that reports no base fee takes the legacy path, which adds eth_gasPrice.
        const legacy = await startMockNode({ overrides: { eth_getBlockByNumber: { number: '0x1000', timestamp: '0x66000000' } } });
        try {
          const lp = new RpcPool({ chain, endpoints: [{ id: 'legacy', url: legacy.url }], fetchImpl: createGuardedFetch(new NetworkPolicy([legacy.url])), timeoutMs: 5000 });
          await adapter.prepare(lp, { ...settings, endpoints: [{ id: 'legacy', url: legacy.url }] }, key.address, { to, amountBaseUnits: amount });
          steps.preview = [...new Set([...steps.preview, ...legacy.calls.map((c) => c.method)])];
        } finally {
          await legacy.close();
        }
      }
      out[family] = steps;
    } finally {
      await mock.close();
    }
  }
  return out;
}

export function nodeMapSvg(map: NodeMap): string {
  const families: Array<[ChainFamily, string, string, string]> = [
    ['bitcoin', 'Bitcoin Core', 'BTC', CHAIN_COLOR.btc],
    ['evm', 'EVM node', 'ETH · BNB · POL', CHAIN_COLOR.eth],
    ['solana', 'Solana validator', 'SOL', CHAIN_COLOR.sol],
  ];
  const colW = 196;
  const left = 250;
  const rowH = 146;
  const W = left + colW * STEPS.length + 30;
  const H = 96 + rowH * families.length + 40;
  const label = 'Every JSON-RPC method the wallet calls, per chain and per step, recorded by running the adapters';
  const out = head(W, H, label, '@keyframes on{0%,100%{opacity:.55}50%{opacity:1}}.on{animation:on 4s ease-in-out infinite}');
  out.push(text(30, 44, 'What the wallet asks your node', 22, INK, 'font-weight="700"'));
  out.push(text(30, 68, 'Recorded by running each adapter, every step, against a local node. These are all the methods the wallet calls.', 13, INK2));
  STEPS.forEach((step, i) => {
    const x = left + i * colW;
    out.push(text(x + 8, 96, step.toUpperCase(), 12, MINT, 'class="mono" letter-spacing="1.5"'));
    if (i > 0) out.push(`<line x1="${x - 4}" y1="110" x2="${x - 4}" y2="${H - 30}" stroke="${GRID}"/>`);
  });
  families.forEach(([family, title, sub, color], r) => {
    const y = 110 + r * rowH;
    out.push(`<rect x="24" y="${y + 6}" width="${W - 48}" height="${rowH - 14}" rx="12" fill="#0b1220" stroke="${color}" stroke-opacity="0.35"/>`);
    out.push(`<circle class="on" style="animation-delay:${r}s" cx="44" cy="${y + 32}" r="6" fill="${color}"/>`);
    out.push(text(58, y + 37, title, 15, INK, 'font-weight="600"'));
    out.push(text(58, y + 56, sub, 12, INK2, 'class="mono"'));
    STEPS.forEach((step, i) => {
      const methods = map[family][step];
      const x = left + i * colW + 8;
      methods.slice(0, 7).forEach((m, k) => {
        const signing = step === 'sign & send' && /send/i.test(m);
        out.push(text(x, y + 32 + k * 15, m, 12, signing ? AMBER : INK, 'class="mono"'));
      });
      if (methods.length > 7) out.push(text(x, y + 32 + 7 * 15, `+${methods.length - 7} more`, 11, INK2));
    });
  });
  out.push(text(30, H - 12, 'Amber: the only call that carries a signed transaction. The private key never leaves the page.', 12, INK2));
  out.push('</svg>');
  return out.join('\n');
}

// ---------------------------------------------------------------------------- guard

export const GUARD_PROBES = [
  'http://127.0.0.1:8545',
  'https://api.etherscan.io/api',
  'https://mainnet.infura.io/v3/key',
  'https://eth-mainnet.g.alchemy.com/v2/key',
  'https://www.google-analytics.com/collect',
  'ws://127.0.0.1:8545',
  'http://user:secret@127.0.0.1:8545',
];

export function guardVerdicts(configured = ['http://127.0.0.1:8545']): Array<{ url: string; allowed: boolean; reason: string }> {
  const policy = new NetworkPolicy(configured);
  return GUARD_PROBES.map((url) => {
    try {
      policy.assertAllowed(url);
      return { url, allowed: true, reason: 'one of your configured endpoints' };
    } catch (err) {
      const msg = (err as Error).message;
      const reason = /credentials/.test(msg) ? 'credentials in a URL' : /non-HTTP/.test(msg) ? 'not an http(s) RPC endpoint' : 'not a configured endpoint';
      return { url, allowed: false, reason };
    }
  });
}

export function guardSvg(rows = guardVerdicts()): string {
  const W = 1200;
  const H = 120 + rows.length * 40 + 30;
  const label = 'The egress guard: what it lets through and what it refuses, as decided by the code';
  const out = head(W, H, label, '@keyframes sweep{0%{opacity:0;transform:translateX(-30px)}12%,100%{opacity:1;transform:none}}.row{opacity:0;animation:sweep 1s ease-out forwards}');
  out.push(text(30, 44, 'The guard, asked directly', 22, INK, 'font-weight="700"'));
  out.push(text(30, 68, 'Every request goes through guardedFetch. Configured here: one local node. Redirects are refused too.', 13, INK2));
  rows.forEach((row, i) => {
    const y = 96 + i * 40;
    const color = row.allowed ? MINT : RED;
    out.push(`<g class="row" style="animation-delay:${(i * 0.25).toFixed(2)}s">`);
    out.push(`<rect x="24" y="${y}" width="${W - 48}" height="32" rx="8" fill="#0b1220" stroke="${color}" stroke-opacity="0.45"/>`);
    out.push(text(44, y + 21, row.allowed ? 'ALLOW' : 'BLOCK', 13, color, 'class="mono" font-weight="700"'));
    out.push(text(120, y + 21, row.url, 13, INK, 'class="mono"'));
    out.push(text(760, y + 21, row.reason, 13, INK2));
    out.push('</g>');
  });
  out.push(text(30, H - 14, 'Generated from NetworkPolicy in src/core/net/guard.ts.', 12, INK2));
  out.push('</svg>');
  return out.join('\n');
}

// ---------------------------------------------------------------------------- numbers

/**
 * Count the tests the README talks about, by asking the runners themselves: vitest runs
 * the suite (minus the file that calls this, which counts its own tests) and reports the
 * total; Playwright lists its flows without starting a browser.
 */
export function countTests(root: string, selfFile = 'test/figures.test.ts'): { unit: number; browser: number } {
  const bin = (name: string) => join(root, 'node_modules', '.bin', name);
  const out = join(mkdtempSync(join(tmpdir(), 'walletlab-count-')), 'vitest.json');
  execFileSync(bin('vitest'), ['run', '--reporter=json', `--outputFile=${out}`, '--exclude', selfFile], {
    cwd: root,
    stdio: 'ignore',
    env: { ...process.env, WALLETLAB_WRITE_FIGURES: '' },
  });
  const report = JSON.parse(readFileSync(out, 'utf8')) as { numTotalTests: number; numFailedTests: number };
  if (report.numFailedTests > 0) throw new Error(`${report.numFailedTests} tests fail; fix them before counting`);
  const own = readFileSync(join(root, selfFile), 'utf8').match(/^\s*it\(/gm)?.length ?? 0;
  const listing = execFileSync(bin('playwright'), ['test', '--list'], { cwd: root, encoding: 'utf8' });
  const browser = listing.split('\n').filter((line) => line.includes('›') && !line.includes('screenshots.spec.ts')).length;
  return { unit: report.numTotalTests + own, browser };
}

export async function renderAll(): Promise<Record<string, string>> {
  return {
    'banner.svg': banner(),
    'node-map.svg': nodeMapSvg(await recordNodeMap()),
    'guard.svg': guardSvg(),
  };
}
