# Real-node verification

The MVP was proven against a mock JSON-RPC node. This is the run against real node software, on 2026-12-21, on the machine that built it.

Everything below was produced by the wallet's own code path (`WalletClient` → chain adapter → local signature → broadcast), not by a script that re-implements it. The tests live in `test/realnode.*.test.ts` and are skipped unless their RPC URL is set, so `npm test` stays hermetic.

| Chain | Node | Chain id / chain | Transaction | Mined | Fee | Balance |
| --- | --- | --- | --- | --- | --- | --- |
| EVM | Anvil 1.11.0 | `0xaa36a7` (11155111, Sepolia id) | `0xdc67e137f4a2a5ffb9be65e672a79ba69a5e76f70f2c97224a231e6e274c42a6` | block 1, gas 21000 | 0.000063 ETH | 1 → 0.989958 |
| Solana | solana-test-validator (agave 4.4.2) | devnet | `3oGFzyYfh1enDURxcHYvvCrt5jrA68ENXejMihr73Cp9eoyq7oPUNj1HDMbNiQLxHxHVd9igWHUuwfaJe6T7Z2C9` | confirmed, slot 66 | 5000 lamports | 2 → 1.989995 SOL |
| Bitcoin | Bitcoin Core 27.2 | `regtest` | `01ce606023f847e1cc772c8d831ed45d979e5c9ca7d8aacce63251c0ea926176` (funding `edd6d142744500dc374dce8d8e0bd6c3b23af2440198ecc8978220f1275aac8b`) | 1 confirmation, block `0b0e6c85fe6fa716a621e7e8b76171dd274ba17b896cbb73b213e14f763bae1c` | 141 sat | 0.5 → 0.39999859 BTC |

## How to reproduce

```bash
# EVM
anvil --chain-id 11155111 --port 8545 &
RPC_URL=http://127.0.0.1:8545 npx vitest run test/realnode.evm.test.ts

# Solana
solana-test-validator --reset --quiet &
SOL_RPC_URL=http://127.0.0.1:8899 npx vitest run test/realnode.sol.test.ts

# Bitcoin (regtest), with a proxy that adds Core's RPC credentials
bitcoind -regtest -rpcuser=dev -rpcpassword=dev -rpcport=18443 -fallbackfee=0.0002 -txindex -daemon
node scripts/bitcoin-rpc-proxy.mjs 18332 18443 dev dev &
BTC_RPC_URL=http://127.0.0.1:18332 npx vitest run test/realnode.btc.test.ts
```

## What this run found

Three real defects, none of which the mock node could have caught.

1. **Solana broadcast used a method that no longer exists.** Agave removed the `sendRawTransaction` alias; a current node answers `-32601 Method not found` and takes the transaction through `sendTransaction`. The adapter now calls `sendTransaction` and falls back to `sendRawTransaction` only on that exact error, so older nodes still work. Covered by `test/solana-broadcast.test.ts`.

2. **Bitcoin signatures were double-hashed.** `@noble/curves` v2 defaults to `prehash: true`, which SHA-256s the message before signing. A BIP-143 sighash is already a digest, so the wallet was signing `sha256(sighash)`. Every internal check passed, because the same library verified what it had produced. Bitcoin Core rejected it with `mandatory-script-verify-flag-failed (Signature must be zero for failed CHECK(MULTI)SIG operation)`. Fixed with `prehash: false` in both signing and verification. This is the single strongest argument for the real-node run: a self-consistent implementation can be consistently wrong.

3. **Bitcoin Core's error messages were being thrown away.** Core answers JSON-RPC errors with HTTP 500 and a proper error body; the client treated any non-2xx as a bare transport failure, so the user saw "HTTP 500" and not the node's explanation. The client now parses the body and raises the node's own error. That change is what made defect 2 diagnosable at all.

Two smaller changes came out of the run:

- Solana balance reads now ask for `confirmed` commitment, matching the send path; without it a balance read right after a confirmed transfer showed the pre-transfer amount.
- Bitcoin gained a `regtest` network mode (derivation, address prefixes, node chain check, and a settings chip), so the wallet can be pointed at a local Core node without weakening the chain guard: `regtest` is its own mode, and a mainnet node is still refused for a test configuration.

## What is still not proven

- **Public testnets.** These runs used local node software: Anvil, `solana-test-validator` and Core in regtest. No public Sepolia, Amoy or Solana devnet transaction was made, because that needs testnet funds from a faucet, and a faucet is an external service the wallet is not allowed to depend on (and would not prove anything the local node did not).
- **Bitcoin on a public chain.** Core regtest is a real node with real script verification, but it is not testnet3 or signet: mining on those needs hashpower.
- **EVM mainnet semantics.** Anvil executes the EVM faithfully for a plain transfer; it does not prove behaviour under congestion, reorgs or a real base-fee market.
