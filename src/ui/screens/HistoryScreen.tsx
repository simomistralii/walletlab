import { useCallback, useEffect, useState } from 'react';
import { CHAIN_DEFS } from '../../core/chains/defs';
import type { WalletClient } from '../../core/client';
import type { ChainId, HistoryItem } from '../../core/types';
import { formatAmount, formatChainAmount } from '../../core/amounts';
import { shorten, timeAgo } from '../format';

/** A token amount is in the token's own units, never the chain's coin. */
function amountLabel(item: HistoryItem, chain: ChainId, nativeSymbol: string): string {
  if (!item.amountBaseUnits) return '';
  if (!item.token) return `${formatChainAmount(item.amountBaseUnits, chain)} ${nativeSymbol}`;
  const symbol = item.token.symbol ?? `token ${shorten(item.token.address, 6, 4)}`;
  if (item.token.decimals === undefined) return `${item.amountBaseUnits} base units of ${symbol}`;
  return `${formatAmount(BigInt(item.amountBaseUnits), item.token.decimals)} ${symbol}`;
}

export function HistoryScreen({ client }: { client: WalletClient }) {
  const accounts = client.accounts();
  const [chain, setChain] = useState<ChainId>(accounts[0]?.chain ?? 'eth');
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (target: ChainId) => {
      setLoading(true);
      setError(null);
      try {
        setItems(await client.history(target));
      } catch (err) {
        setError((err as Error).message);
        setItems([]);
      } finally {
        setLoading(false);
      }
    },
    [client],
  );

  useEffect(() => {
    void load(chain);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chain]);

  const def = CHAIN_DEFS[chain];
  return (
    <div className="screen">
      <div className="card">
        <div className="row spread">
          <h2>History</h2>
          <select value={chain} onChange={(e) => setChain(e.target.value as ChainId)}>
            {accounts.map((a) => (
              <option key={a.chain} value={a.chain}>
                {CHAIN_DEFS[a.chain].name}
              </option>
            ))}
          </select>
        </div>
        <p className="hint">
          {def.family === 'evm'
            ? 'EVM nodes cannot list the history of an address. This shows what this device sent, plus ERC-20 transfers found in the last blocks by eth_getLogs, in each token’s own units. Native transfers made elsewhere will not appear.'
            : def.family === 'bitcoin'
              ? 'A Bitcoin node without a wallet index cannot list an address history. This shows what this device sent, with confirmations read back from the node.'
              : 'Signatures for this address come from getSignaturesForAddress on your node.'}
        </p>
        {error ? <div className="error small">{error}</div> : null}
        {loading ? <p className="muted">reading…</p> : null}
        {!loading && items.length === 0 ? <p className="muted">nothing yet.</p> : null}
        <ul className="history">
          {items.map((item) => (
            <li key={`${item.hash}-${item.kind}`}>
              <div className="row spread">
                <span className={`tag ${item.status}`}>{item.status}</span>
                <span className="muted">{timeAgo(item.at)}</span>
              </div>
              <div className="row spread">
                <span>
                  {item.token ? 'token ' : ''}
                  {item.kind === 'sent' ? 'sent to' : item.kind === 'received' ? 'received from' : 'transaction'}{' '}
                  {item.counterparty ? <code>{shorten(item.counterparty, 8, 6)}</code> : null}
                </span>
                <span>
                  {item.amountBaseUnits ? amountLabel(item, chain, def.symbol) : ''}
                </span>
              </div>
              <code className="full small">{item.hash}</code>
              {item.note ? <p className="hint">{item.note}</p> : null}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
