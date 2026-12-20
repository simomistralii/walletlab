import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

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
  sendResult?: string;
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
          return opts.sendResult ?? '0x' + 'ab'.repeat(32);
        case 'eth_getLogs':
          return [];
        case 'getblockchaininfo':
          return { chain: opts.bitcoinChain ?? 'test', blocks: 2_500_000, headers: 2_500_000, pruned: false };
        case 'scantxoutset':
          return {
            success: true,
            total_amount: 0.5,
            unspents: [
              { txid: 'aa'.repeat(32), vout: 0, scriptPubKey: '0014' + '11'.repeat(20), amount: 0.3, height: 2_400_000 },
              { txid: 'bb'.repeat(32), vout: 1, scriptPubKey: '0014' + '11'.repeat(20), amount: 0.2, height: 2_450_000 },
            ],
          };
        case 'estimatesmartfee':
          return { feerate: opts.feeRateBtcPerKvB ?? 0.00002, blocks: 6 };
        case 'sendrawtransaction':
          broadcasts.push({ method, params, path: req.url ?? '/' });
          return opts.sendResult ?? 'cc'.repeat(32);
        case 'getrawtransaction':
          return { confirmations: 3, blockhash: 'dd'.repeat(32) };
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
          broadcasts.push({ method, params, path: req.url ?? '/' });
          return opts.sendResult ?? '5' + 'sig'.padEnd(86, 'x');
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
