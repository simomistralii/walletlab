import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import * as bitcoin from 'bitcoinjs-lib';
import { keccak256 } from 'viem';
import { Transaction as SolanaTransaction } from '@solana/web3.js';
import { base58 } from '@scure/base';

/** Devnet's genesis hash, so a default mock answers like the cluster the presets point at. */
export const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';

/** The script an addr() descriptor locks to, the way scantxoutset reports it. */
function scriptForDescriptor(descriptor: unknown): string {
  const match = /^addr\((.+)\)$/.exec(String(descriptor));
  if (!match) return '0014' + '11'.repeat(20);
  for (const network of [bitcoin.networks.testnet, bitcoin.networks.bitcoin, bitcoin.networks.regtest]) {
    try {
      return Buffer.from(bitcoin.address.toOutputScript(match[1]!, network)).toString('hex');
    } catch {
      // try the next network
    }
  }
  return '0014' + '11'.repeat(20);
}

/** What a real node answers to a broadcast: the id of the transaction it was given. */
function realTxId(method: string, raw: unknown): string {
  if (method === 'eth_sendRawTransaction') return keccak256(raw as `0x${string}`);
  if (method === 'sendrawtransaction') return bitcoin.Transaction.fromHex(String(raw)).getId();
  const tx = SolanaTransaction.from(new Uint8Array(Buffer.from(String(raw), 'base64')));
  return base58.encode(new Uint8Array(tx.signature ?? []));
}

/**
 * A local JSON-RPC node that speaks the exact method surface this wallet uses.
 * It is a test double, not a blockchain: it exists so the full path (balance,
 * fee estimate, local signing, broadcast, fallback) can be exercised without a
 * devnet binary. Every request is recorded so tests can assert what was asked.
 */
export interface MockCall {
  method: string;
  params: unknown[];
  path: string;
}

export interface MockNodeOptions {
  chainIdHex?: string;
  bitcoinChain?: string;
  balances?: Record<string, string>;
  solLamports?: number;
  feeRateBtcPerKvB?: number;
  /** Answer broadcasts with this instead of the real transaction id: a lying or broken node. */
  sendResult?: string;
  genesisHash?: string;
  /** Override what scantxoutset reports, e.g. coins locked to someone else's script. */
  unspents?: Array<{ txid: string; vout: number; scriptPubKey?: string; amount: number; height: number }>;
  /** Extra eth_getLogs results, returned for every getLogs query. */
  logs?: unknown[];
  /** Fixed answers by method name, checked before the built-in ones. */
  overrides?: Record<string, unknown>;
  /** eth_call answers keyed by the 4-byte selector. */
  ethCall?: Record<string, string>;
  failMethods?: string[];
  rpcErrorMethods?: Record<string, { code: number; message: string }>;
  delayMs?: number;
}

export interface MockNode {
  url: string;
  close(): Promise<void>;
  calls: MockCall[];
  broadcasts: MockCall[];
}

export async function startMockNode(opts: MockNodeOptions = {}): Promise<MockNode> {
  const calls: MockCall[] = [];
  const broadcasts: MockCall[] = [];
  const server: Server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    // A real JSON-RPC node answers CORS preflights; without this the browser refuses the call.
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': 'content-type',
      'access-control-max-age': '600',
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      res.end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as {
      id?: number;
      method?: string;
      params?: unknown[];
    };
    const method = body.method ?? '';
    const params = body.params ?? [];
    calls.push({ method, params, path: req.url ?? '/' });
    if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
    const respond = (payload: unknown, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json', ...cors });
      res.end(JSON.stringify(payload));
    };
    if (opts.failMethods?.includes(method)) {
      res.writeHead(500, { 'content-type': 'text/plain', ...cors });
      res.end('upstream unavailable');
      return;
    }
    const rpcError = opts.rpcErrorMethods?.[method];
    if (rpcError) return respond({ jsonrpc: '2.0', id: body.id, error: rpcError });

    const balanceOf = (address: string, fallback: string) => opts.balances?.[address] ?? opts.balances?.['*'] ?? fallback;
    const result = (() => {
      if (opts.overrides && method in opts.overrides) return opts.overrides[method];
      switch (method) {
        case 'eth_chainId':
          return opts.chainIdHex ?? '0xaa36a7';
        case 'eth_blockNumber':
          return '0x1000';
        case 'eth_getBalance':
          return balanceOf(String(params[0]), '0xde0b6b3a7640000');
        case 'eth_getTransactionCount':
          return '0x7';
        case 'eth_getBlockByNumber':
          return { number: '0x1000', baseFeePerGas: '0x3b9aca00', timestamp: '0x66000000' };
        case 'eth_gasPrice':
          return '0x77359400';
        case 'eth_maxPriorityFeePerGas':
          return '0x3b9aca00';
        case 'eth_estimateGas':
          return '0x5208';
        case 'eth_sendRawTransaction':
          broadcasts.push({ method, params, path: req.url ?? '/' });
          return opts.sendResult ?? realTxId(method, params[0]);
        case 'eth_getLogs':
          return opts.logs ?? [];
        case 'eth_call': {
          const data = String((params[0] as { data?: string } | undefined)?.data ?? '');
          return opts.ethCall?.[data.slice(0, 10)];
        }
        case 'getblockchaininfo':
          return { chain: opts.bitcoinChain ?? 'test', blocks: 2_500_000, headers: 2_500_000, pruned: false };
        case 'scantxoutset': {
          const script = scriptForDescriptor((params[1] as unknown[] | undefined)?.[0]);
          const unspents = (opts.unspents ?? [
            { txid: 'aa'.repeat(32), vout: 0, amount: 0.3, height: 2_400_000 },
            { txid: 'bb'.repeat(32), vout: 1, amount: 0.2, height: 2_450_000 },
          ]).map((u) => ({ ...u, scriptPubKey: u.scriptPubKey ?? script }));
          return { success: true, total_amount: unspents.reduce((n, u) => n + u.amount, 0), unspents };
        }
        case 'estimatesmartfee':
          return { feerate: opts.feeRateBtcPerKvB ?? 0.00002, blocks: 6 };
        case 'sendrawtransaction':
          broadcasts.push({ method, params, path: req.url ?? '/' });
          return opts.sendResult ?? realTxId(method, params[0]);
        case 'getrawtransaction':
          return { confirmations: 3, blockhash: 'dd'.repeat(32) };
        case 'getGenesisHash':
          return opts.genesisHash ?? DEVNET_GENESIS;
        case 'getHealth':
          return 'ok';
        case 'getVersion':
          return { 'solana-core': '2.1.0' };
        case 'getSlot':
          return 123_456;
        case 'getBalance':
          return { context: { slot: 123_456 }, value: opts.solLamports ?? 2_000_000_000 };
        case 'getLatestBlockhash':
          return { context: { slot: 123_456 }, value: { blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 123_999 } };
        case 'getFeeForMessage':
          return { context: { slot: 123_456 }, value: 5000 };
        case 'sendRawTransaction':
        case 'sendTransaction':
          broadcasts.push({ method, params, path: req.url ?? '/' });
          return opts.sendResult ?? realTxId(method, params[0]);
        case 'getSignaturesForAddress':
          return [
            { signature: 'sig-in-1', slot: 123_000, blockTime: 1_766_000_000, err: null },
            { signature: 'sig-out-2', slot: 122_000, blockTime: 1_765_900_000, err: { InstructionError: [0, 'Custom'] } },
          ];
        case 'getTransaction':
          return {
            meta: { preBalances: [1_000_000_000, 500_000_000], postBalances: [990_000_000, 510_000_000], err: null },
            transaction: { message: { accountKeys: ['OurAddress1111111111111111111111111111111', 'Other1111111111111111111111111111111111111'] } },
          };
        default:
          return undefined;
      }
    })();
    if (result === undefined) return respond({ jsonrpc: '2.0', id: body.id, error: { code: -32601, message: `method not found: ${method}` } });
    respond({ jsonrpc: '2.0', id: body.id, result });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    broadcasts,
    close: () =>
      new Promise<void>((resolve) => {
        // Browsers hold keep-alive sockets, and server.close() waits for them forever.
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

/** A port that nothing listens on, for the "endpoint is down" case. */
export async function deadPort(): Promise<number> {
  const s = createServer(() => {});
  await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve));
  const { port } = s.address() as AddressInfo;
  await new Promise<void>((resolve) => s.close(() => resolve()));
  return port;
}
