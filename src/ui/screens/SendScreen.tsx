import { useState } from 'react';
import { CHAIN_DEFS } from '../../core/chains/defs';
import type { WalletClient } from '../../core/client';
import type { ChainId, PreparedTx, SendResult } from '../../core/types';
import { hostOf, shorten } from '../format';
import { formatChainAmount } from '../../core/amounts';

export function SendScreen({ client, initialChain, onSent }: { client: WalletClient; initialChain: ChainId; onSent: () => void }) {
  const accounts = client.accounts();
  const [chain, setChain] = useState<ChainId>(initialChain);
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [prepared, setPrepared] = useState<PreparedTx | null>(null);
  const [result, setResult] = useState<SendResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const def = CHAIN_DEFS[chain];
  const account = accounts.find((a) => a.chain === chain);

  async function estimate() {
    setBusy(true);
    setError(null);
    setPrepared(null);
    setResult(null);
    try {
      setPrepared(await client.prepareSend(chain, to, amount));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function broadcast() {
    if (!prepared) return;
    setBusy(true);
    setError(null);
    try {
      const sent = await client.send(chain, prepared);
      setResult(sent);
      setPrepared(null);
      onSent();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="screen">
      <div className="card form">
        <h2>Send</h2>
        <label>
          Chain
          <select
            value={chain}
            onChange={(e) => {
              setChain(e.target.value as ChainId);
              setPrepared(null);
              setResult(null);
            }}
          >
            {accounts.map((a) => (
              <option key={a.chain} value={a.chain}>
                {CHAIN_DEFS[a.chain].name} ({client.getSettings().chains[a.chain].mode})
              </option>
            ))}
          </select>
        </label>
        {account ? (
          <p className="hint">
            from <code>{shorten(account.address, 12, 8)}</code>
          </p>
        ) : null}
        <label>
          To
          <input value={to} onChange={(e) => { setTo(e.target.value); setPrepared(null); }} spellCheck={false} autoComplete="off" placeholder={`${def.symbol} address`} />
        </label>
        <label>
          Amount ({def.symbol})
          <input value={amount} onChange={(e) => { setAmount(e.target.value); setPrepared(null); }} inputMode="decimal" autoComplete="off" placeholder="0.0" />
        </label>
        {error ? <div className="error" role="alert">{error}</div> : null}
        <div className="row">
          <button type="button" className="primary" onClick={estimate} disabled={busy || !to || !amount}>
            {busy ? 'Asking the node…' : 'Estimate fee'}
          </button>
        </div>
        <p className="hint">The fee comes from your node, not from a table in this app. Nothing is signed until you confirm.</p>
      </div>

      {prepared ? (
        <div className="card preview" data-testid="preview">
          <h2>Preview</h2>
          <dl>
            <dt>From</dt>
            <dd><code>{prepared.from}</code></dd>
            <dt>To</dt>
            <dd><code>{prepared.to}</code></dd>
            <dt>Amount</dt>
            <dd>
              {prepared.amountFormatted} {def.symbol}
            </dd>
            <dt>Maximum fee</dt>
            <dd>
              {prepared.fee.feeFormatted} {def.symbol}
            </dd>
            <dt>Total at most</dt>
            <dd>
              {formatChainAmount(prepared.totalBaseUnits, chain)} {def.symbol}
            </dd>
          </dl>
          <ul className="breakdown">
            {prepared.fee.breakdown.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {prepared.warnings.map((w) => (
            <div className="warn-box" key={w}>
              {w}
            </div>
          ))}
          <p className="hint">
            Signing happens in this tab with the key derived from your vault. The signed transaction goes to the node you configured,
            and nowhere else.
          </p>
          <div className="row">
            <button type="button" className="primary" onClick={broadcast} disabled={busy}>
              {busy ? 'Signing and broadcasting…' : 'Sign locally and broadcast'}
            </button>
            <button type="button" className="ghost" onClick={() => setPrepared(null)} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {result ? (
        <div className="card success" data-testid="sent">
          <h2>Broadcast</h2>
          <p>
            The node accepted the transaction. The id below is computed from the signed bytes, not taken from the node. It is not a confirmation: check it on a block explorer you
            trust, or wait for your own node to include it in a block.
          </p>
          <code className="full" data-testid="sent-hash">{result.hash}</code>
          {result.warning ? (
            <div className="warn-box" role="alert">
              {result.warning}
            </div>
          ) : null}
          <p className="endpoint-line">
            sent through <code>{hostOf(result.endpoint)}</code>
          </p>
        </div>
      ) : null}
    </div>
  );
}
