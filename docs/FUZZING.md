# Fuzzing

Property-based fuzzing with [fast-check](https://fast-check.dev), run as part of `npm test` in `test/fuzz.test.ts`.

```bash
npm test                        # 2000 cases per property, seed 20261221
FUZZ_RUNS=20000 FUZZ_SEED=7 npx vitest run test/fuzz.test.ts   # a longer, differently seeded run
```

A failing property prints the shrunk counterexample, so a report comes with the exact input that broke it.

## What is fuzzed, and the property each one asserts

| Surface | Property |
| --- | --- |
| Amount parsing and formatting | Any base-unit value at any precision (0-18 decimals) round-trips exactly through `formatAmount` → `parseAmount`. Only a plain positive decimal is accepted; anything else throws. |
| Address validation | A random string either raises `AddressError` or returns an address that validates again unchanged. A single-character mutation of a checksummed EVM address is rejected. |
| Mnemonics | Random letter soup is either invalid (and `toSeed` throws a clean BIP-39 error) or, if valid, produces a 64-byte seed. Whitespace noise never changes the meaning of a valid phrase. |
| Vault record | A single-bit flip in the ciphertext, the salt or the IV always fails to decrypt. Structurally hostile records (wrong version, absurd iteration count, short salt or IV) always fail closed. |
| DER signatures | Any 64-byte compact signature round-trips through DER encode/decode; random bytes are rejected rather than decoded into garbage. |
| JSON-RPC responses | Hostile bodies (empty, `null`, `[]`, `{}`, `{"result":null}`, HTML, a result with no `error`) never become a trusted result; only a body with a real `result` key yields one, and errors arrive as `TransportError` or `JsonRpcError`. |
| Egress guard | A random URL is allowed only if it belongs to a configured endpoint. |
| Transaction bytes | Random hex either parses or throws a real `Error`, never a non-Error value. Hex helpers round-trip. |

## Result of the run reported on 2026-12-21

- 15 properties, seed 20261221, 2000 generated cases per property (120 for each vault-mutation field, 200 for hostile records): **all passed**.
- No crash, no hang, no case where a hostile input was accepted as valid.

Two findings came out of the fuzzing work itself, both in the test harness rather than the product: an `expect(...).rejects` that was not awaited inside an async property (which silently weakened the assertion), and the vault-mutation property initially asserting through that same unawaited form. Both are fixed; the properties now assert on an explicit `try/catch` so a swallowed rejection cannot pass.

## Honest limits

- This is property-based fuzzing of the parsers, not coverage-guided binary fuzzing of the signing code. It does not explore deep branch coverage inside `@noble/curves`, `bitcoinjs-lib` or `@solana/web3.js`; those are the dependencies' responsibility, and none of them is audited by this project.
- No fuzzing has been run against the browser build (IndexedDB, WebCrypto) or against the network layer with a real socket fuzzer.
- `sec-lab`, the separate security-lab effort, has not been involved: this task could not reach it, and the run above is what this repository can do on its own.
