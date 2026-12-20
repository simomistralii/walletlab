import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '../src/core/amounts';

describe('amount parsing', () => {
  it('parses decimal amounts exactly, without floating point', () => {
    expect(parseAmount('1', 18)).toBe(10n ** 18n);
    expect(parseAmount('0.1', 18)).toBe(10n ** 17n);
    expect(parseAmount('0.1', 18) + parseAmount('0.2', 18)).toBe(parseAmount('0.3', 18));
    expect(parseAmount('0.00000001', 8)).toBe(1n);
    expect(parseAmount('.5', 6)).toBe(500000n);
  });

  it('rejects ambiguous or invalid input', () => {
    for (const bad of ['', ' ', '1e18', '-1', '1,5', '0x10', 'abc', '1.2.3', '+1']) {
      expect(() => parseAmount(bad, 18)).toThrow();
    }
    expect(() => parseAmount('0', 18)).toThrow(/greater than zero/);
    expect(() => parseAmount('1.0000000001', 9)).toThrow(/too many decimals/);
  });

  it('formats back to a trimmed decimal string', () => {
    expect(formatAmount(10n ** 18n, 18)).toBe('1');
    expect(formatAmount(1n, 8)).toBe('0.00000001');
    expect(formatAmount(1500000000000000000n, 18)).toBe('1.5');
    expect(formatAmount(0n, 9)).toBe('0');
  });

  it('round-trips a range of values', () => {
    for (const [s, d] of [['123.456', 8], ['0.000001', 18], ['999999', 9]] as const) {
      expect(formatAmount(parseAmount(s, d), d)).toBe(s);
    }
  });
});
