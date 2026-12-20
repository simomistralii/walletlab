import { useState } from 'react';
import { SecurityBanner } from '../components/SecurityBanner';
import type { WalletClient } from '../../core/client';

export function Unlock({ client, onUnlocked, onWiped }: { client: WalletClient; onUnlocked: () => void; onWiped: () => void }) {
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <div className="screen onboarding">
      <SecurityBanner />
      <h1>walletlab</h1>
      <p className="lede">Locked. The vault on this device is encrypted with your passphrase.</p>
      <form
        className="card form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await client.unlock(passphrase);
            setPassphrase('');
            onUnlocked();
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          Passphrase
          <input type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="current-password" autoFocus />
        </label>
        {error ? <div className="error" role="alert">{error}</div> : null}
        <div className="row">
          <button type="submit" className="primary" disabled={busy || passphrase.length === 0}>
            Unlock
          </button>
          <button
            type="button"
            className="ghost danger"
            onClick={async () => {
              if (!confirm('Delete the encrypted vault, its settings and its local history from this browser? This cannot be undone.')) return;
              await client.wipe();
              onWiped();
            }}
          >
            Delete the wallet from this device
          </button>
        </div>
      </form>
    </div>
  );
}
