import { describe, expect, it } from 'vitest';
import { signEvmTransaction } from '../src/core/sign/evm';
import { recoverTransactionAddress } from 'viem';
import { hexToBytes } from '../src/core/crypto/encoding';

describe('EVM signing against the published EIP-155 example', () => {
  // https://eips.ethereum.org/EIPS/eip-155 : the canonical signing example.
  const privateKey = hexToBytes('4646464646464646464646464646464646464646464646464646464646464646');
  const fields = {
    chainId: 1,
    nonce: 9,
    gasPrice: 20_000_000_000n,
    gas: 21_000n,
    to: '0x3535353535353535353535353535353535353535' as const,
    value: 1_000_000_000_000_000_000n,
  };
  const expected =
    '0xf86c098504a817c800825208943535353535353535353535353535353535353535880de0b6b3a76400008025a028ef61340bd939bc2195fe537567866003e1a15d3c71ff63e1590620aa636276a067cbe9d8997f761aecb703304b3800ccf555c9f3dc64214b297fb1966a3b6d83';

  it('reproduces the exact raw transaction from the EIP', async () => {
    await expect(signEvmTransaction(fields, privateKey)).resolves.toBe(expected);
  });

  it('recovers the signer address from the signature', async () => {
    const raw = await signEvmTransaction(fields, privateKey);
    await expect(recoverTransactionAddress({ serializedTransaction: raw as never })).resolves.toBe('0x9d8A62f656a8d1615C1294fd71e9CFb3E4855A4F');
  });
});
