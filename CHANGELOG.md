# Changelog

## 0.1.1 — 2026-12-21

Proven against real node software, and fuzzed.

### Fixed, all three found by running against real nodes

- **Solana transactions were broadcast with a method that no longer exists.** Agave removed the `sendRawTransaction` alias; a current node answers `-32601 Method not found`. The adapter now calls `sendTransaction` and falls back to `sendRawTransaction` only on that specific error.
- **Bitcoin signatures were double-hashed.** `@noble/curves` v2 prehashes by default, so the BIP-143 sighash was SHA-256'd a second time. Bitcoin Core rejected every signature with `mandatory-script-verify-flag-failed`; the wallet's own checks passed because the same library verified what it had produced. Signing and verification now pass `prehash: false`.
- **Bitcoin Core's error messages were discarded.** Core returns JSON-RPC errors as HTTP 500 with an error body; the client treated every non-2xx as a bare transport failure. It now parses the body and raises the node's own error, which is what made the defect above visible.

### Changed

- Solana balance reads request `confirmed` commitment, matching the send path, so a read right after a transfer is not the pre-transfer balance.
- Bitcoin gains a `regtest` network mode: derivation, `bcrt` address prefix, node chain check, and a settings chip. `regtest` is its own mode, so the chain guard is not weakened and a mainnet node is still refused for a test configuration.

### Added

- `test/realnode.{evm,sol,btc}.test.ts`: end-to-end runs against Anvil, `solana-test-validator` and Bitcoin Core, skipped unless their RPC URL is set. Hashes and receipts in `docs/REAL-NODE.md`.
- `scripts/bitcoin-rpc-proxy.mjs`: a small proxy that puts Core's RPC credentials on the request, so the wallet never sees a credential in a URL.
- `test/fuzz.test.ts`: 15 property-based properties over amounts, addresses, mnemonics, the vault record, DER signatures, JSON-RPC responses, the egress guard and transaction bytes. 2000 cases each, seed 20261221. Notes and limits in `docs/FUZZING.md`.

### Verification

- 99 tests green, 3 skipped (the real-node tests, which need a node).
- EVM: Anvil, chain id 11155111, tx `0xdc67e137…c42a6`, block 1, gas 21000.
- Solana: `solana-test-validator`, signature `3oGFzyYf…7Z2C9`, confirmed at slot 66.
- Bitcoin: Core 27.2 regtest, tx `01ce6060…926176`, 1 confirmation, fee 141 sat.

## 0.1.0 — 2026-12-20

First release: non-custodial multi-chain wallet UI (Bitcoin, Ethereum, BNB Chain, Polygon, Solana) that talks only to nodes you configure. Local encrypted keystore, per-chain derivation, balance dashboard with sequential RPC fallback and a chain-id guard, send with local signing, local history, and an egress guard that refuses anything but your endpoints.
