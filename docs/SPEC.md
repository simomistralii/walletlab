# walletlab — technical specification

This is the specification the code implements. It follows the brief: a non-custodial, multi-chain wallet UI that communicates exclusively with direct blockchain nodes.

## 1. Goal

A web application (React + TypeScript + Vite) that holds keys and builds transactions for Bitcoin, Ethereum, Solana, BNB Chain and Polygon **without any centralised backend and without any explorer API**.

## 2. Absolute constraints

1. **Zero third-party APIs.** No Etherscan, Infura, Alchemy, QuickNode or any hosted service. The only data sources are RPC/P2P nodes configured by the user, or raw public RPC endpoints.
   - Enforced in code by a network egress guard, not by convention (§6).
2. **Non-custodial.** Private keys and mnemonics are generated, encrypted and stored locally (IndexedDB + WebCrypto). No key material leaves the device.
3. **Local signatures.** Every transaction is signed client-side before being broadcast with `eth_sendRawTransaction` / `sendrawtransaction` / `sendRawTransaction`.

## 3. Architecture per chain

| Chain | Read | Write | Derivation |
| --- | --- | --- | --- |
| Bitcoin | `scantxoutset` for UTXOs and balance; `estimatesmartfee` for the fee rate; `getblockchaininfo` for the chain check; `getrawtransaction` for confirmations | `sendrawtransaction` of a locally built and signed P2WPKH PSBT | BIP-84 |
| EVM (ETH/BNB/Polygon) | `eth_getBalance`, `eth_getTransactionCount`, `eth_getBlockByNumber` (base fee), `eth_maxPriorityFeePerGas`, `eth_gasPrice`, `eth_estimateGas`, `eth_chainId`, `eth_getLogs` (ERC-20 transfers) | `eth_sendRawTransaction` of an EIP-1559 (or legacy) transaction signed with the derived key | BIP-44 `m/44'/60'/0'/0/0` |
| Solana | `getBalance`, `getLatestBlockhash`, `getFeeForMessage`, `getSignaturesForAddress`, `getTransaction`, `getHealth`, `getVersion` | `sendRawTransaction` of a `SystemProgram.transfer` signed with the ed25519 key | SLIP-0010 `m/44'/501'/0'/0'` |

`webcoin` is not used: it is unmaintained and an SPV client in a tab is a worse trust story than the user's own Core node. Bitcoin therefore requires a Core node, which is what the brief's alternative allows.

## 4. UI requirements

1. **Create / import.** BIP-39 generation (12 or 24 words), import by phrase, import by private key (hex, or WIF for Bitcoin), local encryption with a user passphrase.
2. **Multi-chain derivation.** One screen showing the address for each supported chain derived from the same seed.
3. **Balance dashboard.** Direct node queries per chain, with user-managed RPC endpoints (add / remove / prioritise).
4. **Send.** Destination and amount, fee estimate from the node, preview, local signature, broadcast.
5. **History.** Native RPC methods only: local journal, ERC-20 `eth_getLogs`, `getSignaturesForAddress` for Solana, `getrawtransaction` for Bitcoin confirmations. No indexer.
6. **RPC failure handling.** Automatic sequential fallback across configured endpoints, with a per-chain connection state.

## 5. Security and transparency

- No telemetry and no network calls outside the configured RPC endpoints.
- Optional local RPC log for audit (method, endpoint, duration; never keys, never signed payloads).
- Clear warning when a third-party public endpoint is in use (censorship and wrong-data risk), and when the wallet is in mainnet mode.

## 6. Enforcement of the egress rule

`NetworkPolicy` holds the set of allowed origins, derived from the configured endpoints. `createGuardedFetch` wraps every request and:

- refuses any origin not in the set;
- refuses redirects (`redirect: 'error'`), so a node cannot bounce the request to another host;
- refuses non-HTTP schemes;
- refuses URLs containing credentials;
- sends no `Referer` and no cookies (`credentials: 'omit'`, `referrerPolicy: 'no-referrer'`).

The policy is rebuilt on every settings change. Tests assert the refusals and assert that a blocked request never reaches the network.

## 7. Keystore

- KDF: PBKDF2-HMAC-SHA256, 600,000 iterations, 16-byte random salt (OWASP guidance for PBKDF2-SHA256 at the time of writing).
- Cipher: AES-256-GCM, 12-byte random IV, 128-bit tag, AAD bound to the format version.
- Storage: IndexedDB (`walletlab` database, `vault` store). Never `localStorage`, never cookies.
- Unlock decrypts into memory only; auto-lock after an idle period; wiping clears the vault, settings, journal and RPC log.
- GCM authentication is the passphrase check: a wrong passphrase and a tampered record are the same failure, and the message says so.

## 8. Acceptance criteria from the brief

| Criterion | Status |
| --- | --- |
| Works with a local Bitcoin Core node, a local EVM node and a local Solana node, with no external API | Implemented. Verified against a local mock JSON-RPC node in tests; **not** verified against real devnet binaries in this environment (none available). |
| Balances and history consistent with the node's data | Balance: yes (direct RPC). History: partial by construction — EVM and Bitcoin nodes do not index address history, and the UI says so rather than inventing an indexer. |
| Locally signed transactions are accepted and broadcast by the node | Signing is verified by construction (EIP-155 published vector, signature recovery, Solana signature verification, Bitcoin PSBT signature validation) and the broadcast path is exercised against the mock node. Acceptance by a real node is the outstanding manual check. |

## 9. Out of scope for this MVP

ERC-20 sending, Bitcoin coin selection beyond largest-first, Taproot, address-index discovery, WalletConnect, hardware wallets, multi-account per chain, transaction replacement (RBF), Solana token transfers, i18n.
