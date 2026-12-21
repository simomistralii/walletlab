import type { ChainFamily, ChainId, ChainSettings, Endpoint, NetworkMode } from '../types';

export interface ChainDef {
  id: ChainId;
  family: ChainFamily;
  name: string;
  symbol: string;
  decimals: number;
  /** BIP-44 coin type. All EVM chains share 60. */
  coinType: number;
  /** EVM only: expected eth_chainId, per network mode. */
  evmChainId?: Record<NetworkMode, string>;
  /** BIP-32/44 derivation path, per network mode. */
  path: Record<NetworkMode, string>;
  /** Bitcoin only: the value getblockchaininfo.chain must report. */
  bitcoinChain?: Record<NetworkMode, string>;
  /** Presets are raw public RPC endpoints or local nodes. No explorer, no vendor SDK. */
  presets: Record<NetworkMode, Endpoint[]>;
  /** Short honesty note shown in settings. */
  endpointNote: string;
}

const ep = (id: string, url: string, label?: string): Endpoint => ({ id, url, label });

export const CHAIN_DEFS: Record<ChainId, ChainDef> = {
  btc: {
    id: 'btc',
    family: 'bitcoin',
    name: 'Bitcoin',
    symbol: 'BTC',
    decimals: 8,
    coinType: 84,
    path: { testnet: "m/84'/1'/0'/0/0", mainnet: "m/84'/0'/0'/0/0", regtest: "m/84'/1'/0'/0/0" },
    bitcoinChain: { testnet: 'test', mainnet: 'main', regtest: 'regtest' },
    presets: {
      testnet: [ep('core-testnet', 'http://127.0.0.1:18332', 'Bitcoin Core, testnet RPC')],
      mainnet: [ep('core-mainnet', 'http://127.0.0.1:8332', 'Bitcoin Core, mainnet RPC')],
      regtest: [ep('core-regtest', 'http://127.0.0.1:18332', 'Bitcoin Core, regtest RPC (via your proxy)')],
    },
    endpointNote:
      'Bitcoin has no public RPC preset on purpose: an unauthenticated Bitcoin RPC is rare, and an explorer is out of bounds. Point this at your own Core node (server=1, rpcuser/rpcpassword, or a cookie file behind a local proxy).',
  },
  eth: {
    id: 'eth',
    family: 'evm',
    name: 'Ethereum',
    symbol: 'ETH',
    decimals: 18,
    coinType: 60,
    evmChainId: { testnet: '0xaa36a7', mainnet: '0x1', regtest: '0x7a69' },
    path: { testnet: "m/44'/60'/0'/0/0", mainnet: "m/44'/60'/0'/0/0", regtest: "m/44'/60'/0'/0/0" },
    presets: {
      testnet: [
        ep('sepolia-publicnode', 'https://ethereum-sepolia-rpc.publicnode.com', 'publicnode (Sepolia)'),
        ep('sepolia-drpc', 'https://sepolia.drpc.org', 'dRPC (Sepolia)'),
      ],
      mainnet: [ep('eth-publicnode', 'https://ethereum-rpc.publicnode.com', 'publicnode (mainnet)')],
      regtest: [ep('anvil', 'http://127.0.0.1:8545', 'Anvil, local dev chain')],
    },
    endpointNote:
      'Raw JSON-RPC. A public endpoint can log your addresses and censor transactions; your own node cannot be censored by a third party.',
  },
  bnb: {
    id: 'bnb',
    family: 'evm',
    name: 'BNB Smart Chain',
    symbol: 'BNB',
    decimals: 18,
    coinType: 60,
    evmChainId: { testnet: '0x61', mainnet: '0x38', regtest: '0x7a69' },
    path: { testnet: "m/44'/60'/0'/0/0", mainnet: "m/44'/60'/0'/0/0", regtest: "m/44'/60'/0'/0/0" },
    presets: {
      testnet: [
        ep('bnb-testnet-publicnode', 'https://bsc-testnet-rpc.publicnode.com', 'publicnode (testnet)'),
        ep('bnb-testnet-seed', 'https://data-seed-prebsc-1-s1.bnbchain.org:8545', 'BNB Chain seed (testnet)'),
      ],
      mainnet: [ep('bnb-publicnode', 'https://bsc-rpc.publicnode.com', 'publicnode (mainnet)')],
      regtest: [],
    },
    endpointNote: 'Raw JSON-RPC. BNB Chain testnet is chain id 97 (0x61).',
  },
  pol: {
    id: 'pol',
    family: 'evm',
    name: 'Polygon',
    symbol: 'POL',
    decimals: 18,
    coinType: 60,
    evmChainId: { testnet: '0x13882', mainnet: '0x89', regtest: '0x7a69' },
    path: { testnet: "m/44'/60'/0'/0/0", mainnet: "m/44'/60'/0'/0/0", regtest: "m/44'/60'/0'/0/0" },
    presets: {
      testnet: [ep('amoy-publicnode', 'https://polygon-amoy-bor-rpc.publicnode.com', 'publicnode (Amoy)')],
      mainnet: [ep('polygon-publicnode', 'https://polygon-bor-rpc.publicnode.com', 'publicnode (mainnet)')],
      regtest: [],
    },
    endpointNote: 'Raw JSON-RPC. Polygon testnet is Amoy, chain id 80002 (0x13882).',
  },
  sol: {
    id: 'sol',
    family: 'solana',
    name: 'Solana',
    symbol: 'SOL',
    decimals: 9,
    coinType: 501,
    path: { testnet: "m/44'/501'/0'/0'", mainnet: "m/44'/501'/0'/0'", regtest: "m/44'/501'/0'/0'" },
    presets: {
      testnet: [ep('solana-devnet', 'https://api.devnet.solana.com', 'Solana devnet')],
      mainnet: [ep('solana-mainnet', 'https://api.mainnet-beta.solana.com', 'Solana mainnet-beta')],
      regtest: [ep('solana-test-validator', 'http://127.0.0.1:8899', 'solana-test-validator')],
    },
    endpointNote: 'Raw JSON-RPC. The public devnet endpoint is rate limited; run solana-test-validator for heavy use.',
  },
};

export const CHAIN_IDS = Object.keys(CHAIN_DEFS) as ChainId[];

export function defaultSettings(): Record<ChainId, ChainSettings> {
  const out = {} as Record<ChainId, ChainSettings>;
  for (const id of CHAIN_IDS) {
    out[id] = {
      chain: id,
      mode: 'testnet',
      endpoints: CHAIN_DEFS[id].presets.testnet.map((e) => ({ ...e })),
      logScanBlocks: 2000,
    };
  }
  return out;
}

export function chainDef(chain: ChainId): ChainDef {
  return CHAIN_DEFS[chain];
}

/** All configured endpoint URLs, used to build the network allowlist. */
export function allowedUrls(settings: Record<ChainId, ChainSettings>): string[] {
  const urls: string[] = [];
  for (const id of CHAIN_IDS) {
    for (const e of settings[id]?.endpoints ?? []) urls.push(e.url);
  }
  return urls;
}
