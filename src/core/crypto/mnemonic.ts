import { generateMnemonic, mnemonicToSeedSync, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';

export const WORD_COUNTS = [12, 24] as const;
export type WordCount = (typeof WORD_COUNTS)[number];

/** Generate a BIP-39 mnemonic. 128 bits for 12 words, 256 for 24. */
export function generate(wordCount: WordCount = 12): string {
  if (!WORD_COUNTS.includes(wordCount)) throw new Error(`unsupported word count: ${wordCount}`);
  return generateMnemonic(wordlist, wordCount === 24 ? 256 : 128);
}

/** Normalise user input: trim, collapse whitespace, lowercase. */
export function normalize(input: string): string {
  return input.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function isValid(mnemonic: string): boolean {
  try {
    return validateMnemonic(normalize(mnemonic), wordlist);
  } catch {
    return false;
  }
}

export function assertValid(mnemonic: string): string {
  const m = normalize(mnemonic);
  if (!isValid(m)) throw new Error('invalid BIP-39 mnemonic (checksum or wordlist mismatch)');
  return m;
}

/** 64-byte BIP-39 seed. An optional passphrase is supported by the standard, and by this function. */
export function toSeed(mnemonic: string, passphrase = ''): Uint8Array {
  return mnemonicToSeedSync(assertValid(mnemonic), passphrase);
}

/** Which words of the mnemonic to re-ask during the "did you write it down" check. */
export function confirmationIndexes(length: number, count = 3): number[] {
  const indexes = new Set<number>();
  let cursor = 1;
  while (indexes.size < Math.min(count, length)) {
    indexes.add((cursor * 5 + 2) % length);
    cursor++;
  }
  return [...indexes].sort((a, b) => a - b);
}
