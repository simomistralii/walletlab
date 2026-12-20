import { CHAIN_DEFS } from './chains/defs';
import type { ChainId } from './types';

/** Parse a human decimal amount into base units. Rejects anything ambiguous. */
export function parseAmount(input: string, decimals: number): bigint {
  const raw = input.trim();
  if (!raw) throw new Error('amount is empty');
  if (!/^\d*(\.\d*)?$/.test(raw)) throw new Error('amount must be a plain decimal number: no sign, no exponent, no separators');
  const [whole = '', frac = ''] = raw.split('.');
  if (whole === '' && frac === '') throw new Error('amount is empty');
  if (frac.length > decimals) throw new Error(`too many decimals: ${decimals} allowed`);
  const padded = frac.padEnd(decimals, '0');
  const value = BigInt((whole || '0') + padded);
  if (value <= 0n) throw new Error('amount must be greater than zero');
  return value;
}

/** Format base units as a decimal string, trimming trailing zeros. */
export function formatAmount(baseUnits: bigint, decimals: number): string {
  const negative = baseUnits < 0n;
  const abs = negative ? -baseUnits : baseUnits;
  const s = abs.toString().padStart(decimals + 1, '0');
  const whole = s.slice(0, s.length - decimals);
  const frac = s.slice(s.length - decimals).replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole}${frac ? '.' + frac : ''}`;
}

export function parseChainAmount(input: string, chain: ChainId): bigint {
  return parseAmount(input, CHAIN_DEFS[chain].decimals);
}

export function formatChainAmount(baseUnits: bigint | string, chain: ChainId): string {
  return formatAmount(BigInt(baseUnits), CHAIN_DEFS[chain].decimals);
}
