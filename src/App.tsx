import { useCallback, useEffect, useMemo, useState } from 'react';
import { WalletClient } from './core/client';
import { IdbStore } from './core/storage/idb';
import { SecurityBanner } from './ui/components/SecurityBanner';
import { Onboarding } from './ui/screens/Onboarding';
import { Unlock } from './ui/screens/Unlock';
import { Dashboard } from './ui/screens/Dashboard';
import { SendScreen } from './ui/screens/SendScreen';
import { HistoryScreen } from './ui/screens/HistoryScreen';
import { SettingsScreen } from './ui/screens/SettingsScreen';
import type { ChainId } from './core/types';

type Tab = 'wallet' | 'send' | 'history' | 'settings';
type Phase = 'loading' | 'empty' | 'locked' | 'unlocked';

export function App() {
  const client = useMemo(() => new WalletClient({ store: new IdbStore() }), []);
  const [phase, setPhase] = useState<Phase>('loading');
  const [tab, setTab] = useState<Tab>('wallet');
  const [sendChain, setSendChain] = useState<ChainId>('eth');
  const [, setTick] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const bump = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const state = await client.init();
        if (cancelled) return;
        setPhase(state.hasVault ? 'locked' : 'empty');
      } catch (err) {
        setError(`could not open local storage: ${(err as Error).message}. Private browsing mode can block IndexedDB.`);
        setPhase('empty');
      }
    })();
    const unsubscribe = client.subscribe(bump);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [client, bump]);

  useEffect(() => {
    const touch = () => client.touch();
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown'];
    for (const e of events) window.addEventListener(e, touch);
    const timer = setInterval(() => {
      if (client.checkAutoLock()) {
        setPhase('locked');
        setTab('wallet');
      }
    }, 15_000);
    return () => {
      for (const e of events) window.removeEventListener(e, touch);
      clearInterval(timer);
    };
  }, [client]);

  if (phase === 'loading') return <div className="boot">opening the local vault…</div>;

  if (phase === 'empty') {
    return (
      <>
        {error ? <div className="error global">{error}</div> : null}
        <Onboarding
          client={client}
          onDone={() => {
            setPhase('unlocked');
            setTab('wallet');
          }}
        />
      </>
    );
  }

  if (phase === 'locked') {
    return (
      <Unlock
        client={client}
        onUnlocked={() => {
          setPhase('unlocked');
          setTab('wallet');
        }}
        onWiped={() => setPhase('empty')}
      />
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden />
          <strong>walletlab</strong>
          <span className="tag">0.1.0 · unaudited</span>
        </div>
        <nav>
          {(['wallet', 'send', 'history', 'settings'] as Tab[]).map((t) => (
            <button key={t} type="button" className={`tab ${tab === t ? 'active' : ''}`} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </nav>
        <button
          type="button"
          className="ghost"
          onClick={() => {
            client.lock();
            setPhase('locked');
          }}
        >
          Lock
        </button>
      </header>
      <SecurityBanner compact />
      <main>
        {tab === 'wallet' ? (
          <Dashboard
            client={client}
            onSend={(chain) => {
              setSendChain(chain);
              setTab('send');
            }}
          />
        ) : null}
        {tab === 'send' ? <SendScreen client={client} initialChain={sendChain} onSent={bump} /> : null}
        {tab === 'history' ? <HistoryScreen client={client} /> : null}
        {tab === 'settings' ? <SettingsScreen client={client} onChange={bump} /> : null}
      </main>
      <footer className="footer">
        <span>No explorer, no hosted provider, no telemetry. Only the nodes you configure.</span>
        <span className="muted">Testnet-first. Not audited. Not a hardware wallet.</span>
      </footer>
    </div>
  );
}
