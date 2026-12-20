# Architecture

## Layers

```
UI (React)  ──►  WalletClient  ──►  chain adapters  ──►  RpcPool  ──►  guarded fetch  ──►  your node
                    │                    │
                    │                    └──►  sign/ (EIP-1559, BIP-143 PSBT, Solana transfer)
                    ├──►  keystore (WebCrypto)  ──►  IndexedDB
                    └──►  journal + RPC log     ──►  IndexedDB
```

`src/core` has no React import and no DOM dependency beyond WebCrypto and IndexedDB, which is why the same code runs in vitest, in the browser, and in the Playwright tests.

## WalletClient

Owns the unlocked payload, the settings, one `RpcPool` per chain, the journal and the RPC log. Public surface:

`init`, `createWallet`, `importMnemonic`, `importPrivateKey`, `unlock`, `lock`, `checkAutoLock`, `wipe`, `accounts`, `accountFor`, `balance`, `prepareSend`, `send`, `history`, `status`, `updateChainSettings`, `setMode`, `addEndpoint`, `removeEndpoint`, `moveEndpoint`, `setRpcLogEnabled`, `setAutoLockMinutes`, `getRpcLog`, `clearRpcLog`.

`prepareSend` and `send` are deliberately separate: the preview the user sees is built from the node's own numbers, and the signature happens only after the user confirms.

## Chain adapters

Each adapter implements `health`, `balance`, `prepare`, `signAndBroadcast`, `history`. They share `RpcPool`, so fallback, status and logging behave the same everywhere.

- **EVM**: EIP-1559 by default (`maxFeePerGas = 2 × baseFee + tip`), legacy when the node reports no base fee. Refuses to sign when `eth_chainId` does not match the configured network.
- **Bitcoin**: `scantxoutset` for UTXOs (works on a pruned node), `estimatesmartfee` for the rate, largest-first selection with a change output unless it would be dust, BIP-143 signing through a noble-backed bitcoinjs signer, and a mandatory signature validation before finalising.
- **Solana**: `getLatestBlockhash` + `getFeeForMessage` on the compiled message, `SystemProgram.transfer`, ed25519 signature.

## RpcPool

Endpoints in user order. A request tries them in sequence:

- transport failure (timeout, HTTP error, unreachable, blocked) → record it and try the next endpoint;
- JSON-RPC error (bad params, method not found, insufficient funds) → surfaced immediately, because a reachable node that answered is not a reason to ask another node the same question.

Status is derived per endpoint (`idle`, `ok`, `error`, `timeout`, `blocked`) and per chain (`unknown`, `connecting`, `online`, `degraded`, `offline`), plus a chain check (`ok`, `mismatch`) recorded by the adapter's health call.

## Storage

IndexedDB database `walletlab`, version 1, four stores: `vault` (one encrypted record), `settings`, `journal`, `rpclog`. `MemoryStore` implements the same interface for tests.

## Build

Vite 8, React 19, TypeScript 7. The bundle is ~800 kB minified (viem, bitcoinjs-lib, @solana/web3.js); code splitting is an obvious next step but was not done for the MVP. The Content-Security-Policy in `index.html` allows only same-origin scripts and styles, `connect-src *` (you may point the wallet at any node), and no frames.

## Deliberate omissions

- No service worker: a wallet should not be cached into offline staleness.
- No external fonts, icons or CDN assets.
- No error reporting endpoint, because that is telemetry.
