#!/usr/bin/env python3
"""Regenerate test/fixtures/derivation-vectors.json with an implementation that is
independent of the code under test (bip_utils), so the TypeScript derivation is
checked against something other than itself.

    python3 -m pip install bip_utils
    python3 scripts/gen-vectors.py > test/fixtures/derivation-vectors.json
"""
import json
from bip_utils import (
    Bip39SeedGenerator, Bip44, Bip84, Bip44Coins, Bip84Coins, Bip44Changes,
    Bip32Slip10Ed25519, SolAddrEncoder,
)

MNEMONIC = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
seed = Bip39SeedGenerator(MNEMONIC).Generate()


def bip(cls, coin, path):
    ctx = cls.FromSeed(seed, coin).Purpose().Coin().Account(0).Change(Bip44Changes.CHAIN_EXT).AddressIndex(0)
    return {
        "path": path,
        "address": ctx.PublicKey().ToAddress(),
        "pubkey_hex": ctx.PublicKey().RawCompressed().ToHex(),
        "privkey_hex": ctx.PrivateKey().Raw().ToHex(),
    }


out = {
    "note": (
        "Cross-implementation reference, generated independently of the code under test with bip_utils. "
        "Solana: bip_utils' Bip44Coins.SOLANA preset derives a different path than the ecosystem convention, "
        "so this row is taken from bip_utils Bip32Slip10Ed25519.DerivePath(\"m/44'/501'/0'/0'\") and cross-checked "
        "against ed25519-hd-key. See docs/DERIVATION.md."
    ),
    "mnemonic": MNEMONIC,
    "seed_hex": seed.hex(),
    "vectors": {
        "btc84_main": bip(Bip84, Bip84Coins.BITCOIN, "m/84'/0'/0'/0/0"),
        "btc84_test": bip(Bip84, Bip84Coins.BITCOIN_TESTNET, "m/84'/1'/0'/0/0"),
        "eth_main": bip(Bip44, Bip44Coins.ETHEREUM, "m/44'/60'/0'/0/0"),
    },
}

sol = Bip32Slip10Ed25519.FromSeed(seed).DerivePath("m/44'/501'/0'/0'")
out["vectors"]["sol_main"] = {
    "path": "m/44'/501'/0'/0'",
    "address": SolAddrEncoder().EncodeKey(sol.PublicKey().KeyObject()),
    "pubkey_hex": sol.PublicKey().RawCompressed().ToHex(),
    "privkey_hex": sol.PrivateKey().Raw().ToHex(),
}
print(json.dumps(out, indent=1))
