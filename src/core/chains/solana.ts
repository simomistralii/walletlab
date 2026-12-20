import type { ChainAdapter, SendRequest } from './adapter';
import { validateAddress } from './validate';
import type { ChainSettings, HistoryItem, PreparedTx, SendResult } from '../types';
import type { RpcPool } from '../net/pool';
import { signSolanaTransfer, solanaMessageForFee } from '../sign/solana';
import { formatChainAmount } from '../amounts';

const DEFAULT_FEE = 5000n;

interface SignatureInfo {
  signature: string;
  slot: number;
  blockTime?: number | null;
  err?: unknown;
  memo?: string | null;
}

export const solanaAdapter: ChainAdapter = {
  id: 'sol',

  async health(pool, settings) {
    const health = await pool.call<string>('getHealth');
    const version = await pool.call<{ 'solana-core'?: string }>('getVersion');
    const slot = await pool.call<number>('getSlot');
    const ok = health.result === 'ok';
    pool.markChainCheck(ok ? 'ok' : 'mismatch', ok ? undefined : `node health is "${health.result}"`);
    return {
      ok,
      height: String(slot.result),
      chainCheck: ok ? 'ok' : 'mismatch',
      detail: ok ? `Solana node ${version.result?.['solana-core'] ?? ''} on ${settings.mode === 'testnet' ? 'devnet' : 'mainnet-beta'}`.trim() : `node health: ${health.result}`,
    };
  },

  async balance(pool, _settings, address) {
    const { result } = await pool.call<{ context: unknown; value: number }>('getBalance', [address]);
    return { baseUnits: String(result.value), detail: 'getBalance' };
  },

  async prepare(pool, settings, address, req: SendRequest): Promise<PreparedTx> {
    const to = validateAddress('sol', settings.mode, req.to);
    const lamports = BigInt(req.amountBaseUnits);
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
    const bal = await pool.call<{ value: number }>('getBalance', [address]);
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
    const signed = await signSolanaTransfer(
      {
        to: prepared.to,
        lamports: BigInt(prepared.params.lamports ?? prepared.amountBaseUnits),
        recentBlockhash: prepared.params.recentBlockhash ?? '',
      },
      privateKey,
    );
    const { result, endpoint } = await pool.call<string>('sendRawTransaction', [signed.base64, { encoding: 'base64', preflightCommitment: 'confirmed' }]);
    return { chain: 'sol', hash: result, endpoint, broadcastAt: Date.now() };
  },

  async history(pool, settings, address, journal): Promise<HistoryItem[]> {
    const items: HistoryItem[] = [...journal];
    try {
      const { result } = await pool.call<SignatureInfo[]>('getSignaturesForAddress', [address, { limit: 20 }]);
      for (const sig of result) {
        let amount: string | undefined;
        let counterparty: string | undefined;
        try {
          const tx = await pool.call<{
            meta?: { preBalances: number[]; postBalances: number[]; err?: unknown } | null;
            transaction: { message: { accountKeys: Array<string | { pubkey: string }> } };
          }>('getTransaction', [sig.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }]);
          const keys = tx.result.transaction.message.accountKeys.map((k) => (typeof k === 'string' ? k : k.pubkey));
          const index = keys.indexOf(address);
          const meta = tx.result.meta;
          if (index >= 0 && meta) {
            const delta = BigInt(meta.postBalances[index] ?? 0) - BigInt(meta.preBalances[index] ?? 0);
            amount = (delta < 0n ? -delta : delta).toString();
            counterparty = keys.find((k, i) => i !== index && i !== 0);
          }
        } catch {
          // getTransaction can be pruned on a public endpoint; the signature is still worth showing.
        }
        items.push({
          chain: 'sol',
          hash: sig.signature,
          kind: 'unknown' as never,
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
