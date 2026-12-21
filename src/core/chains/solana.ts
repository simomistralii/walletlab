import { reconcileHash, type ChainAdapter, type SendRequest } from './adapter';
import { validateAddress } from './validate';
import type { ChainSettings, HistoryItem, NetworkMode, PreparedTx, SendResult } from '../types';
import type { RpcPool } from '../net/pool';
import { JsonRpcError } from '../net/jsonrpc';
import { signSolanaTransfer, solanaMessageForFee } from '../sign/solana';
import { formatChainAmount } from '../amounts';

const DEFAULT_FEE = 5000n;

/**
 * Solana transactions carry no chain id: the same signature is valid on any cluster
 * that knows the blockhash. The genesis hash is how a node says which cluster it is.
 */
export const SOLANA_GENESIS = {
  mainnet: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',
  devnet: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
  testnet: '4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY',
} as const;

/** Which cluster a genesis hash names, and whether it is acceptable for the configured mode. */
export function classifyGenesis(mode: NetworkMode, genesis: string): { ok: boolean; cluster: string } {
  const cluster =
    genesis === SOLANA_GENESIS.mainnet ? 'mainnet-beta' : genesis === SOLANA_GENESIS.devnet ? 'devnet' : genesis === SOLANA_GENESIS.testnet ? 'testnet' : 'a local or private cluster';
  // Testnet mode accepts devnet, testnet and a local validator (which has its own genesis), never mainnet.
  const ok = mode === 'mainnet' ? cluster === 'mainnet-beta' : cluster !== 'mainnet-beta';
  return { ok, cluster };
}

async function assertCluster(pool: RpcPool, mode: NetworkMode): Promise<string> {
  const { result } = await pool.call<string>('getGenesisHash');
  const { ok, cluster } = classifyGenesis(mode, String(result));
  if (!ok) {
    throw new Error(`refusing to sign: the node is on Solana ${cluster}, but this wallet is configured for ${mode}`);
  }
  return cluster;
}

interface SignatureInfo {
  signature: string;
  slot: number;
  blockTime?: number | null;
  err?: unknown;
  memo?: string | null;
}

/**
 * Broadcast a signed Solana transaction.
 *
 * Agave removed the `sendRawTransaction` alias at some point before 4.4: a current
 * solana-test-validator answers -32601 Method not found for it and takes the
 * transaction through `sendTransaction`. Older nodes only know the old name, so
 * try the current one first and fall back once, only on that specific error.
 */
async function sendRaw(pool: RpcPool, base64: string): Promise<{ result: string; endpoint: string }> {
  const params = [base64, { encoding: 'base64', preflightCommitment: 'confirmed' }];
  try {
    return await pool.call<string>('sendTransaction', params);
  } catch (err) {
    if (err instanceof JsonRpcError && err.code === -32601) {
      return await pool.call<string>('sendRawTransaction', params);
    }
    throw err;
  }
}

export const solanaAdapter: ChainAdapter = {
  id: 'sol',

  async health(pool, settings) {
    const genesis = await pool.call<string>('getGenesisHash');
    const { ok, cluster } = classifyGenesis(settings.mode, String(genesis.result));
    const health = await pool.call<string>('getHealth');
    const version = await pool.call<{ 'solana-core'?: string }>('getVersion');
    const slot = await pool.call<number>('getSlot');
    pool.markChainCheck(ok ? 'ok' : 'mismatch', ok ? undefined : `node is on Solana ${cluster}, expected ${settings.mode === 'mainnet' ? 'mainnet-beta' : 'devnet, testnet or a local validator'}`);
    const healthy = health.result === 'ok';
    return {
      ok: ok && healthy,
      height: String(slot.result),
      chainCheck: ok ? 'ok' : 'mismatch',
      detail: !ok
        ? `this endpoint is Solana ${cluster}, not the ${settings.mode} configured here; the wallet will not sign against it`
        : `Solana node ${version.result?.['solana-core'] ?? ''} on ${cluster}${healthy ? '' : ` (node health: ${String(health.result)})`}`.replace('  ', ' '),
    };
  },

  async balance(pool, _settings, address) {
    const { result } = await pool.call<{ context: unknown; value: number }>('getBalance', [address, { commitment: 'confirmed' }]);
    return { baseUnits: String(result.value), detail: 'getBalance' };
  },

  async prepare(pool, settings, address, req: SendRequest): Promise<PreparedTx> {
    const to = validateAddress('sol', settings.mode, req.to);
    const lamports = BigInt(req.amountBaseUnits);
    if (lamports > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('amount is too large to transfer in one Solana instruction here');
    await assertCluster(pool, settings.mode);
    const blockhashRes = await pool.call<{ value: { blockhash: string; lastValidBlockHeight: number } }>('getLatestBlockhash', [
      { commitment: 'confirmed' },
    ]);
    const recentBlockhash = blockhashRes.result.value.blockhash;
    const warnings: string[] = [];
    let fee = DEFAULT_FEE;
    try {
      const message = await solanaMessageForFee({ to, lamports, recentBlockhash }, new Uint8Array(32).fill(1));
      const feeRes = await pool.call<{ value: number | null }>('getFeeForMessage', [message.base64, { commitment: 'confirmed' }]);
      if (typeof feeRes.result.value === 'number') fee = BigInt(feeRes.result.value);
    } catch {
      warnings.push('the node would not price the message; the 5,000 lamport base fee was assumed');
    }
    const bal = await pool.call<{ value: number }>('getBalance', [address, { commitment: 'confirmed' }]);
    const balance = BigInt(bal.result.value);
    if (balance < lamports + fee) {
      warnings.push(`balance ${formatChainAmount(balance, 'sol')} SOL is below amount + fee (${formatChainAmount(lamports + fee, 'sol')})`);
    }
    return {
      chain: 'sol',
      mode: settings.mode,
      from: address,
      to,
      amountBaseUnits: lamports.toString(),
      amountFormatted: formatChainAmount(lamports, 'sol'),
      fee: {
        chain: 'sol',
        feeBaseUnits: fee.toString(),
        feeFormatted: formatChainAmount(fee, 'sol'),
        breakdown: [`base fee from getFeeForMessage`, `recent blockhash ${recentBlockhash}`],
        params: { recentBlockhash, fee: fee.toString() },
      },
      totalBaseUnits: (lamports + fee).toString(),
      warnings,
      params: { recentBlockhash, lamports: lamports.toString() },
    };
  },

  async signAndBroadcast(pool, settings, prepared, privateKey): Promise<SendResult> {
    // The endpoint can change between the preview and the signature (fallback, settings), so check again.
    await assertCluster(pool, settings.mode);
    const signed = await signSolanaTransfer(
      {
        to: prepared.to,
        lamports: BigInt(prepared.params.lamports ?? prepared.amountBaseUnits),
        recentBlockhash: prepared.params.recentBlockhash ?? '',
      },
      privateKey,
    );
    const { result, endpoint } = await sendRaw(pool, signed.base64);
    return reconcileHash('sol', signed.signature, result, endpoint, false);
  },

  async history(pool, settings, address, journal): Promise<HistoryItem[]> {
    const items: HistoryItem[] = [...journal];
    try {
      const { result } = await pool.call<SignatureInfo[]>('getSignaturesForAddress', [address, { limit: 20 }]);
      for (const sig of result) {
        let amount: string | undefined;
        let counterparty: string | undefined;
        let kind: HistoryItem['kind'] = 'other';
        try {
          const tx = await pool.call<{
            meta?: { preBalances: number[]; postBalances: number[]; err?: unknown } | null;
            transaction: { message: { accountKeys: Array<string | { pubkey: string }> } };
          }>('getTransaction', [sig.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }]);
          const keys = tx.result.transaction.message.accountKeys.map((k) => (typeof k === 'string' ? k : k.pubkey));
          const index = keys.indexOf(address);
          const meta = tx.result.meta;
          if (index >= 0 && meta) {
            const deltaOf = (i: number) => BigInt(meta.postBalances[i] ?? 0) - BigInt(meta.preBalances[i] ?? 0);
            const delta = deltaOf(index);
            amount = (delta < 0n ? -delta : delta).toString();
            kind = delta < 0n ? 'sent' : delta > 0n ? 'received' : 'other';
            // The counterparty is the account whose balance moved the other way the most.
            let best: { key: string; moved: bigint } | undefined;
            keys.forEach((key, i) => {
              if (i === index) return;
              const d = deltaOf(i);
              const moved = delta < 0n ? d : -d;
              if (moved > 0n && (!best || moved > best.moved)) best = { key, moved };
            });
            counterparty = best?.key;
          }
        } catch {
          // getTransaction can be pruned on a public endpoint; the signature is still worth showing.
        }
        items.push({
          chain: 'sol',
          hash: sig.signature,
          kind,
          ...(counterparty ? { counterparty } : {}),
          ...(amount ? { amountBaseUnits: amount } : {}),
          ...(sig.blockTime ? { at: sig.blockTime * 1000 } : {}),
          status: sig.err ? 'failed' : 'confirmed',
          source: 'node',
        });
      }
    } catch {
      // getSignaturesForAddress is rate limited on the public devnet endpoint; the journal still shows.
    }
    return items;
  },
};
