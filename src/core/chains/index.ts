import type { ChainAdapter } from './adapter';
import { evmAdapter } from './evm';
import { bitcoinAdapter } from './bitcoin';
import { solanaAdapter } from './solana';
import { CHAIN_DEFS } from './defs';
import type { ChainId } from '../types';

const adapters: Record<'evm' | 'bitcoin' | 'solana', ChainAdapter> = {
  evm: evmAdapter,
  bitcoin: bitcoinAdapter,
  solana: solanaAdapter,
};

export function adapterFor(chain: ChainId): ChainAdapter {
  return adapters[CHAIN_DEFS[chain].family];
}

export type { ChainAdapter, SendRequest, HealthResult } from './adapter';
