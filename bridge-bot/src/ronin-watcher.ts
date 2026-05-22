import { ethers } from 'ethers';
import {
  RONIN_RPC_URL,
  RONIN_CHAIN_ID,
  RONIN_TREASURY_ADDRESS,
  RONIN_CONFIRMATION_BLOCKS,
  MIN_ACTION_VALUE_WEI,
} from './config';
import { logger } from './logger';
import type { RoninPayment } from './types';

// ── Ronin RPC Provider ────────────────────────────────────────────────────────

let _provider: ethers.JsonRpcProvider | null = null;

function getProvider(): ethers.JsonRpcProvider {
  if (!_provider) {
    _provider = new ethers.JsonRpcProvider(
      RONIN_RPC_URL,
      ethers.Network.from(RONIN_CHAIN_ID),
      { staticNetwork: true }
    );
  }
  return _provider;
}

// ── Block Scanning ────────────────────────────────────────────────────────────

/**
 * Get the current Ronin block number.
 */
export async function getCurrentRoninBlock(): Promise<number> {
  const provider = getProvider();
  return provider.getBlockNumber();
}

/**
 * Scan a range of Ronin blocks for native RON transfers to the treasury address.
 *
 * We can't use eth_getLogs for native transfers (only for ERC-20 events),
 * so we scan block-by-block and check each transaction.
 *
 * For efficiency, we scan in batches and only look at TXs where:
 *   1. tx.to === treasury address
 *   2. tx.value >= minimum action value
 *   3. tx.data is non-empty (contains memo)
 *
 * @param fromBlock - Start block (inclusive)
 * @param toBlock   - End block (inclusive)
 * @returns Array of detected payments
 */
export async function scanBlocks(
  fromBlock: number,
  toBlock: number
): Promise<RoninPayment[]> {
  const provider = getProvider();
  const payments: RoninPayment[] = [];

  // Cap batch size to prevent overwhelming the RPC
  const MAX_BATCH = 50;
  const actualTo = Math.min(toBlock, fromBlock + MAX_BATCH - 1);

  logger.debug(`Scanning Ronin blocks ${fromBlock}–${actualTo}`);

  for (let blockNum = fromBlock; blockNum <= actualTo; blockNum++) {
    let block: ethers.Block | null;
    try {
      block = await provider.getBlock(blockNum, true); // prefetch TXs
    } catch (err) {
      logger.warn(`Failed to fetch Ronin block ${blockNum}`, {
        error: (err as Error).message,
      });
      continue;
    }

    if (!block || !block.prefetchedTransactions) continue;

    for (const tx of block.prefetchedTransactions) {
      // Filter: must be to treasury
      if (!tx.to || tx.to.toLowerCase() !== RONIN_TREASURY_ADDRESS) continue;

      // Filter: must have non-trivial value
      if (tx.value < MIN_ACTION_VALUE_WEI) continue;

      // Filter: must have data field (memo)
      if (!tx.data || tx.data === '0x' || tx.data === '0x00') continue;

      // Decode memo from data field
      const memo = decodeDataField(tx.data);
      if (!memo) continue;

      payments.push({
        txHash: tx.hash,
        blockNumber: blockNum,
        sender: tx.from.toLowerCase(),
        recipient: tx.to.toLowerCase(),
        valueWei: tx.value,
        dataHex: tx.data,
        memo,
        timestamp: block.timestamp,
      });

      logger.info('Detected Ronin treasury payment', {
        txHash: tx.hash,
        block: blockNum,
        sender: tx.from,
        value: ethers.formatEther(tx.value) + ' RON',
        memo,
      });
    }
  }

  return payments;
}

/**
 * Decode a hex data field to UTF-8 string.
 */
function decodeDataField(dataHex: string): string | null {
  const hex = dataHex.startsWith('0x') ? dataHex.slice(2) : dataHex;
  if (hex.length === 0 || hex.length % 2 !== 0) return null;

  try {
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < hex.length; i += 2) {
      bytes[i / 2] = parseInt(hex.substring(i, i + 2), 16);
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Calculate the safe-to-process block number (current - confirmations).
 */
export function getSafeBlock(currentBlock: number): number {
  return Math.max(0, currentBlock - RONIN_CONFIRMATION_BLOCKS);
}

/**
 * Verify that a specific Ronin TX exists and is confirmed.
 * Used for re-validation of pending entries on restart.
 */
export async function verifyRoninTx(
  txHash: string
): Promise<{ confirmed: boolean; blockNumber?: number }> {
  const provider = getProvider();

  try {
    const receipt = await provider.getTransactionReceipt(txHash);
    if (!receipt) return { confirmed: false };
    if (receipt.status !== 1) return { confirmed: false };

    const current = await getCurrentRoninBlock();
    const confirmations = current - receipt.blockNumber;

    return {
      confirmed: confirmations >= RONIN_CONFIRMATION_BLOCKS,
      blockNumber: receipt.blockNumber,
    };
  } catch (err) {
    logger.warn('Failed to verify Ronin TX', {
      txHash,
      error: (err as Error).message,
    });
    return { confirmed: false };
  }
}
