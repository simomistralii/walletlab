import { privateKeyToAccount } from 'viem/accounts';
import { bytesToHex } from '../crypto/encoding';

export interface EvmTxFields {
  chainId: number;
  nonce: number;
  to: `0x${string}`;
  value: bigint;
  gas: bigint;
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
  gasPrice?: bigint;
  data?: `0x${string}`;
}

/** Sign an EVM transaction locally. Returns the raw signed transaction hex. */
export async function signEvmTransaction(fields: EvmTxFields, privateKey: Uint8Array): Promise<`0x${string}`> {
  if (privateKey.length !== 32) throw new Error('EVM private key must be 32 bytes');
  const account = privateKeyToAccount(`0x${bytesToHex(privateKey)}`);
  const base = {
    chainId: fields.chainId,
    nonce: fields.nonce,
    to: fields.to,
    value: fields.value,
    gas: fields.gas,
    data: fields.data,
  };
  if (fields.maxFeePerGas !== undefined && fields.maxPriorityFeePerGas !== undefined) {
    return account.signTransaction({
      ...base,
      type: 'eip1559',
      maxFeePerGas: fields.maxFeePerGas,
      maxPriorityFeePerGas: fields.maxPriorityFeePerGas,
    });
  }
  if (fields.gasPrice === undefined) throw new Error('a fee is required: either EIP-1559 fields or a gas price');
  return account.signTransaction({ ...base, type: 'legacy', gasPrice: fields.gasPrice });
}
