import { reconcileHash, type ChainAdapter, type SendRequest } from './adapter';
import { CHAIN_DEFS } from './defs';
import { validateAddress } from './validate';
import type { ChainSettings, HistoryItem, PreparedTx, SendResult } from '../types';
import type { RpcPool } from '../net/pool';
import { DUST_LIMIT, estimateVsize, outputVbytes, signBitcoinTransaction, type BitcoinUtxo } from '../sign/bitcoin';
import { formatChainAmount } from '../amounts';

const SAT_PER_BTC = 100_000_000n;

interface ScanUnspent {
  txid: string;
  vout: number;
  scriptPubKey: string;
  amount: number | string;
  height: number;
}

interface ScanResult {
  success: boolean;
  total_amount?: number | string;
  unspents?: ScanUnspent[];
}

function btcToSat(value: number | string): bigint {
  // Bitcoin Core reports BTC as a JSON number or string; convert through a decimal string, never through float math.
  const s = typeof value === 'number' ? value.toFixed(8) : value;
  const [whole = '0', frac = ''] = s.split('.');
  return BigInt(whole) * SAT_PER_BTC + BigInt((frac + '00000000').slice(0, 8));
}

async function scanUtxos(pool: RpcPool, address: string): Promise<{ utxos: BitcoinUtxo[]; total: bigint }> {
  const { result } = await pool.call<ScanResult>('scantxoutset', ['start', [`addr(${address})`]], { timeoutMs: 120_000 });
  if (!result?.success) throw new Error('the node did not complete the UTXO scan (scantxoutset). Is this a full node with an unpruned UTXO set?');
  const utxos = (result.unspents ?? []).map((u) => ({
    txid: u.txid,
    vout: u.vout,
    value: btcToSat(u.amount),
    scriptPubKeyHex: u.scriptPubKey,
  }));
  const total = utxos.reduce((n, u) => n + u.value, 0n);
  return { utxos, total };
}

async function assertChain(pool: RpcPool, mode: ChainSettings['mode']): Promise<void> {
  const { result } = await pool.call<{ chain: string }>('getblockchaininfo');
  const expected = CHAIN_DEFS.btc.bitcoinChain?.[mode];
  if (expected && result?.chain !== expected) {
    throw new Error(`refusing to sign: the node is on Bitcoin "${String(result?.chain)}", but this wallet is configured for ${mode} ("${expected}")`);
  }
}

export const bitcoinAdapter: ChainAdapter = {
  id: 'btc',

  async health(pool, settings) {
    const { result } = await pool.call<{ chain: string; blocks: number; pruned?: boolean; subversion?: string }>('getblockchaininfo');
    const expected = CHAIN_DEFS.btc.bitcoinChain?.[settings.mode];
    const ok = expected ? result.chain === expected : true;
    pool.markChainCheck(ok ? 'ok' : 'mismatch', ok ? undefined : `node is on chain "${result.chain}", expected "${expected}"`);
    return {
      ok,
      height: String(result.blocks),
      chainCheck: ok ? 'ok' : 'mismatch',
      detail: ok
        ? `Bitcoin Core on ${result.chain}${result.pruned ? ' (pruned: scantxoutset still works, txindex does not)' : ''}`
        : `this node is on "${result.chain}", not "${expected}" for the selected network; the wallet will not sign against it`,
    };
  },

  async balance(pool, settings, address) {
    const { utxos, total } = await scanUtxos(pool, address);
    return { baseUnits: total.toString(), detail: `${utxos.length} UTXO${utxos.length === 1 ? '' : 's'} from scantxoutset` };
  },

  async prepare(pool, settings, address, req: SendRequest): Promise<PreparedTx> {
    const to = validateAddress('btc', settings.mode, req.to);
    const amount = BigInt(req.amountBaseUnits);
    await assertChain(pool, settings.mode);
    if (amount < DUST_LIMIT) throw new Error(`amount is below the ${DUST_LIMIT} satoshi dust limit`);
    const warnings: string[] = [];

    let satPerVb10 = 10n; // 1.0 sat/vB fallback
    let feeSource = 'node estimate';
    try {
      const { result } = await pool.call<{ feerate?: number; errors?: string[]; blocks?: number }>('estimatesmartfee', [6]);
      if (typeof result.feerate === 'number' && result.feerate > 0) {
        // feerate is BTC per 1000 vbytes. sat/vB * 10 = feerate * 1e6.
        satPerVb10 = BigInt(Math.ceil(result.feerate * 1_000_000));
        feeSource = `estimatesmartfee for ${result.blocks ?? 6} blocks (${(satPerVb10 / 10n).toString()} sat/vB)`;
      } else {
        warnings.push('the node has no fee estimate (it needs more mempool history); 1 sat/vB was assumed');
        feeSource = 'fallback 1 sat/vB';
      }
    } catch {
      warnings.push('the node refused estimatesmartfee; 1 sat/vB was assumed');
      feeSource = 'fallback 1 sat/vB';
    }

    const { utxos, total } = await scanUtxos(pool, address);
    if (utxos.length === 0) throw new Error('this address has no spendable UTXOs according to the node');
    const sorted = [...utxos].sort((a, b) => (b.value > a.value ? 1 : b.value < a.value ? -1 : 0));
    const destVbytes = outputVbytes(to);
    const selected: BitcoinUtxo[] = [];
    let sum = 0n;
    let fee = 0n;
    let hasChange = false;
    let covered = false;
    for (const utxo of sorted) {
      selected.push(utxo);
      sum += utxo.value;
      const feeWithChange = (BigInt(estimateVsize(selected.length, 2, destVbytes)) * satPerVb10 + 9n) / 10n;
      const feeNoChange = (BigInt(estimateVsize(selected.length, 1, destVbytes)) * satPerVb10 + 9n) / 10n;
      if (sum >= amount + feeWithChange && sum - amount - feeWithChange > DUST_LIMIT) {
        fee = feeWithChange;
        hasChange = true;
        covered = true;
        break;
      }
      if (sum >= amount + feeNoChange) {
        // Without a change output, whatever is left over goes to the miner. Count it as
        // fee, so the preview shows what the transaction really pays.
        fee = sum - amount;
        hasChange = false;
        covered = true;
        break;
      }
    }
    const vsize = estimateVsize(selected.length, hasChange ? 2 : 1, destVbytes);
    const required = amount + (covered ? fee : (BigInt(estimateVsize(selected.length, 1, destVbytes)) * satPerVb10 + 9n) / 10n);
    if (!covered) {
      throw new Error(
        `not enough funds: the address holds ${formatChainAmount(total, 'btc')} BTC, this transaction needs ${formatChainAmount(required, 'btc')} BTC including the fee`,
      );
    }
    const minimumFee = (BigInt(vsize) * satPerVb10 + 9n) / 10n;
    if (!hasChange && fee > minimumFee) {
      warnings.push(`no change output: the ${formatChainAmount(fee - minimumFee, 'btc')} BTC left over would be dust, so it is added to the fee`);
    }
    const change = sum - amount - fee;
    const changeAddress = address;

    return {
      chain: 'btc',
      mode: settings.mode,
      from: address,
      to,
      amountBaseUnits: amount.toString(),
      amountFormatted: formatChainAmount(amount, 'btc'),
      fee: {
        chain: 'btc',
        feeBaseUnits: fee.toString(),
        feeFormatted: formatChainAmount(fee, 'btc'),
        breakdown: [`${feeSource}`, `estimated size ${vsize} vB`, `${selected.length} input${selected.length === 1 ? '' : 's'}`, hasChange ? `change ${formatChainAmount(change, 'btc')} BTC` : 'no change output (it would be dust)'],
        params: { satPerVb10: satPerVb10.toString(), vsize: String(vsize) },
      },
      totalBaseUnits: required.toString(),
      warnings,
      params: {
        utxos: JSON.stringify(selected.map((u) => ({ txid: u.txid, vout: u.vout, value: u.value.toString(), scriptPubKeyHex: u.scriptPubKeyHex }))),
        amount: amount.toString(),
        fee: fee.toString(),
        change: hasChange ? change.toString() : '0',
        changeAddress,
        to,
      },
    };
  },

  async signAndBroadcast(pool, settings, prepared, privateKey): Promise<SendResult> {
    await assertChain(pool, settings.mode);
    const utxos = JSON.parse(prepared.params.utxos ?? '[]') as Array<{ txid: string; vout: number; value: string; scriptPubKeyHex: string }>;
    const outputs = [{ address: prepared.to, value: BigInt(prepared.params.amount ?? prepared.amountBaseUnits) }];
    const change = BigInt(prepared.params.change ?? '0');
    if (change > 0n) outputs.push({ address: prepared.params.changeAddress ?? prepared.from, value: change });
    const signed = signBitcoinTransaction({
      utxos: utxos.map((u) => ({ txid: u.txid, vout: u.vout, value: BigInt(u.value), scriptPubKeyHex: u.scriptPubKeyHex })),
      outputs,
      privateKey,
      mode: settings.mode,
    });
    const { result, endpoint } = await pool.call<string>('sendrawtransaction', [signed.hex]);
    return reconcileHash('btc', signed.txid, result, endpoint, true);
  },

  async history(pool, settings, address, journal): Promise<HistoryItem[]> {
    const items: HistoryItem[] = [];
    for (const entry of journal) {
      let status: HistoryItem['status'] = entry.status;
      let confirmations: number | undefined;
      try {
        const { result } = await pool.call<{ confirmations?: number; blockhash?: string } | null>('getrawtransaction', [entry.hash, true]);
        if (result) {
          confirmations = result.confirmations ?? (result.blockhash ? 1 : 0);
          status = confirmations > 0 ? 'confirmed' : 'pending';
        }
      } catch {
        // Without txindex, a confirmed transaction is not readable by txid. Keep the journal status.
      }
      items.push({ ...entry, status, ...(confirmations !== undefined ? { confirmations } : {}) });
    }
    return items;
  },
};
