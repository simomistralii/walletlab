import { useState } from 'react';
import { CHAIN_DEFS } from '../../core/chains/defs';
import type { WalletClient } from '../../core/client';
import type { ChainId, NetworkMode } from '../../core/types';
import { hostOf } from '../format';

function thirdParty(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return !(host === '127.0.0.1' || host === 'localhost' || host === '::1');
  } catch {
    return true;
  }
}

export function SettingsScreen({ client, onChange }: { client: WalletClient; onChange: () => void }) {
  const settings = client.getSettings();
  const [newUrl, setNewUrl] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState<ChainId | null>(null);
  const [statusText, setStatusText] = useState<string | null>(null);

  async function act(fn: () => Promise<void>) {
    setError(null);
    try {
      await fn();
      onChange();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="screen">
      {error ? <div className="error">{error}</div> : null}

      <div className="card">
        <h2>Nodes</h2>
        <p className="hint">
          These are the only hosts this wallet will talk to. Order matters: the first endpoint is tried first, the next ones only
          when it does not answer. Your own node is the intended setup; the presets exist so you can try the app in two minutes,
          and they are third-party public endpoints.
        </p>
        {(Object.keys(CHAIN_DEFS) as ChainId[]).map((chain) => {
          const cfg = settings.chains[chain];
          const def = CHAIN_DEFS[chain];
          return (
            <section className="chain-settings" key={chain} data-testid={`settings-${chain}`}>
              <header className="row spread">
                <h3>{def.name}</h3>
                <div className="row">
                  {(['testnet', 'mainnet'] as NetworkMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      className={`chip ${cfg.mode === mode ? 'active' : ''}`}
                      onClick={() => {
                        if (mode === 'mainnet' && !confirm('Mainnet spends real funds. This software is unaudited and keeps keys in a browser. Continue anyway?')) return;
                        void act(() => client.setMode(chain, mode));
                      }}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </header>
              <p className="hint">{def.endpointNote}</p>
              <ul className="endpoints">
                {cfg.endpoints.map((e, index) => (
                  <li key={e.url}>
                    <div>
                      <code>{e.url}</code>
                      <div className="row">
                        {e.label ? <span className="muted">{e.label}</span> : null}
                        {thirdParty(e.url) ? <span className="tag warn">third-party public endpoint</span> : <span className="tag">local</span>}
                        <span className="muted">priority {index + 1}</span>
                      </div>
                    </div>
                    <div className="row">
                      <button type="button" className="ghost small" onClick={() => void act(() => client.moveEndpoint(chain, e.url, -1))} disabled={index === 0} aria-label={`move ${e.url} up`}>
                        ↑
                      </button>
                      <button
                        type="button"
                        className="ghost small"
                        onClick={() => void act(() => client.moveEndpoint(chain, e.url, 1))}
                        disabled={index === cfg.endpoints.length - 1}
                        aria-label={`move ${e.url} down`}
                      >
                        ↓
                      </button>
                      <button type="button" className="ghost small danger" onClick={() => void act(() => client.removeEndpoint(chain, e.url))}>
                        Remove
                      </button>
                    </div>
                  </li>
                ))}
                {cfg.endpoints.length === 0 ? <li className="muted">No endpoint: this chain cannot read or send anything.</li> : null}
              </ul>
              <div className="row">
                <input
                  placeholder="http://127.0.0.1:8545"
                  value={newUrl[chain] ?? ''}
                  onChange={(e) => setNewUrl({ ...newUrl, [chain]: e.target.value })}
                  spellCheck={false}
                />
                <button
                  type="button"
                  className="ghost"
                  onClick={() =>
                    void act(async () => {
                      await client.addEndpoint(chain, newUrl[chain] ?? '');
                      setNewUrl({ ...newUrl, [chain]: '' });
                    })
                  }
                >
                  Add endpoint
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={async () => {
                    setChecking(chain);
                    setStatusText(null);
                    try {
                      const status = await client.status(chain);
                      setStatusText(
                        `${def.name}: ${status.state}` +
                          (status.activeEndpoint ? ` via ${hostOf(status.activeEndpoint)}` : '') +
                          (status.chainCheck === 'mismatch' ? ` — ${status.chainCheckDetail ?? 'wrong chain'}` : '') +
                          (status.endpoints.some((e) => e.error)
                            ? ` — ${status.endpoints.filter((e) => e.error).map((e) => `${hostOf(e.url)}: ${e.error}`).join('; ')}`
                            : ''),
                      );
                      onChange();
                    } finally {
                      setChecking(null);
                    }
                  }}
                >
                  {checking === chain ? 'Checking…' : 'Test connection'}
                </button>
              </div>
            </section>
          );
        })}
        {statusText ? <div className="info-box">{statusText}</div> : null}
      </div>

      <div className="card">
        <h2>Privacy</h2>
        <label className="check">
          <input type="checkbox" checked={settings.rpcLogEnabled} onChange={(e) => void act(() => client.setRpcLogEnabled(e.target.checked))} />
          Keep a local log of RPC calls (method, endpoint, duration; never keys or signed payloads)
        </label>
        {settings.rpcLogEnabled ? (
          <>
            <ul className="rpc-log">
              {client.getRpcLog().slice(0, 30).map((entry, i) => (
                <li key={`${entry.at}-${i}`}>
                  <code>{entry.method}</code> <span className="muted">{hostOf(entry.endpoint)}</span> {entry.durationMs}ms{' '}
                  {entry.ok ? <span className="tag ok">ok</span> : <span className="tag failed">error</span>}
                </li>
              ))}
              {client.getRpcLog().length === 0 ? <li className="muted">no calls logged yet</li> : null}
            </ul>
            <button type="button" className="ghost small" onClick={() => void act(() => client.clearRpcLog())}>
              Clear the log
            </button>
          </>
        ) : null}
        <p className="hint">
          No analytics, no error reporting, no fonts or scripts from a CDN. The only network requests this app can make are to the
          endpoints listed above; the guard refuses everything else, including redirects.
        </p>
        <label>
          Auto-lock after {settings.autoLockMinutes} minutes
          <input
            type="range"
            min={1}
            max={60}
            value={settings.autoLockMinutes}
            onChange={(e) => void act(() => client.setAutoLockMinutes(Number(e.target.value)))}
          />
        </label>
      </div>

      <div className="card">
        <h2>Danger zone</h2>
        <p className="hint">Deleting removes the encrypted vault, the settings and the local journal from this browser. It does not touch the blockchain.</p>
        <button
          type="button"
          className="ghost danger"
          onClick={async () => {
            if (!confirm('Delete the encrypted vault and everything stored with it?')) return;
            await client.wipe();
            onChange();
          }}
        >
          Delete the wallet from this device
        </button>
      </div>
    </div>
  );
}
