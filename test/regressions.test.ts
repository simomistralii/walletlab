/**
 * One test per bug found in the 2026-12-20 review. Each of these failed on the
 * code before its fix; the comment above each says what was wrong.
 */
import { afterAll, describe, expect, it } from 'vitest';
import * as bitcoin from 'bitcoinjs-lib';
import { keccak256 } from 'viem';
import { base58check } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import { startMockNode, type MockNodeOptions } from './helpers/mock-node';
import { createGuardedFetch, NetworkPolicy } from '../src/core/net/guard';
import { RpcPool } from '../src/core/net/pool';
import { evmAdapter, decodeAbiString, parseErc20Transfer } from '../src/core/chains/evm';
import { bitcoinAdapter } from '../src/core/chains/bitcoin';
import { solanaAdapter, classifyGenesis, SOLANA_GENESIS } from '../src/core/chains/solana';
import { validateAddress } from '../src/core/chains/validate';
import { decryptVault, encryptVault } from '../src/core/crypto/keystore';
import { estimateVsize, outputVbytes } from '../src/core/sign/bitcoin';
import { buildSolanaTransfer } from '../src/core/sign/solana';
import { hexToBytes } from '../src/core/crypto/encoding';
import { WalletClient } from '../src/core/client';
import { MemoryStore } from '../src/core/storage/idb';
import { isLocalEndpoint } from '../src/ui/format';
import type { ChainId, ChainSettings, NetworkMode } from '../src/core/types';
import vectors from './fixtures/derivation-vectors.json';

const cleanups: Array<() => Promise<void>> = [];
afterAll(async () => {
  for (const fn of cleanups) await fn();
});

const v = vectors.vectors as Record<string, { address: string; privkey_hex: string; pubkey_hex: string }>;
const PASS = 'a long enough passphrase';
const BTC_TO = 'tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl';
const ETH_TO = '0x3535353535353535353535353535353535353535';

async function nodeFor(chain: ChainId, opts: MockNodeOptions = {}, mode: NetworkMode = 'testnet') {
  const mock = await startMockNode(opts);
  cleanups.push(mock.close);
  const settings: ChainSettings = { chain, mode, endpoints: [{ id: 'mock', url: mock.url }] };
  const pool = new RpcPool({ chain, endpoints: settings.endpoints, fetchImpl: createGuardedFetch(new NetworkPolicy([mock.url])), timeoutMs: 5000 });
  return { mock, pool, settings };
}

const word = (hex: string) => '0x' + hex.padStart(64, '0');
const topicFor = (address: string) => '0x' + '0'.repeat(24) + address.slice(2).toLowerCase();

describe('Solana: the cluster is checked, because a Solana signature has no chain id', () => {
  // Before: health() only asked getHealth, so a mainnet node passed as "devnet",
  // and prepare/sign used whatever node answered.
  it('flags a mainnet node configured as testnet', async () => {
    const { pool, settings } = await nodeFor('sol', { genesisHash: SOLANA_GENESIS.mainnet });
    const health = await solanaAdapter.health(pool, settings);
    expect(health.chainCheck).toBe('mismatch');
    expect(health.ok).toBe(false);
    expect(pool.status().chainCheck).toBe('mismatch');
  });

  it('refuses to prepare a transfer against a node on the wrong cluster', async () => {
    const { pool, settings, mock } = await nodeFor('sol', { genesisHash: SOLANA_GENESIS.mainnet });
    await expect(solanaAdapter.prepare(pool, settings, v.sol_main!.address, { to: '11111111111111111111111111111112', amountBaseUnits: '1000' })).rejects.toThrow(
      /refusing to sign: the node is on Solana mainnet-beta/,
    );
    expect(mock.broadcasts).toHaveLength(0);
  });

  it('checks again at signing time, in case the endpoint changed since the preview', async () => {
    const good = await nodeFor('sol');
    const prepared = await solanaAdapter.prepare(good.pool, good.settings, v.sol_main!.address, { to: '11111111111111111111111111111112', amountBaseUnits: '1000' });
    const bad = await nodeFor('sol', { genesisHash: SOLANA_GENESIS.mainnet });
    await expect(solanaAdapter.signAndBroadcast(bad.pool, bad.settings, prepared, hexToBytes(v.sol_main!.privkey_hex))).rejects.toThrow(/refusing to sign/);
    expect(bad.mock.broadcasts).toHaveLength(0);
  });

  it('accepts devnet, testnet and a local validator in testnet mode, and only mainnet-beta in mainnet mode', () => {
    expect(classifyGenesis('testnet', SOLANA_GENESIS.devnet)).toEqual({ ok: true, cluster: 'devnet' });
    expect(classifyGenesis('testnet', SOLANA_GENESIS.testnet).ok).toBe(true);
    expect(classifyGenesis('testnet', 'LocalGenesis1111111111111111111111111111111').ok).toBe(true);
    expect(classifyGenesis('testnet', SOLANA_GENESIS.mainnet).ok).toBe(false);
    expect(classifyGenesis('mainnet', SOLANA_GENESIS.mainnet).ok).toBe(true);
    expect(classifyGenesis('mainnet', SOLANA_GENESIS.devnet).ok).toBe(false);
  });

  // Before: lamports went through Number(), so an amount past 2^53 was signed rounded.
  it('refuses an amount that Number() cannot hold exactly', async () => {
    const tooBig = BigInt(Number.MAX_SAFE_INTEGER) + 2n;
    await expect(buildSolanaTransfer({ to: '11111111111111111111111111111112', lamports: tooBig, recentBlockhash: '11111111111111111111111111111111' }, hexToBytes(v.sol_main!.privkey_hex))).rejects.toThrow(/out of range/);
  });

  // Before: every node row had kind 'unknown' (not a valid kind) and the counterparty
  // skipped account 0, which is the sender of an incoming transfer.
  it('labels history rows sent or received and names the other side', async () => {
    const me = v.sol_main!.address;
    const sender = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
    const { pool, settings } = await nodeFor('sol', {
      overrides: {
        getSignaturesForAddress: [{ signature: 'sig-in', slot: 1, blockTime: 1_766_000_000, err: null }],
        getTransaction: {
          meta: { preBalances: [1_000_000_000, 0, 1], postBalances: [899_995_000, 100_000_000, 1], err: null },
          transaction: { message: { accountKeys: [sender, me, '11111111111111111111111111111111'] } },
        },
      },
    });
    const [item] = await solanaAdapter.history(pool, settings, me, []);
    expect(item!.kind).toBe('received');
    expect(item!.counterparty).toBe(sender);
    expect(item!.amountBaseUnits).toBe('100000000');
  });
});

describe('Bitcoin: what the preview says is what the transaction pays', () => {
  // Before: when the change was dust and dropped, the preview showed the no-change fee
  // while the leftover silently went to the miner as well.
  it('counts dropped dust change as fee', async () => {
    const { pool, settings, mock } = await nodeFor('btc', {
      feeRateBtcPerKvB: 0.00002, // 2 sat/vB
      unspents: [{ txid: 'aa'.repeat(32), vout: 0, amount: 0.001005, height: 1 }],
    });
    const prepared = await bitcoinAdapter.prepare(pool, settings, v.btc84_test!.address, { to: BTC_TO, amountBaseUnits: '100000' });
    expect(prepared.fee.feeBaseUnits).toBe('500');
    expect(prepared.totalBaseUnits).toBe('100500');
    expect(prepared.warnings.join(' ')).toMatch(/left over would be dust/);
    await bitcoinAdapter.signAndBroadcast(pool, settings, prepared, hexToBytes(v.btc84_test!.privkey_hex));
    const tx = bitcoin.Transaction.fromHex(mock.broadcasts[0]!.params[0] as string);
    const paidOut = tx.outs.reduce((n, o) => n + BigInt(o.value), 0n);
    expect(100_500n - paidOut).toBe(BigInt(prepared.fee.feeBaseUnits));
  });

  // Before: every destination was sized as p2wpkh (31 vB); p2pkh is 34 vB.
  it('sizes a legacy destination output at its real size', async () => {
    const p2pkh = bitcoin.payments.p2pkh({ pubkey: Buffer.from(v.btc84_test!.pubkey_hex, 'hex'), network: bitcoin.networks.testnet }).address!;
    const p2sh = '2N2JD6wb56AfK4tfmM6PwdVmoYk2dCKf4Br';
    expect(outputVbytes(BTC_TO)).toBe(31);
    expect(outputVbytes(p2pkh)).toBe(34);
    expect(outputVbytes(p2sh)).toBe(32);
    expect(estimateVsize(1, 2, 34) - estimateVsize(1, 2, 31)).toBe(3);
    const { pool, settings } = await nodeFor('btc');
    const toLegacy = await bitcoinAdapter.prepare(pool, settings, v.btc84_test!.address, { to: p2pkh, amountBaseUnits: '100000' });
    const toSegwit = await bitcoinAdapter.prepare(pool, settings, v.btc84_test!.address, { to: BTC_TO, amountBaseUnits: '100000' });
    expect(BigInt(toLegacy.fee.feeBaseUnits) - BigInt(toSegwit.fee.feeBaseUnits)).toBe(6n); // 3 vB at 2 sat/vB
  });

  // Before: the reported scriptPubKey was ignored and our own script was assumed.
  it('refuses to sign a coin the node says is locked to another script', async () => {
    const { pool, settings, mock } = await nodeFor('btc', {
      unspents: [{ txid: 'aa'.repeat(32), vout: 0, scriptPubKey: '0014' + '11'.repeat(20), amount: 0.3, height: 1 }],
    });
    const prepared = await bitcoinAdapter.prepare(pool, settings, v.btc84_test!.address, { to: BTC_TO, amountBaseUnits: '100000' });
    await expect(bitcoinAdapter.signAndBroadcast(pool, settings, prepared, hexToBytes(v.btc84_test!.privkey_hex))).rejects.toThrow(/not locked to this key/);
    expect(mock.broadcasts).toHaveLength(0);
  });

  // Before: only health() compared the node's chain; prepare() built and signed regardless.
  it('refuses to prepare against a node on another Bitcoin network', async () => {
    const { pool, settings } = await nodeFor('btc', { bitcoinChain: 'main' });
    await expect(bitcoinAdapter.prepare(pool, settings, v.btc84_test!.address, { to: BTC_TO, amountBaseUnits: '100000' })).rejects.toThrow(/refusing to sign/);
  });
});

describe('the transaction id comes from the signed bytes, not from the node', () => {
  // Before: whatever string the node returned was shown and journaled as the hash.
  it('keeps the real hash and warns when a node lies about it', async () => {
    const { pool, settings, mock } = await nodeFor('eth', { sendResult: '0x' + 'ab'.repeat(32) });
    const prepared = await evmAdapter.prepare(pool, settings, v.eth_main!.address, { to: ETH_TO, amountBaseUnits: '1000' });
    const result = await evmAdapter.signAndBroadcast(pool, settings, prepared, hexToBytes(v.eth_main!.privkey_hex));
    expect(result.hash).toBe(keccak256(mock.broadcasts[0]!.params[0] as `0x${string}`));
    expect(result.nodeHash).toBe('0x' + 'ab'.repeat(32));
    expect(result.warning).toMatch(/different transaction id/);
  });

  it('does the same on Bitcoin and Solana', async () => {
    const btc = await nodeFor('btc', { sendResult: 'cc'.repeat(32) });
    const p1 = await bitcoinAdapter.prepare(btc.pool, btc.settings, v.btc84_test!.address, { to: BTC_TO, amountBaseUnits: '100000' });
    const r1 = await bitcoinAdapter.signAndBroadcast(btc.pool, btc.settings, p1, hexToBytes(v.btc84_test!.privkey_hex));
    expect(r1.hash).toBe(bitcoin.Transaction.fromHex(btc.mock.broadcasts[0]!.params[0] as string).getId());
    expect(r1.warning).toBeDefined();
    const sol = await nodeFor('sol', { sendResult: 'not-the-signature' });
    const p2 = await solanaAdapter.prepare(sol.pool, sol.settings, v.sol_main!.address, { to: '11111111111111111111111111111112', amountBaseUnits: '1000' });
    const r2 = await solanaAdapter.signAndBroadcast(sol.pool, sol.settings, p2, hexToBytes(v.sol_main!.privkey_hex));
    expect(r2.hash).not.toBe('not-the-signature');
    expect(r2.hash).toMatch(/^[1-9A-HJ-NP-Za-km-z]{80,90}$/);
    expect(r2.warning).toBeDefined();
  });

  it('records the warning in the journal', async () => {
    const mock = await startMockNode({ sendResult: '0x' + 'ab'.repeat(32) });
    cleanups.push(mock.close);
    const client = new WalletClient({ store: new MemoryStore() });
    await client.init();
    await client.importMnemonic({ passphrase: PASS, mnemonic: vectors.mnemonic, iterations: 100_000 });
    await client.updateChainSettings('eth', { endpoints: [{ id: 'mock', url: mock.url }] });
    const prepared = await client.prepareSend('eth', ETH_TO, '0.001');
    const result = await client.send('eth', prepared);
    const [entry] = await client.journal();
    expect(entry!.hash).toBe(result.hash);
    expect(entry!.note).toMatch(/different transaction id/);
  });
});

describe('EVM: the node is checked again before broadcast', () => {
  // Before: only prepare() compared chain ids.
  it('refuses to broadcast if the node now reports another chain', async () => {
    const good = await nodeFor('eth');
    const prepared = await evmAdapter.prepare(good.pool, good.settings, v.eth_main!.address, { to: ETH_TO, amountBaseUnits: '1000' });
    const bad = await nodeFor('eth', { chainIdHex: '0x1' });
    await expect(evmAdapter.signAndBroadcast(bad.pool, bad.settings, prepared, hexToBytes(v.eth_main!.privkey_hex))).rejects.toThrow(/refusing to broadcast/);
    expect(bad.mock.broadcasts).toHaveLength(0);
  });
});

describe('EVM history: token transfers', () => {
  const me = v.eth_main!.address;
  const other = '0x1111111111111111111111111111111111111111';
  const usdc = '0x2222222222222222222222222222222222222222';
  const erc20In = { transactionHash: '0x' + '01'.repeat(32), logIndex: '0x0', blockNumber: '0x10', address: usdc, topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', topicFor(other), topicFor(me)], data: word('f4240') };
  const selfTransfer = { ...erc20In, transactionHash: '0x' + '02'.repeat(32), topics: [erc20In.topics[0], topicFor(me), topicFor(me)] };
  // ERC-721 Transfer: same signature, token id indexed as a fourth topic, empty data.
  const nft = { ...erc20In, transactionHash: '0x' + '03'.repeat(32), topics: [...erc20In.topics, word('7')], data: '0x' };

  // Before: the NFT's empty data made hexToBigInt throw, and the catch dropped every log
  // of the query; a transfer to yourself showed twice; every row was kind 'contract';
  // and the UI printed the token's raw units as the chain's native coin.
  it('keeps ERC-20 rows, skips NFTs, de-duplicates, and reads the token decimals', async () => {
    const { pool, settings } = await nodeFor('eth', {
      logs: [erc20In, nft, selfTransfer],
      ethCall: {
        '0x313ce567': word('6'),
        '0x95d89b41': '0x' + word('20').slice(2) + word('4').slice(2) + Buffer.from('USDC').toString('hex').padEnd(64, '0'),
      },
    });
    const items = await evmAdapter.history(pool, settings, me, []);
    const hashes = items.map((i) => i.hash);
    expect(hashes.filter((h) => h === erc20In.transactionHash)).toHaveLength(1);
    expect(hashes.filter((h) => h === selfTransfer.transactionHash)).toHaveLength(1);
    expect(hashes).not.toContain(nft.transactionHash);
    const incoming = items.find((i) => i.hash === erc20In.transactionHash)!;
    expect(incoming.kind).toBe('received');
    expect(incoming.counterparty).toBe(other);
    expect(incoming.amountBaseUnits).toBe('1000000');
    expect(incoming.token).toEqual({ address: usdc, decimals: 6, symbol: 'USDC' });
  });

  it('only parses three-topic, 32-byte transfers', () => {
    expect(parseErc20Transfer(nft)).toBeUndefined();
    expect(parseErc20Transfer({ ...erc20In, data: '0x' })).toBeUndefined();
    expect(parseErc20Transfer(erc20In)?.amount).toBe(1_000_000n);
  });

  it('decodes ABI strings and bytes32 symbols, and drops anything unprintable', () => {
    expect(decodeAbiString('0x' + word('20').slice(2) + word('3').slice(2) + Buffer.from('DAI').toString('hex').padEnd(64, '0'))).toBe('DAI');
    expect(decodeAbiString('0x' + Buffer.from('MKR').toString('hex').padEnd(64, '0'))).toBe('MKR');
    expect(decodeAbiString('0x' + word('20').slice(2) + word('6').slice(2) + Buffer.from('<b>x</b>').toString('hex').padEnd(64, '0'))).toBe('bx');
    expect(decodeAbiString('0x' + word('ffffffff').slice(2) + word('3').slice(2))).toBeUndefined();
    expect(decodeAbiString('nonsense')).toBeUndefined();
  });
});

describe('address validation', () => {
  // Before: a base58check string of 32 bytes (36 bytes raw) was accepted as a Solana address.
  it('rejects a 36-byte base58check string as a Solana address', () => {
    const checked = base58check(sha256).encode(new Uint8Array(32).fill(7));
    expect(() => validateAddress('sol', 'testnet', checked)).toThrow(/32-byte/);
  });

  // Before: an all-caps address, which EIP-55 treats as un-checksummed, was called a typo.
  it('accepts an all-uppercase EVM address and still rejects a wrong mixed-case one', () => {
    expect(validateAddress('eth', 'testnet', '0x9858EFFD232B4033E47D90003D41EC34ECAEDA94')).toBe('0x9858EfFD232B4033E47d90003D41EC34EcaEda94');
    expect(() => validateAddress('eth', 'testnet', '0x9858EfFD232B4033E47d90003D41EC34EcaEda95')).toThrow(/checksum/);
  });
});

describe('keystore', () => {
  // Before: decrypt took the iteration count from the stored record with no bounds.
  it('refuses a stored KDF cost outside 100k..10M', async () => {
    const rec = await encryptVault({ v: 1, mnemonic: vectors.mnemonic, createdAt: 1 }, { passphrase: PASS, iterations: 100_000 });
    await expect(decryptVault({ ...rec, kdf: { ...rec.kdf, iterations: 1 } }, PASS)).rejects.toThrow(/KDF cost/);
    await expect(decryptVault({ ...rec, kdf: { ...rec.kdf, iterations: 1e12 } }, PASS)).rejects.toThrow(/KDF cost/);
    await expect(decryptVault({ ...rec, kdf: { ...rec.kdf, iterations: Number.NaN } }, PASS)).rejects.toThrow(/KDF cost/);
  });
});

describe('wallet client', () => {
  // Before: a mainnet WIF imported into a testnet wallet was silently used on testnet.
  it('refuses a WIF key for the other Bitcoin network', async () => {
    const client = new WalletClient({ store: new MemoryStore() });
    await client.init();
    const mainnetWif = 'KwDiBf89QgGbjEhKnhXJuH7LrciVrZi3qYjgd9M7rFU73sVHnoWn';
    await expect(client.importPrivateKey({ passphrase: PASS, chain: 'btc', key: mainnetWif, iterations: 100_000 })).rejects.toThrow(/Bitcoin mainnet/);
  });

  // Before: send() signed any preview, even one built for another account.
  it('refuses to send a preview built for another account', async () => {
    const mock = await startMockNode();
    cleanups.push(mock.close);
    const client = new WalletClient({ store: new MemoryStore() });
    await client.init();
    await client.importMnemonic({ passphrase: PASS, mnemonic: vectors.mnemonic, iterations: 100_000 });
    await client.updateChainSettings('eth', { endpoints: [{ id: 'mock', url: mock.url }] });
    const prepared = await client.prepareSend('eth', ETH_TO, '0.001');
    await expect(client.send('eth', { ...prepared, from: ETH_TO })).rejects.toThrow(/another account or network/);
    await expect(client.send('eth', { ...prepared, mode: 'mainnet' })).rejects.toThrow(/another account or network/);
    expect(mock.broadcasts).toHaveLength(0);
  });
});

describe('endpoint labels', () => {
  // Before: new URL('http://[::1]:8545').hostname is '[::1]', so IPv6 loopback was labelled third-party.
  it('treats loopback as local and anything else as third-party', () => {
    expect(isLocalEndpoint('http://[::1]:8545')).toBe(true);
    expect(isLocalEndpoint('http://127.0.0.1:8545')).toBe(true);
    expect(isLocalEndpoint('http://127.0.0.2:8545')).toBe(true);
    expect(isLocalEndpoint('http://localhost:8899')).toBe(true);
    expect(isLocalEndpoint('http://node.localhost:8899')).toBe(true);
    expect(isLocalEndpoint('https://ethereum-sepolia-rpc.publicnode.com')).toBe(false);
    expect(isLocalEndpoint('http://127.0.0.1.example.com')).toBe(false);
    expect(isLocalEndpoint('not a url')).toBe(false);
  });
});
