import { keccak256, toHex } from 'viem';
import type { ChainAdapter, SendRequest } from './adapter';
import { hexToBigInt, toQuantity } from './adapter';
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
        : `this endpoint is a different chain (${actualNum}, expected ${expectedNum}); it was not used`,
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
    return { chain: settings.chain, hash: result, endpoint, broadcastAt: Date.now() };
  },

  async history(pool, settings, address, journal): Promise<HistoryItem[]> {
    const items: HistoryItem[] = [...journal];
    const blockHex = await pool.call<string>('eth_blockNumber');
    const latest = Number(hexToBigInt(blockHex.result));
    const span = Math.max(1, settings.logScanBlocks ?? 2000);
    const fromBlock = Math.max(0, latest - span);
    const padded = padAddress(address);
    const queries: unknown[][] = [
      [{ fromBlock: toQuantity(BigInt(fromBlock)), toBlock: 'latest', topics: [TRANSFER_TOPIC, null, padded] }],
      [{ fromBlock: toQuantity(BigInt(fromBlock)), toBlock: 'latest', topics: [TRANSFER_TOPIC, padded] }],
    ];
    for (const params of queries) {
      try {
        const { result } = await pool.call<
          Array<{ transactionHash: string; topics: string[]; data: string; blockNumber: string; address: string; logIndex: string }>
        >('eth_getLogs', params);
        for (const log of result) {
          const incoming = log.topics[1] === padded;
          items.push({
            chain: settings.chain,
            hash: log.transactionHash,
            kind: 'contract',
            counterparty: `0x${(log.topics[incoming ? 2 : 1] ?? '').slice(26)}`,
            amountBaseUnits: hexToBigInt(log.data).toString(),
            status: 'confirmed',
            source: 'node',
            note: `ERC-20 transfer of token ${log.address} (last ${span} blocks)`,
          });
        }
      } catch {
        // eth_getLogs is not supported by every endpoint, and a public one may cap the range.
      }
    }
    return items;
  },
};
