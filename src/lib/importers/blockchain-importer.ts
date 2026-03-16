// Blockchain Importer — Phase 1
// Supports EVM chains via Etherscan-compatible APIs (Ethereum, Polygon, Arbitrum, Optimism, BSC)
// Solana support coming in Phase 2

export type SupportedChain =
  | "ethereum"
  | "polygon"
  | "arbitrum"
  | "optimism"
  | "bsc";

export const CHAIN_LABELS: Record<SupportedChain, string> = {
  ethereum: "Ethereum",
  polygon: "Polygon",
  arbitrum: "Arbitrum",
  optimism: "Optimism",
  bsc: "BNB Smart Chain",
};

const ETHERSCAN_BASE_URLS: Record<SupportedChain, string> = {
  ethereum: "https://api.etherscan.io/api",
  polygon: "https://api.polygonscan.com/api",
  arbitrum: "https://api.arbiscan.io/api",
  optimism: "https://api-optimistic.etherscan.io/api",
  bsc: "https://api.bscscan.com/api",
};

const NATIVE_ASSET: Record<SupportedChain, string> = {
  ethereum: "ETH",
  polygon: "POL",
  arbitrum: "ETH",
  optimism: "ETH",
  bsc: "BNB",
};

export interface BlockchainTx {
  hash: string;
  timestamp: Date;
  from: string;
  to: string;
  asset: string;
  amount: string;
  contractAddress?: string;
  feeAsset: string;
  feeAmount: string;
  isError: boolean;
  txType: "native" | "erc20";
  rawData: Record<string, unknown>;
}

// ─────────────────────────────────────────────
// ETHERSCAN FETCH
// ─────────────────────────────────────────────

async function etherscanFetch(
  baseUrl: string,
  params: Record<string, string>,
  apiKey: string
): Promise<unknown[]> {
  const url = new URL(baseUrl);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("apikey", apiKey);

  const res = await fetch(url.toString());
  if (!res.ok) throw new Error(`Etherscan HTTP error: ${res.status}`);

  const json = (await res.json()) as { status: string; result: unknown[] | string; message: string };

  // status "0" with "No transactions found" is not an error
  if (json.status === "0" && json.message === "No transactions found") return [];
  if (json.status === "0") throw new Error(`Etherscan error: ${json.message}`);

  return Array.isArray(json.result) ? json.result : [];
}

// ─────────────────────────────────────────────
// MAIN IMPORT FUNCTION
// ─────────────────────────────────────────────

export async function fetchWalletTransactions(
  address: string,
  chain: SupportedChain,
  apiKey: string
): Promise<BlockchainTx[]> {
  const baseUrl = ETHERSCAN_BASE_URLS[chain];
  const nativeAsset = NATIVE_ASSET[chain];
  const addrLower = address.toLowerCase();

  const commonParams = {
    address,
    startblock: "0",
    endblock: "99999999",
    sort: "asc",
  };

  const [nativeTxs, erc20Txs] = await Promise.all([
    etherscanFetch(baseUrl, { module: "account", action: "txlist", ...commonParams }, apiKey),
    etherscanFetch(baseUrl, { module: "account", action: "tokentx", ...commonParams }, apiKey),
  ]);

  const txs: BlockchainTx[] = [];

  // Native transactions (ETH/MATIC/BNB)
  for (const raw of nativeTxs as Record<string, string>[]) {
    if (raw.isError === "1") continue;

    const valueWei = BigInt(raw.value ?? "0");
    if (valueWei === 0n) continue; // pure contract calls with no value

    const decimals = 18;
    const amount = (Number(valueWei) / Math.pow(10, decimals)).toString();
    const gasUsed = BigInt(raw.gasUsed ?? "0");
    const gasPrice = BigInt(raw.gasPrice ?? "0");
    const feeWei = gasUsed * gasPrice;
    const feeAmount = (Number(feeWei) / 1e18).toString();

    txs.push({
      hash: raw.hash,
      timestamp: new Date(parseInt(raw.timeStamp) * 1000),
      from: raw.from.toLowerCase(),
      to: (raw.to ?? "").toLowerCase(),
      asset: nativeAsset,
      amount,
      feeAsset: nativeAsset,
      feeAmount,
      isError: false,
      txType: "native",
      rawData: raw as unknown as Record<string, unknown>,
    });
  }

  // ERC20 token transfers
  for (const raw of erc20Txs as Record<string, string>[]) {
    const decimals = parseInt(raw.tokenDecimal ?? "18") || 18;
    const amount = (parseInt(raw.value ?? "0") / Math.pow(10, decimals)).toString();

    txs.push({
      hash: raw.hash,
      timestamp: new Date(parseInt(raw.timeStamp) * 1000),
      from: raw.from.toLowerCase(),
      to: raw.to.toLowerCase(),
      asset: raw.tokenSymbol ?? "UNKNOWN",
      amount,
      contractAddress: raw.contractAddress,
      feeAsset: nativeAsset,
      feeAmount: "0", // fee already captured in native tx
      isError: false,
      txType: "erc20",
      rawData: raw as unknown as Record<string, unknown>,
    });
  }

  // Sort by timestamp
  txs.sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());

  return txs;
}

// ─────────────────────────────────────────────
// DIRECTION HELPER
// ─────────────────────────────────────────────

export function getTxDirection(
  tx: BlockchainTx,
  walletAddress: string
): "in" | "out" | "internal" {
  const addr = walletAddress.toLowerCase();
  if (tx.from === addr && tx.to === addr) return "internal";
  if (tx.from === addr) return "out";
  return "in";
}
