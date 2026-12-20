import { useCallback, useEffect, useState } from 'react';
import { CHAIN_DEFS } from '../../core/chains/defs';
import type { WalletClient } from '../../core/client';
import type { BalanceResult, ChainId, ChainStatus } from '../../core/types';
import { ConnectionBadge } from '../components/ConnectionBadge';
import { CopyButton } from '../components/CopyButton';
import { hostOf, shorten } from '../format';

interface CardState {
  status?: ChainStatus;
  balance?: BalanceResult;
  error?: string;
  loading?: boolean;
  showAddress?: boolean;
}

function isThirdParty(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return !(host === '127.0.0.1' || host === 'localhost' || host === '::1');
  } catch {
    return true;
  }
}

export function Dashboard({ client, onSend }: { client: WalletClient; onSend: (chain: ChainId) => void }) {
  const accounts = client.accounts();
  const [state, setState] = useState<Record<string, CardState>>({});

  const refresh = useCallback(
    async (chain: ChainId) => {
      setState((s) => ({ ...s, [chain]: { ...s[chain], loading: true, error: undefined } }));
      try {
        const status = await client.status(chain);
        if (status.chainCheck === 'mismatch') {
          setState((s) => ({ ...s, [chain]: { status, loading: false, error: status.chainCheckDetail ?? 'the node is on a different chain' } }));
          return;
        }
        const balance = await client.balance(chain);
        setState((s) => ({ ...s, [chain]: { status, balance, loading: false } }));
      } catch (err) {
        setState((s) => ({ ...s, [chain]: { ...s[chain], loading: false, error: (err as Error).message } }));
      }
    },
    [client],
  );

  useEffect(() => {
    for (const account of accounts) void refresh(account.chain);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="grid">
      {accounts.map((account) => {
        const def = CHAIN_DEFS[account.chain];
        const card = state[account.chain] ?? {};
        const mode = client.getSettings().chains[account.chain].mode;
        const endpoint = card.balance?.endpoint;
        return (
          <section className="card chain-card" key={account.chain} data-testid={`card-${account.chain}`}>
            <header>
              <div>
                <h2>{def.name}</h2>
                <span className={`tag ${mode}`}>{mode}</span>
                {account.source === 'imported' ? <span className="tag">imported key</span> : null}
              </div>
              <ConnectionBadge status={card.status} />
            </header>

            <div className="balance" data-testid={`balance-${account.chain}`}>
              {card.loading ? (
                <span className="muted">reading the node…</span>
              ) : card.balance ? (
                <>
                  <span className="amount">{card.balance.formatted}</span> <span className="symbol">{def.symbol}</span>
                </>
              ) : (
                <span className="muted">no balance yet</span>
              )}
            </div>

            {card.error ? <div className="error small">{card.error}</div> : null}

            <div className="address-row">
              <code title={account.address}>{shorten(account.address, 10, 8)}</code>
              <CopyButton value={account.address} />
              <button type="button" className="ghost small" onClick={() => setState((s) => ({ ...s, [account.chain]: { ...card, showAddress: !card.showAddress } }))}>
                {card.showAddress ? 'Hide' : 'Receive'}
              </button>
            </div>
            {card.showAddress ? (
              <div className="receive">
                <code className="full">{account.address}</code>
                <p className="hint">
                  {def.family === 'evm'
                    ? 'The same address on every EVM chain; make sure whoever sends knows which network you mean.'
                    : `Only send ${def.symbol} on ${mode === 'testnet' ? 'testnet' : 'mainnet'} to this address.`}
                </p>
              </div>
            ) : null}

            {endpoint ? (
              <p className="endpoint-line">
                answered by <code>{hostOf(endpoint)}</code>{' '}
                {isThirdParty(endpoint) ? <span className="tag warn">third-party public endpoint</span> : <span className="tag">your node</span>}
              </p>
            ) : null}

            <footer>
              <button type="button" className="ghost small" onClick={() => void refresh(account.chain)} disabled={card.loading}>
                {card.loading ? 'Checking…' : 'Refresh'}
              </button>
              <button type="button" className="primary small" onClick={() => onSend(account.chain)}>
                Send
              </button>
            </footer>
          </section>
        );
      })}
    </div>
  );
}
