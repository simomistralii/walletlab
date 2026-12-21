# Implementation plan and status

## Milestones

| # | Milestone | Status |
| --- | --- | --- |
| 0 | Toolchain check: Node, npm registry, Vite/React/TS build, vitest, headless Chromium | Done |
| 1 | Crypto core: BIP-39, BIP-32/44, SLIP-0010 ed25519, addresses, amounts | Done, vectors green |
| 2 | Keystore: PBKDF2 + AES-GCM, IndexedDB, unlock/lock/wipe | Done, tests green |
| 3 | Network layer: egress guard, JSON-RPC client, sequential fallback, statuses | Done, tests green |
| 4 | Chain adapters and local signing (EVM, Bitcoin, Solana) | Done, mock-node tests green |
| 5 | WalletClient facade: settings, journal, auto-lock, send flow | Done, tests green |
| 6 | UI: onboarding, unlock, dashboard, send, history, settings | Done |
| 7 | Browser tests with Playwright | Done; 14 flows in CI against the production build |
| 7b | CI: Node 22 and 24, Playwright, CodeQL, Dependabot | Done |
| 8 | Documentation: spec, architecture, security, derivation, manual checklist | Done |
| 9 | Real-node verification (Anvil, solana-test-validator, Bitcoin Core regtest) | Done — see [REAL-NODE.md](REAL-NODE.md); found and fixed three defects |
| 10 | Fuzzing of the parsers (fast-check, 2000 cases per property) | Done — see [FUZZING.md](FUZZING.md) |
| 11 | Publish (GitHub) | Done: simomistralii/walletlab, v0.1.0 |

## Known gaps, in the order they should be closed

1. **Public testnets.** Local node software is proven; a public Sepolia, Amoy, Solana devnet or Bitcoin testnet transaction is not, because funding it needs a faucet, which is an external service the wallet must not depend on. See REAL-NODE.md.
2. **History depth.** EVM history is `eth_getLogs` over a bounded window plus the local journal; Bitcoin history is the journal plus `getrawtransaction`. A node-side indexer (`electrs`, `squid`) or a wallet-enabled Core would improve this, and both are the user's own infrastructure, so they do not violate the no-third-party rule.
3. **Address discovery.** Only index 0 per chain is derived. An HD scan would help wallets created elsewhere.
4. **Bundle size.** ~800 kB minified in one chunk. Code-split the three chain SDKs behind dynamic imports.
5. **ERC-20 / SPL transfers.** Read-only detection exists for ERC-20 (`eth_getLogs`); sending tokens is not implemented.

## Deliberate decisions

- **No `webcoin`.** Unmaintained, and an SPV client in a tab is a weaker trust story than the user's own Core node.
- **No WASM secp256k1.** `tiny-secp256k1` needs `wasm-unsafe-eval` in the CSP and adds 1.2 MB; a bitcoinjs `Signer` backed by `@noble/curves` does the same job with the curve code the rest of the wallet already uses.
- **Separate `prepareSend` and `send`.** The preview must be built from the node's numbers, and the signature must happen only after the user has seen them.
