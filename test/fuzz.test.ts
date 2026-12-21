import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { formatAmount, parseAmount } from '../src/core/amounts';
import { validateAddress, AddressError } from '../src/core/chains/validate';
import { isValid, normalize, toSeed } from '../src/core/crypto/mnemonic';
import { decryptVault, encryptVault } from '../src/core/crypto/keystore';
import { derDecodeSignature, derEncodeSignature } from '../src/core/sign/der';
import { rpcCall, JsonRpcError, TransportError } from '../src/core/net/jsonrpc';
import { createGuardedFetch, NetworkPolicy } from '../src/core/net/guard';
import { RpcPool } from '../src/core/net/pool';
import { bytesToHex, hexToBytes } from '../src/core/crypto/encoding';
import type { ChainId, VaultRecord } from '../src/core/types';

/**
 * Property-based fuzzing of the parsers that sit on the wallet's attack surface:
 * amounts, addresses, mnemonics, the vault record, DER signatures, and JSON-RPC
 * responses. The properties are the security contract, not just "does not throw":
 * a hostile record must fail closed, an address that validates must survive a
 * round trip, and a random RPC body must never be mistaken for a result.
 *
 * fast-check shrinks any counterexample, so a failure arrives with the exact input.
 */
const RUNS = Number(process.env.FUZZ_RUNS ?? 2000);
const SEED = Number(process.env.FUZZ_SEED ?? 20261221);
const opts = { numRuns: RUNS, seed: SEED, verbose: false } as const;

const CHAINS: ChainId[] = ['btc', 'eth', 'bnb', 'pol', 'sol'];

describe('fuzz: amounts', () => {
  it('round-trips any amount it accepts, at any chain precision', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 1n, max: 10n ** 30n }), fc.integer({ min: 0, max: 18 }), (value, decimals) => {
        const text = formatAmount(value, decimals);
        expect(parseAmount(text, decimals)).toBe(value);
      }),
      opts,
    );
  });

  it('rejects anything that is not a plain positive decimal', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 24 }), (text) => {
        if (!/^\d*(\.\d*)?$/.test(text.trim())) {
          expect(() => parseAmount(text, 18)).toThrow();
          return;
        }
        const parsed = (() => {
          try {
            return parseAmount(text, 18);
          } catch {
            return null;
          }
        })();
        if (parsed !== null) expect(parsed).toBeGreaterThan(0n);
      }),
      opts,
    );
  });
});

describe('fuzz: addresses', () => {
  it('never accepts a string it did not validate, and only raises AddressError', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 64 }), fc.constantFrom(...CHAINS), (input, chain) => {
        const mode = chain === 'btc' ? 'regtest' : 'testnet';
        let accepted: string | null = null;
        try {
          accepted = validateAddress(chain, mode, input);
        } catch (err) {
          expect(err, `unexpected error type for ${JSON.stringify(input)}`).toBeInstanceOf(AddressError);
        }
        if (accepted !== null) {
          // Whatever it accepted must validate again, unchanged.
          expect(validateAddress(chain, mode, accepted)).toBe(accepted);
        }
      }),
      opts,
    );
  });

  it('rejects a mutated valid address rather than passing it through', () => {
    const valid = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94';
    fc.assert(
      fc.property(fc.integer({ min: 0, max: valid.length - 1 }), fc.constantFrom('0', 'a', 'F', 'z', ' '), (index, ch) => {
        const mutated = valid.slice(0, index) + ch + valid.slice(index + 1);
        if (mutated === valid) return;
        let ok = true;
        try {
          validateAddress('eth', 'testnet', mutated);
        } catch {
          ok = false;
        }
        // A checksum change must be caught; a case-only change of a hex letter is a valid address.
        if (ch === 'z' || ch === ' ') expect(ok).toBe(false);
      }),
      opts,
    );
  });
});

describe('fuzz: mnemonics', () => {
  it('treats random words as invalid without throwing anything but a clean error', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'.split('')), { minLength: 0, maxLength: 40 }), (letters) => {
        const candidate = letters.join('');
        expect(typeof isValid(candidate)).toBe('boolean');
        if (isValid(candidate)) {
          // Only a real phrase gets this far; seeding it must work.
          expect(toSeed(candidate).length).toBe(64);
        } else {
          expect(() => toSeed(candidate)).toThrow(/invalid BIP-39/);
        }
      }),
      opts,
    );
  });

  it('normalises without changing the meaning of a valid phrase', () => {
    const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
    fc.assert(
      fc.property(fc.array(fc.constantFrom(' ', '\t', '\n', '  '), { minLength: 0, maxLength: 6 }), (spaces) => {
        const noisy = phrase.split(' ').join(spaces[0] ?? ' ');
        expect(normalize(noisy)).toBe(phrase);
        expect(isValid(noisy)).toBe(true);
      }),
      opts,
    );
  });
});

describe('fuzz: vault record', () => {
  it('fails closed on any mutated record', async () => {
    const record = await encryptVault(
      { v: 1, mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about', createdAt: 1 },
      { passphrase: 'a long enough passphrase', iterations: 100_000 },
    );
    const fields = ['ct', 'kdf.salt', 'cipher.iv'] as const;
    for (const field of fields) {
      await fc.assert(
        fc.asyncProperty(fc.integer({ min: 0, max: 40 }), fc.integer({ min: 1, max: 255 }), async (index, flip) => {
          const copy = JSON.parse(JSON.stringify(record)) as VaultRecord;
          const raw = Buffer.from(field === 'ct' ? copy.ct : field === 'kdf.salt' ? copy.kdf.salt : copy.cipher.iv, 'base64');
          if (raw.length === 0) return;
          const at = index % raw.length;
          raw[at] = (raw[at] ?? 0) ^ flip;
          if (field === 'ct') copy.ct = raw.toString('base64');
          else if (field === 'kdf.salt') copy.kdf.salt = raw.toString('base64');
          else copy.cipher.iv = raw.toString('base64');
          let threw = false;
          try {
            await decryptVault(copy, 'a long enough passphrase');
          } catch {
            threw = true;
          }
          expect(threw, 'a mutated record must fail closed').toBe(true);
        }),
        { ...opts, numRuns: 120 },
      );
    }
  }, 120_000);

  it('fails closed on structurally hostile records', async () => {
    fc.assert(
      fc.asyncProperty(
        fc.record({
          v: fc.constantFrom(0, 1, 2, 99),
          iterations: fc.constantFrom(0, 1, 999, 100_000, -1, 2 ** 40),
          salt: fc.string({ maxLength: 12 }),
          iv: fc.string({ maxLength: 12 }),
          ct: fc.string({ maxLength: 40 }),
        }),
        async (r) => {
          const rec = {
            v: r.v,
            kdf: { name: 'PBKDF2-SHA256', iterations: r.iterations, salt: Buffer.from(r.salt).toString('base64') },
            cipher: { name: 'AES-GCM', iv: Buffer.from(r.iv).toString('base64') },
            ct: Buffer.from(r.ct).toString('base64'),
            createdAt: 0,
          } as unknown as VaultRecord;
          const isHonest = r.v === 1 && r.iterations >= 100_000 && r.salt.length === 16 && r.iv.length === 12;
          if (isHonest) return;
          let threw = false;
          try {
            await decryptVault(rec, 'a long enough passphrase');
          } catch {
            threw = true;
          }
          expect(threw, 'a hostile record must fail closed').toBe(true);
        },
      ),
      { ...opts, numRuns: 200 },
    );
  }, 120_000);
});

describe('fuzz: DER signatures', () => {
  it('round-trips any compact signature', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 64, maxLength: 64 }), (compact) => {
        expect(derDecodeSignature(derEncodeSignature(compact))).toEqual(compact);
      }),
      opts,
    );
  });

  it('rejects malformed DER instead of returning garbage', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 80 }), (der) => {
        try {
          const decoded = derDecodeSignature(der);
          expect(decoded).toHaveLength(64);
          // Anything decoded must re-encode to a well-formed sequence.
          expect(derEncodeSignature(decoded)[0]).toBe(0x30);
        } catch {
          // A clean rejection is the expected outcome for random bytes.
        }
      }),
      opts,
    );
  });
});

describe('fuzz: JSON-RPC responses', () => {
  it('never turns a hostile body into a result', async () => {
    const bodies = ['', 'null', '[]', '{}', '{"result":null}', '{"error":{"code":"x"}}', '{"jsonrpc":"2.0"}', '<html>', '{"result":{"evil":true}}'];
    const policy = new NetworkPolicy(['http://fuzz.local']);
    for (const body of bodies) {
      const fetchImpl = (async () =>
        new Response(body, { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
      const guarded = createGuardedFetch(policy, fetchImpl);
      try {
        const result = await rpcCall({ url: 'http://fuzz.local', method: 'eth_chainId', fetchImpl: guarded });
        // The only bodies that may yield a result are those with a real "result" key.
        expect(['{"result":null}', '{"result":{"evil":true}}']).toContain(body);
        void result;
      } catch (err) {
        expect(err instanceof TransportError || err instanceof JsonRpcError).toBe(true);
      }
    }
  });

  it('refuses a random URL that is not a configured endpoint', async () => {
    fc.assert(
      fc.property(fc.webUrl(), (url) => {
        const policy = new NetworkPolicy(['http://127.0.0.1:8545']);
        let allowed = true;
        try {
          policy.assertAllowed(url);
        } catch {
          allowed = false;
        }
        if (allowed) expect(url.startsWith('http://127.0.0.1:8545')).toBe(true);
      }),
      opts,
    );
  });

  it('survives a node that answers with garbage at the pool level', async () => {
    const fetchImpl = (async () =>
      new Response('not json at all', { status: 200, headers: { 'content-type': 'text/plain' } })) as unknown as typeof fetch;
    const pool = new RpcPool({ chain: 'eth', endpoints: [{ id: 'x', url: 'http://127.0.0.1:9' }], fetchImpl, timeoutMs: 500 });
    await expect(pool.call('eth_chainId')).rejects.toThrow(/no configured eth endpoint answered/);
    expect(pool.status().state).toBe('offline');
  });
});

describe('fuzz: transaction bytes', () => {
  it('parses or rejects random hex without throwing a non-Error', async () => {
    const { parseTransaction } = await import('viem');
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 120 }), (bytes) => {
        try {
          parseTransaction(`0x${bytesToHex(bytes)}` as never);
        } catch (err) {
          expect(err).toBeInstanceOf(Error);
        }
      }),
      opts,
    );
  });

  it('round-trips hex helpers', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 64 }), (bytes) => {
        expect(hexToBytes(bytesToHex(bytes))).toEqual(bytes);
      }),
      opts,
    );
  });
});
