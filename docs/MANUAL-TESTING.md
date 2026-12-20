# Manual testing checklist

The automated suite covers derivation, the keystore, the RPC layer, signing and the full balance → fee → sign → broadcast path against a local mock node. It does **not** prove that a real node accepts what we sign. This checklist is what closes that gap.

## 1. Bitcoin Core (testnet)

```bash
bitcoind -testnet -server -rpcuser=dev -rpcpassword=dev -rpcport=18332 -fallbackfee=0.0001
bitcoin-cli -testnet -rpcuser=dev -rpcpassword=dev getnewaddress
bitcoin-cli -testnet -rpcuser=dev -rpcpassword=dev sendtoaddress <address> 0.01
```

- [ ] Point the wallet at `http://127.0.0.1:18332` (behind a small proxy that adds the `Authorization` header, since the app refuses credentials in a URL).
- [ ] The Bitcoin card shows "connected" and the balance from `scantxoutset` matches `bitcoin-cli getreceivedbyaddress`.
- [ ] Send a small amount to another testnet address; the preview shows the fee in sat/vB from `estimatesmartfee`.
- [ ] `bitcoin-cli -testnet getrawmempool` contains the txid the app printed.
- [ ] After a block, the history entry reads "confirmed" with confirmations from `getrawtransaction`.

## 2. EVM (Anvil, Sepolia fork)

```bash
anvil --fork-url <your sepolia node> --chain-id 11155111
```

- [ ] Point Ethereum at `http://127.0.0.1:8545`; the card shows "connected" and the balance matches `cast balance`.
- [ ] Send 0.001 to an Anvil account; `cast tx <hash>` shows the EIP-1559 fields the preview displayed.
- [ ] Switch the endpoint to a mainnet RPC; the card must report "wrong chain" and refuse to sign.

## 3. Solana devnet

```bash
solana-test-validator --rpc-port 8899
solana airdrop 2 <address> --url http://127.0.0.1:8899
```

- [ ] Point Solana at `http://127.0.0.1:8899`; the balance matches `solana balance`.
- [ ] Send 0.01 SOL; `solana confirm -v <signature>` succeeds.
- [ ] History shows the signature from `getSignaturesForAddress`.
- [ ] Add `https://api.mainnet-beta.solana.com` as the only Solana endpoint while on testnet: the card must report "wrong chain" and the send must be refused.

## 4. Keystore and UI

- [ ] Create a wallet, write the words down, confirm them; the mnemonic disappears from the screen.
- [ ] Reload: the app is locked. Wrong passphrase is refused; the right one unlocks.
- [ ] Lock, wait for the auto-lock timer, and confirm the app returns to the unlock screen.
- [ ] Delete the wallet: reload shows onboarding, and IndexedDB has no `vault` record.
- [ ] With the RPC log enabled, confirm entries show method, endpoint and duration, and never a signed payload.

## 5. Egress

- [ ] With devtools open, confirm the only requests go to the configured endpoints.
- [ ] Add `https://api.etherscan.io` as an endpoint and try to use it: the guard must refuse it (it is not a JSON-RPC node) and nothing must reach that host from the wallet's RPC path.
