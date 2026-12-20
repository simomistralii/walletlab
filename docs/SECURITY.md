# Security

## What this is

An unaudited, testnet-first browser wallet. The point of this document is to state the limits precisely, because a reader deserves to know what the encryption actually buys.

## Threat model

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| Someone reads the disk or a browser profile copy | Vault encrypted with PBKDF2-SHA256 (600k) + AES-256-GCM; nothing secret in `localStorage` | A weak passphrase is brute-forceable offline. Use a long one. |
| A malicious extension or injected script runs while unlocked | None. Keys are in page memory by necessity. | **Total loss.** This is the main reason not to put real funds here. |
| A compromised machine (kernel-level malware, keylogger) | None | Total loss. |
| A malicious or censoring RPC endpoint | The user sees which endpoint answered and whether it is third-party; the chain check (EVM chain id, Bitcoin chain, Solana genesis hash) runs before the preview and again before signing; signatures are local, so a node cannot alter what is signed; the transaction id is computed locally, so a node cannot plant a fake one in the journal; coins reported under someone else's script are refused | A node can lie about balances and history, and can refuse to broadcast. That is inherent to using someone else's node. |
| A redirect or third-party call | Guarded fetch refuses unknown origins and refuses redirects | None known. |
| A phishing page | Out of scope for the app; the user must check the URL | — |
| Supply chain | 12 direct dependencies, pinned in `package-lock.json` | Not audited. `npm audit` is not a security review. |

## Why WebCrypto is not enough

WebCrypto gives you AES-GCM and PBKDF2 in the browser, and this app uses them correctly: random salt and IV per record, authenticated encryption, no plaintext written anywhere, a KDF cost that makes offline guessing expensive.

None of that helps against code running in the same page or the same machine while the wallet is unlocked. The seed has to exist in memory to sign. A malicious extension can read it, a compromised browser can read it, and a hardware wallet exists precisely because that is true.

So the honest summary is: **encryption at rest protects a stolen disk, not a hostile runtime.**

## Keystore parameters

- PBKDF2-HMAC-SHA256, 600,000 iterations, 16-byte salt from `crypto.getRandomValues`.
- AES-256-GCM, 12-byte IV, 128-bit tag, AAD `walletlab/keystore/v1`.
- Records carry only the KDF and cipher parameters, a timestamp and an optional label. No address, no mnemonic, no hint.
- Unlock failure is a GCM authentication failure: wrong passphrase and tampered ciphertext are indistinguishable by design, and the error message says both.
- Decrypt refuses a stored KDF cost outside 100,000..10,000,000 iterations, so a tampered record can neither make unlock hang nor make it trivial.
- Auto-lock after an idle period (default 15 minutes), and a wipe that clears every store. Both are covered by a browser test.

## Signing

- EVM: EIP-1559 (or legacy) signed with viem's account implementation over `@noble/curves`; the chain id comes from the node and must match the configuration, and the raw transaction is verified in tests by recovering the signer address.
- Bitcoin: BIP-143 P2WPKH. Signatures are produced with `@noble/curves` (no WebAssembly), DER-encoded by bitcoinjs, and every input's signature is validated before finalisation.
- Solana: ed25519 over the compiled message, verified in tests with `Transaction.verifySignatures()`. The cluster is checked by genesis hash before the preview and before signing, since the signature itself would be valid on any cluster that knows the blockhash.
- The id shown after a broadcast, and kept in the journal, is computed from the signed bytes (Keccak-256, the Bitcoin txid, the first Solana signature).

## What an attacker can still do

- Show you a wrong balance and let you build a transaction you would not have built.
- Refuse to broadcast, or broadcast and never confirm.
- Correlate your addresses if you use a public endpoint.

The app reduces the first by showing the endpoint that answered and the chain check, and the third by defaulting to your own node. It cannot remove them.

## Reporting a vulnerability

Use GitHub's private vulnerability reporting: the **Security** tab of this repository,
then **Report a vulnerability**. If that button is not shown, email **iamsimoka@gmail.com** with the
subject `[security] walletlab`. Please do not open a public issue for a vulnerability.
This is a personal project; there is no bug bounty. Never include a real seed phrase or a
proof of concept that puts funds at risk.

The [shared security policy](https://github.com/simomistralii/.github/blob/main/SECURITY.md) says what to include and what happens next.
