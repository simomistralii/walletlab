import { useState } from 'react';
import { SecurityBanner } from '../components/SecurityBanner';
import { CopyButton } from '../components/CopyButton';
import { confirmationIndexes } from '../../core/crypto/mnemonic';
import { CHAIN_DEFS } from '../../core/chains/defs';
import type { WalletClient } from '../../core/client';
import type { ChainId } from '../../core/types';

type Mode = 'choose' | 'create' | 'reveal' | 'confirm' | 'import-phrase' | 'import-key';

export function Onboarding({ client, onDone }: { client: WalletClient; onDone: () => void }) {
  const [mode, setMode] = useState<Mode>('choose');
  const [passphrase, setPassphrase] = useState('');
  const [passphrase2, setPassphrase2] = useState('');
  const [words, setWords] = useState<12 | 24>(12);
  const [mnemonic, setMnemonic] = useState('');
  const [imported, setImported] = useState('');
  const [keyChain, setKeyChain] = useState<ChainId>('eth');
  const [keyValue, setKeyValue] = useState('');
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const passOk = passphrase.length >= 8 && passphrase === passphrase2;

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const { mnemonic: m } = await client.createWallet({ passphrase, wordCount: words, iterations: 100_000 });
      setMnemonic(m);
      setMode('reveal');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function doImportPhrase() {
    setBusy(true);
    setError(null);
    try {
      await client.importMnemonic({ passphrase, mnemonic: imported, iterations: 100_000 });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function doImportKey() {
    setBusy(true);
    setError(null);
    try {
      await client.importPrivateKey({ passphrase, chain: keyChain, key: keyValue, iterations: 100_000 });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const wordList = mnemonic ? mnemonic.split(' ') : [];
  const checks = confirmationIndexes(wordList.length, 3);

  return (
    <div className="screen onboarding">
      <SecurityBanner />
      <h1>walletlab</h1>
      <p className="lede">
        A wallet that talks only to the nodes you point it at. No explorer, no hosted provider, no telemetry. Keys are made and
        encrypted in this browser.
      </p>

      {error && mode !== 'confirm' ? <div className="error" role="alert">{error}</div> : null}

      {mode === 'choose' ? (
        <div className="choices">
          <button type="button" className="card choice" onClick={() => setMode('create')}>
            <h2>Create a wallet</h2>
            <p>Generate a BIP-39 phrase here, encrypt it with a passphrase, keep it on this device.</p>
          </button>
          <button type="button" className="card choice" onClick={() => setMode('import-phrase')}>
            <h2>Import a phrase</h2>
            <p>You already have 12 or 24 words. They will be encrypted the same way.</p>
          </button>
          <button type="button" className="card choice" onClick={() => setMode('import-key')}>
            <h2>Import a private key</h2>
            <p>One chain, one key. Useful for a testnet key you already funded.</p>
          </button>
        </div>
      ) : null}

      {mode === 'create' || mode === 'import-phrase' || mode === 'import-key' ? (
        <div className="card form">
          {mode === 'create' ? (
            <label>
              Words
              <select value={words} onChange={(e) => setWords(Number(e.target.value) as 12 | 24)}>
                <option value={12}>12 words (128 bits)</option>
                <option value={24}>24 words (256 bits)</option>
              </select>
            </label>
          ) : null}

          {mode === 'import-phrase' ? (
            <label>
              Mnemonic
              <textarea value={imported} onChange={(e) => setImported(e.target.value)} rows={3} placeholder="twelve or twenty-four words, separated by spaces" spellCheck={false} />
            </label>
          ) : null}

          {mode === 'import-key' ? (
            <>
              <label>
                Chain
                <select value={keyChain} onChange={(e) => setKeyChain(e.target.value as ChainId)}>
                  {(Object.keys(CHAIN_DEFS) as ChainId[]).map((c) => (
                    <option key={c} value={c}>
                      {CHAIN_DEFS[c].name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Private key (hex, or WIF for Bitcoin)
                <input value={keyValue} onChange={(e) => setKeyValue(e.target.value)} spellCheck={false} autoComplete="off" />
              </label>
            </>
          ) : null}

          <label>
            Passphrase (encrypts the vault on this device)
            <input type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="new-password" />
          </label>
          <label>
            Passphrase again
            <input type="password" value={passphrase2} onChange={(e) => setPassphrase2(e.target.value)} autoComplete="new-password" />
          </label>
          <p className="hint">
            There is no recovery service and no reset. Lose this passphrase and the wallet on this device is gone; lose the words
            and the funds are gone.
          </p>
          <div className="row">
            <button
              type="button"
              className="primary"
              disabled={!passOk || busy}
              onClick={mode === 'create' ? create : mode === 'import-phrase' ? doImportPhrase : doImportKey}
            >
              {mode === 'create' ? 'Generate and encrypt' : 'Encrypt and continue'}
            </button>
            <button type="button" className="ghost" onClick={() => setMode('choose')}>
              Back
            </button>
          </div>
        </div>
      ) : null}

      {mode === 'reveal' ? (
        <div className="card">
          <h2>Write these words down</h2>
          <p className="hint">This is the only time they are shown. They are not stored anywhere except encrypted in this browser.</p>
          <ol className="mnemonic" data-testid="mnemonic">
            {wordList.map((w, i) => (
              <li key={`${w}-${i}`}>
                <span className="idx">{i + 1}</span>
                <span className="word">{w}</span>
              </li>
            ))}
          </ol>
          <div className="row">
            <CopyButton value={mnemonic} label="Copy words" />
            <button type="button" className="primary" onClick={() => setMode('confirm')}>
              I wrote them down
            </button>
          </div>
        </div>
      ) : null}

      {mode === 'confirm' ? (
        <div className="card">
          <h2>Confirm three words</h2>
          <div className="form">
            {checks.map((index) => (
              <label key={index}>
                Word #{index + 1}
                <input
                  value={answers[index] ?? ''}
                  onChange={(e) => setAnswers({ ...answers, [index]: e.target.value })}
                  spellCheck={false}
                  autoComplete="off"
                  data-testid={`confirm-${index}`}
                />
              </label>
            ))}
          </div>
          {error ? <div className="error">{error}</div> : null}
          <button
            type="button"
            className="primary"
            onClick={() => {
              const ok = checks.every((i) => (answers[i] ?? '').trim().toLowerCase() === wordList[i]);
              if (!ok) {
                setError('one of those words does not match. Check your written copy.');
                return;
              }
              onDone();
            }}
          >
            Finish
          </button>
        </div>
      ) : null}
    </div>
  );
}
