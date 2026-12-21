> **Unaudited, testnet-first software.** A browser wallet is not a hardware wallet. Anything running on this machine, and any extension with access to the page, can read the seed while the wallet is unlocked. Do not put real funds in it.

<p align="center">
  <img src="docs/assets/banner.svg" alt="walletlab: one phrase, five chains, signed in your browser, sent only to your own nodes" width="100%">
</p>

<p align="center">
  <a href="https://github.com/simomistralii/walletlab/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/simomistralii/walletlab/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/simomistralii/walletlab/actions/workflows/codeql.yml"><img alt="CodeQL" src="https://github.com/simomistralii/walletlab/actions/workflows/codeql.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <img alt="TypeScript strict" src="https://img.shields.io/badge/TypeScript-strict-2f74c0">
  <img alt="Chains: Bitcoin, Ethereum, BNB Chain, Polygon, Solana" src="https://img.shields.io/badge/chains-BTC%20%C2%B7%20ETH%20%C2%B7%20BNB%20%C2%B7%20POL%20%C2%B7%20SOL-46d3a4">
  <img alt="No telemetry" src="https://img.shields.io/badge/telemetry-none-0b1220">
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#point-it-at-your-own-node">Your own node</a> ·
  <a href="#the-guard">The guard</a> ·
  <a href="#what-the-wallet-asks-your-node">What it asks your node</a> ·
  <a href="#security-stated-plainly">Security</a> ·
  <a href="#testing">Testing</a>
</p>

# walletlab

A non-custodial wallet in a browser tab for **Bitcoin, Ethereum, BNB Smart Chain, Polygon and Solana** that talks **only to the blockchain nodes you configure**. No explorer, no hosted provider, no analytics, no telemetry. Keys are made here, encrypted here, and used here; what leaves the page is a signed transaction, sent to your node.

| | |
| --- | --- |
| **Keys** | One BIP-39 phrase (12 or 24 words), or one imported private key. BIP-84 for Bitcoin, BIP-44 for the EVM chains, SLIP-0010 ed25519 for Solana |
| **Vault** | PBKDF2-HMAC-SHA256 at 600,000 iterations + AES-256-GCM, random salt and IV, in IndexedDB. Nothing in `localStorage`, cookies or logs |
| **Signing** | Local: EIP-1559 or legacy (viem), BIP-143 P2WPKH through a `@noble/curves` signer, Solana transfers. No WebAssembly |
| **Network** | Your JSON-RPC endpoints, in your order, with fallback. Everything else is refused by a guard in front of `fetch` |
| **Checks** | The node's chain is verified before every preview and every signature: `eth_chainId`, `getblockchaininfo`, Solana's genesis hash |
| **Runs on** | Any current browser, from `npm run dev` or the static build in `dist/` |

## What it does

- Generates or imports a phrase, or imports a single private key (hex, or WIF for Bitcoin), and shows a new phrase once, then asks for three of its words back.
- Derives one address per chain: `m/84'/1'/0'/0/0` (Bitcoin testnet), `m/44'/60'/0'/0/0` (the same address on Ethereum, BNB Chain and Polygon), `m/44'/501'/0'/0'` (Solana).
- Reads balances, fees and history from your node, per chain, with sequential fallback across your endpoints and a visible connection state.
- Sends: a fee estimate from the node, a preview, a local signature, a broadcast through the node. The transaction id is computed from the signed bytes, not taken from the node.
- Keeps a local journal of what this device sent, and an optional local log of RPC calls.

## What it deliberately does not do

- No explorer API, no Infura, Alchemy or QuickNode, no wallet SDK, no price feed, no fonts or scripts from a CDN.
- No address-history service. An EVM or Bitcoin node cannot list an address's history, and the app says so instead of faking it.
- No seed export after creation, no cloud backup, no recovery service, no token sends yet ([#2](https://github.com/simomistralii/walletlab/issues/2)).

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # 99 unit, integration and fuzz tests
npm run build      # typecheck + production build into dist/
npm run e2e        # the browser flows, in headless Chromium, against dist/
```

<!-- numbers:start -->
**132** unit and integration tests and **14** browser flows, all run in CI on every pull request.
<!-- numbers:end -->

`http://localhost` is a secure context, so WebCrypto works. Over plain HTTP on another host, the app refuses to create a vault rather than store a seed in a weak context.

## Point it at your own node

Your own node is the intended setup. The presets let you try the app in two minutes; they are third-party public endpoints, labelled as such in the UI, and testnets only.

| Chain | Testnet | What to run |
| --- | --- | --- |
| Bitcoin | `test`, `regtest` | Bitcoin Core with `server=1`, `testnet=1`, and RPC reachable at `http://127.0.0.1:18332`. `regtest` is a supported network mode for a local Core; either way put the RPC credentials behind a proxy, because the wallet refuses a credential in the URL (`scripts/bitcoin-rpc-proxy.mjs` is a 40-line example). No public RPC preset: an unauthenticated Bitcoin RPC is rare and an explorer is out of bounds |
| Ethereum | Sepolia | `anvil --fork-url <any sepolia source>` or any Sepolia node; `http://127.0.0.1:8545` |
| BNB Chain | testnet (97) | `anvil` against BNB testnet, or a node you run |
| Polygon | Amoy (80002) | `anvil` against Amoy, or your own Bor node |
| Solana | devnet | `solana-test-validator --rpc-port 8899`; `http://127.0.0.1:8899` |

Add endpoints in **settings**, in priority order. The first one that answers wins; the rest are tried only when it does not answer. Each chain shows which endpoint answered and whether the node is on the chain you configured: a mainnet node behind a testnet setting is flagged, and the wallet will not sign against it.

<details>
<summary><b>Which presets were checked, and when</b></summary>

Presets verified live on 2026-12-20 with a chain-id call: Sepolia via `ethereum-sepolia-rpc.publicnode.com` and `sepolia.drpc.org`; BNB testnet via `bsc-testnet-rpc.publicnode.com` and the BNB Chain seed; Polygon Amoy via `polygon-amoy-bor-rpc.publicnode.com`; Solana devnet via `api.devnet.solana.com`. Endpoints that failed verification that day (`rpc.sepolia.org`, `rpc-amoy.polygon.technology`) are not in the repo.

</details>

## The guard

"No third-party APIs" is enforced, not promised. Every request goes through `src/core/net/guard.ts`, which refuses any origin that is not one of your endpoints, refuses redirects (a node must not be able to forward your traffic elsewhere), refuses `ws://` and other schemes, and refuses URLs that carry credentials. The picture below is the guard's own answer to each URL, and a browser test records every request the built page makes and fails if one goes anywhere else.

<p align="center">
  <img src="docs/assets/guard.svg" alt="The egress guard allows the configured local node and blocks Etherscan, Infura, Alchemy, Google Analytics, a websocket URL and a URL with credentials" width="100%">
</p>

## What the wallet asks your node

Each chain adapter has five steps. This map is recorded by running all of them against a local node, so it is the complete list of what a node of yours would see. The chain check comes first, and comes back right before the signature, because the endpoint can change between the preview and the click.

<p align="center">
  <img src="docs/assets/node-map.svg" alt="The JSON-RPC methods called by the Bitcoin, EVM and Solana adapters at each step: check, balance, preview, sign and send, history" width="100%">
</p>

<details>
<summary><b>What a node can and cannot do to you</b></summary>

| A node can | A node cannot |
| --- | --- |
| Show a wrong balance or history | Change what you sign: the signature is made here, over the preview you saw |
| Refuse to broadcast, or broadcast and never confirm | Make the journal show a fake transaction id: the id is computed from the signed bytes, and a different answer is reported |
| Correlate your addresses, if it is someone else's node | Pass a mainnet chain off as a testnet one: the chain id, Bitcoin chain or Solana genesis hash is checked before the preview and again before signing |
| Report coins that are not yours | Get them signed: a coin whose script is not your own P2WPKH script is refused |

</details>

<details>
<summary><b>How the fee in the preview is built</b></summary>

- **EVM:** EIP-1559 by default, `maxFeePerGas = 2 × baseFee + tip`, with the tip from `eth_maxPriorityFeePerGas`; legacy `eth_gasPrice` when the node reports no base fee. The preview shows the worst case.
- **Bitcoin:** the rate from `estimatesmartfee`, largest coins first, P2WPKH inputs, and each output sized for its type (31 vB P2WPKH, 32 vB P2SH, 34 vB P2PKH). When change would be dust it is dropped, and the leftover is shown as part of the fee, because that is where it goes.
- **Solana:** `getFeeForMessage` on the compiled transfer, so the node prices the exact message you sign.

</details>

## Security, stated plainly

- **WebCrypto cannot protect a seed against a compromised machine.** If malware, a malicious extension or injected script runs while the wallet is unlocked, it can read the mnemonic from memory. Encryption at rest protects a stolen disk image, a shared laptop or a backup, not a hostile runtime.
- **A browser tab is not a hardware wallet.** There is no secure element, no trusted display, no independent confirmation of what you sign.
- **This code is unaudited.** The cryptography is standard (BIP-39/32/44, SLIP-0010, EIP-1559, BIP-143) and tested against published vectors and an independent implementation, but no one has audited this application.
- **Use testnets.** Mainnet mode exists behind a confirmation, but nothing here is ready for real money.

[docs/SECURITY.md](docs/SECURITY.md) has the threat model; [docs/SPEC.md](docs/SPEC.md) the specification this implements.

## Testing

- **Unit and integration** (`npm test`, vitest): derivation against vectors generated by an independent implementation (Python `bip_utils`), SLIP-0010 against the official vectors, keystore round-trip and tamper detection, EIP-155 signing against the published example, and the full balance → fee → sign → broadcast path for all three families against a local mock node that answers like a real one. `test/regressions.test.ts` holds one test per bug found in review.
- **Browser** (`npm run e2e`, Playwright on Chromium, against the production build): create a wallet and see five addresses; lock, reload and refuse a wrong passphrase; read a balance, sign, broadcast and find it in history; read the vault back from IndexedDB and check its KDF cost; record every request the page makes; a node that lies about the transaction id; a mainnet Solana node behind a testnet setting; token amounts in the token's own units; bad input refused with a reason; a stale preview dropped; auto-lock after the idle period and a wipe that leaves nothing; the page's Content-Security-Policy.
- **Figures** (`npm run figures`): the three pictures on this page are drawn from the code by [tools/figures.ts](tools/figures.ts), and `test/figures.test.ts` fails when one of them, or a number above, no longer matches.
- **What is left for a person:** a transaction on a *public* testnet (Sepolia, Amoy, Solana devnet, Bitcoin testnet), which needs testnet funds from a faucet. Local node software is covered: see [docs/REAL-NODE.md](docs/REAL-NODE.md).

<details>
<summary><b>Repository layout</b></summary>

```
src/core/            framework-free wallet engine (no React)
  crypto/            BIP-39, BIP-32/44, SLIP-0010, keystore, encodings
  chains/            per-family adapters: evm, bitcoin, solana; address validation
  net/               egress guard, JSON-RPC client, fallback pool
  sign/              local signing: EIP-1559/legacy, BIP-143 PSBT, Solana transfer
  storage/           IndexedDB wrapper
src/ui/              React screens and components
test/                unit + integration tests, mock JSON-RPC node, fixtures
e2e/                 Playwright browser flows
tools/               figures.ts: draws docs/assets/*.svg from the code
docs/                specification, architecture, plan, security, derivation
```

</details>

## Testing status

- `npm test`: 99 tests green. Derivation against vectors generated by an independent implementation (Python `bip_utils`), SLIP-0010 against the official test vectors, keystore round-trip and tamper detection, EIP-155 signing against the published example, full balance → fee → sign → broadcast flows for all three families against a local mock node, and property-based fuzzing of every parser on the attack surface (see [docs/FUZZING.md](docs/FUZZING.md)).
- **Real nodes accepted what the wallet signed** on 2026-12-21: Anvil (chain id 11155111), `solana-test-validator` and Bitcoin Core 27.2 in regtest, each mined or confirmed, with the transaction hashes and receipts in [docs/REAL-NODE.md](docs/REAL-NODE.md). That run found three defects the mock node could not: a Solana broadcast method that agave removed, a double-hashed Bitcoin sighash, and discarded Bitcoin Core error messages. All three are fixed and covered by tests.
- `npm run e2e`: 5 Playwright flows green in headless Chromium: create a wallet and see five addresses, lock/reload/wrong-passphrase, configure a node and read a balance, send (preview, local signature, broadcast) and find it in history, and the third-party-vs-local endpoint labelling.

## License

MIT.
