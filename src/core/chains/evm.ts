import { keccak256, toHex } from 'viem';
import type { ChainAdapter, SendRequest } from './adapter';
import { hexToBigInt, reconcileHash, toQuantity } from './adapter';
import { CHAIN_DEFS } from './defs';
import { validateAddress } from './validate';
import type { ChainSettings, FeeEstimate, HistoryItem, PreparedTx, SendResult } from '../types';
import type { RpcPool } from '../net/pool';
import { signEvmTransaction } from '../sign/evm';
import { formatChainAmount } from '../amounts';

const TRANSFER_TOPIC = keccak256(toHex('Transfer(address,address,uint256)'));
const DEFAULT_TIP = 1_000_000_000n; // 1 gwei, only used when the node will not suggest one

function padAddress(address: string): `0x${string}` {
  return `0x${'0'.repeat(24)}${address.slice(2).toLowerCase()}` as `0x${string}`;
}

async function chainIdOf(pool: RpcPool): Promise<number> {
  const { result } = await pool.call<string>('eth_chainId');
  return Number(hexToBigInt(result));
}

export const evmAdapter: ChainAdapter = {
  id: 'eth',

  async health(pool, settings) {
    const expected = CHAIN_DEFS[settings.chain].evmChainId?.[settings.mode];
    const actual = await pool.call<string>('eth_chainId');
    const height = await pool.call<string>('eth_blockNumber');
    const actualNum = Number(hexToBigInt(actual.result));
    const expectedNum = expected ? Number(hexToBigInt(expected)) : NaN;
    const ok = expected ? actualNum === expectedNum : true;
    pool.markChainCheck(ok ? 'ok' : 'mismatch', ok ? undefined : `node reports chain id ${actualNum}, expected ${expectedNum}`);
    return {
      ok,
      height: String(Number(hexToBigInt(height.result))),
      chainCheck: ok ? 'ok' : 'mismatch',
      detail: ok
        ? `${CHAIN_DEFS[settings.chain].name} node, chain id ${actualNum}`
        : `this endpoint is a different chain (${actualNum}, expected ${expectedNum}); its balances are not yours on this network, and the wallet will not sign against it`,
    };
  },

  async balance(pool, settings, address) {
    const { result, endpoint } = await pool.call<string>('eth_getBalance', [address, 'latest']);
    const baseUnits = hexToBigInt(result).toString();
    return { baseUnits, detail: endpoint };
  },

  async prepare(pool, settings, address, req: SendRequest): Promise<PreparedTx> {
    const def = CHAIN_DEFS[settings.chain];
    const to = validateAddress(settings.chain, settings.mode, req.to);
    const value = BigInt(req.amountBaseUnits);
    const expectedChain = def.evmChainId?.[settings.mode];
    const chainId = await chainIdOf(pool);
    if (expectedChain && chainId !== Number(hexToBigInt(expectedChain))) {
      throw new Error(`refusing to sign: the node reports chain id ${chainId}, but this wallet is configured for ${settings.chain} ${settings.mode} (${Number(hexToBigInt(expectedChain))})`);
    }
    const nonceHex = await pool.call<string>('eth_getTransactionCount', [address, 'pending']);
    const nonce = Number(hexToBigInt(nonceHex.result));
    const block = await pool.call<{ baseFeePerGas?: string } | null>('eth_getBlockByNumber', ['latest', false]);
    const baseFee = block.result?.baseFeePerGas ? hexToBigInt(block.result.baseFeePerGas) : undefined;
    const warnings: string[] = [];

    let gas: bigint;
    try {
      const est = await pool.call<string>('eth_estimateGas', [{ from: address, to, value: toQuantity(value) }]);
      gas = hexToBigInt(est.result);
    } catch {
      gas = 21_000n;
      warnings.push('the node would not estimate gas; 21,000 (a plain transfer) was assumed');
    }

    const params: Record<string, string> = { chainId: String(chainId), nonce: String(nonce), gas: gas.toString() };
    let fee: bigint;
    const breakdown: string[] = [`gas limit ${gas}`];
    if (baseFee !== undefined) {
      let tip: bigint;
      try {
        const tipHex = await pool.call<string>('eth_maxPriorityFeePerGas');
        tip = hexToBigInt(tipHex.result);
      } catch {
        tip = DEFAULT_TIP;
        warnings.push('the node did not suggest a priority fee; 1 gwei was used');
      }
      const maxFee = baseFee * 2n + tip;
      fee = gas * maxFee;
      params.maxFeePerGas = maxFee.toString();
      params.maxPriorityFeePerGas = tip.toString();
      params.type = 'eip1559';
      breakdown.push(`base fee ${baseFee} wei`, `priority fee ${tip} wei`, `max fee ${maxFee} wei`, 'worst case: 2x base fee + priority');
    } else {
      const priceHex = await pool.call<string>('eth_gasPrice');
      const price = hexToBigInt(priceHex.result);
      fee = gas * price;
      params.gasPrice = price.toString();
      params.type = 'legacy';
      breakdown.push(`gas price ${price} wei`, 'the node reported no base fee, so this is a legacy transaction');
    }

    const bal = await pool.call<string>('eth_getBalance', [address, 'latest']);
    const balance = hexToBigInt(bal.result);
    if (balance < value + fee) {
      warnings.push(`balance ${formatChainAmount(balance, settings.chain)} ${def.symbol} is below amount + maximum fee (${formatChainAmount(value + fee, settings.chain)})`);
    }

    return {
      chain: settings.chain,
      mode: settings.mode,
      from: address,
      to,
      amountBaseUnits: value.toString(),
      amountFormatted: formatChainAmount(value, settings.chain),
      fee: { chain: settings.chain, feeBaseUnits: fee.toString(), feeFormatted: formatChainAmount(fee, settings.chain), breakdown, params },
      totalBaseUnits: (value + fee).toString(),
      warnings,
      params: { ...params, to, value: value.toString() },
    };
  },

  async signAndBroadcast(pool, settings, prepared, privateKey): Promise<SendResult> {
    const p = prepared.params;
    const chainId = Number(p.chainId);
    // The endpoint can change between the preview and the signature (fallback, settings), so check again.
    const nodeChainId = await chainIdOf(pool);
    if (nodeChainId !== chainId) {
      throw new Error(`refusing to broadcast: the node now reports chain id ${nodeChainId}, the preview was built for ${chainId}`);
    }
    const signed = await signEvmTransaction(
      {
        chainId,
        nonce: Number(p.nonce),
        to: prepared.to as `0x${string}`,
        value: BigInt(p.value ?? prepared.amountBaseUnits),
        gas: BigInt(p.gas ?? '21000'),
        ...(p.type === 'eip1559'
          ? { maxFeePerGas: BigInt(p.maxFeePerGas ?? '0'), maxPriorityFeePerGas: BigInt(p.maxPriorityFeePerGas ?? '0') }
          : { gasPrice: BigInt(p.gasPrice ?? '0') }),
      },
      privateKey,
    );
    const { result, endpoint } = await pool.call<string>('eth_sendRawTransaction', [signed]);
    return reconcileHash(settings.chain, keccak256(signed), result, endpoint, true);
  },

  async history(pool, settings, address, journal): Promise<HistoryItem[]> {
    const items: HistoryItem[] = [...journal];
    const blockHex = await pool.call<string>('eth_blockNumber');
    const latest = Number(hexToBigInt(blockHex.result));
    const span = Math.max(1, settings.logScanBlocks ?? 2000);
    const fromBlock = Math.max(0, latest - span + 1);
    const me = padAddress(address);
    const queries: unknown[][] = [
      [{ fromBlock: toQuantity(BigInt(fromBlock)), toBlock: toQuantity(BigInt(latest)), topics: [TRANSFER_TOPIC, null, me] }],
      [{ fromBlock: toQuantity(BigInt(fromBlock)), toBlock: toQuantity(BigInt(latest)), topics: [TRANSFER_TOPIC, me] }],
    ];
    const seen = new Set<string>();
    const tokens = new Map<string, { decimals?: number; symbol?: string }>();
    for (const params of queries) {
      let logs: EvmLog[];
      try {
        ({ result: logs } = await pool.call<EvmLog[]>('eth_getLogs', params));
      } catch {
        // eth_getLogs is not supported by every endpoint, and a public one may cap the range.
        continue;
      }
      for (const log of Array.isArray(logs) ? logs : []) {
        const transfer = parseErc20Transfer(log);
        // ERC-721 uses the same event signature with the token id indexed; it is not an amount.
        if (!transfer) continue;
        const key = `${log.transactionHash}:${log.logIndex}`;
        if (seen.has(key)) continue; // a transfer to yourself matches both queries
        seen.add(key);
        const outgoing = transfer.from === me;
        const token = log.address.toLowerCase();
        if (!tokens.has(token)) tokens.set(token, await tokenInfo(pool, token));
        items.push({
          chain: settings.chain,
          hash: log.transactionHash,
          logIndex: log.logIndex,
          kind: outgoing ? 'sent' : 'received',
          counterparty: `0x${(outgoing ? transfer.to : transfer.from).slice(26)}`,
          amountBaseUnits: transfer.amount.toString(),
          token: { address: log.address, ...tokens.get(token) },
          status: 'confirmed',
          source: 'node',
          note: `token transfer found by eth_getLogs in the last ${span} blocks`,
        });
      }
    }
    return items;
  },
};

interface EvmLog {
  transactionHash: string;
  topics: string[];
  data: string;
  blockNumber: string;
  address: string;
  logIndex: string;
}

/** An ERC-20 Transfer has exactly three topics and a 32-byte amount in data. */
export function parseErc20Transfer(log: EvmLog): { from: string; to: string; amount: bigint } | undefined {
  if (!Array.isArray(log.topics) || log.topics.length !== 3) return undefined;
  if (typeof log.data !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(log.data)) return undefined;
  const [, from, to] = log.topics.map((t) => String(t).toLowerCase());
  if (!from || !to) return undefined;
  return { from, to, amount: BigInt(log.data) };
}

const DECIMALS_SELECTOR = '0x313ce567';
const SYMBOL_SELECTOR = '0x95d89b41';

/** Read decimals() and symbol() from the token, through the same node. Either may be missing. */
async function tokenInfo(pool: RpcPool, token: string): Promise<{ decimals?: number; symbol?: string }> {
  const out: { decimals?: number; symbol?: string } = {};
  try {
    const { result } = await pool.call<string>('eth_call', [{ to: token, data: DECIMALS_SELECTOR }, 'latest']);
    const d = hexToBigInt(result);
    if (d <= 36n) out.decimals = Number(d);
  } catch {
    // not every token implements decimals()
  }
  try {
    const { result } = await pool.call<string>('eth_call', [{ to: token, data: SYMBOL_SELECTOR }, 'latest']);
    const symbol = decodeAbiString(result);
    if (symbol) out.symbol = symbol;
  } catch {
    // symbol() is optional in ERC-20
  }
  return out;
}

/** Decode an ABI string return value, or a bytes32 one, keeping only safe printable characters. */
export function decodeAbiString(hex: string): string | undefined {
  if (typeof hex !== 'string' || !/^0x([0-9a-fA-F]{2})*$/.test(hex)) return undefined;
  const bytes = Uint8Array.from((hex.slice(2).match(/../g) ?? []).map((b) => parseInt(b, 16)));
  let raw: Uint8Array;
  if (bytes.length >= 64) {
    const offset = Number(BigInt('0x' + hex.slice(2, 66)));
    const lenStart = offset;
    if (lenStart + 32 > bytes.length) return undefined;
    const len = Number(BigInt('0x' + hex.slice(2 + lenStart * 2, 2 + (lenStart + 32) * 2)));
    if (len > 64 || lenStart + 32 + len > bytes.length) return undefined;
    raw = bytes.slice(lenStart + 32, lenStart + 32 + len);
  } else if (bytes.length === 32) {
    const end = bytes.indexOf(0);
    raw = bytes.slice(0, end < 0 ? 32 : end);
  } else {
    return undefined;
  }
  const text = new TextDecoder('utf-8', { fatal: false }).decode(raw);
  const clean = text.replace(/[^\p{L}\p{N}._\-]/gu, '').slice(0, 16);
  return clean || undefined;
}
