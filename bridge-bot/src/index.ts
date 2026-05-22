/**
 * CyberPets Bridge Bot — Entry Point
 *
 * Watches Ronin treasury for payments, bridges actions to Ergo via Plasma Service.
 *
 * Usage:
 *   DRY_RUN=true npm run dev     # detect + log, no Ergo TXs
 *   DRY_RUN=false npm start      # full bridge operation
 */

import {
  validateConfig,
  RONIN_POLL_INTERVAL_MS,
  DRY_RUN,
  ERGO_TREASURY_ADDRESS,
} from './config';
import { logger } from './logger';
import { getCurrentRoninBlock, scanBlocks, getSafeBlock } from './ronin-watcher';
import { dispatchPayment, processPendingActions } from './dispatcher';
import { getLastRoninBlock, setLastRoninBlock } from './bridge-db';
import { isPlasmaReady } from './plasma-client';
import { setBotErgoTree } from './ergo-tx';

// ── Bot State ─────────────────────────────────────────────────────────────────

let isRunning = false;
let actionsProcessed = 0;
let actionsFailed = 0;

// ── Main Loop ─────────────────────────────────────────────────────────────────

async function pollCycle(): Promise<void> {
  try {
    // Get current Ronin block and calculate safe range
    const currentBlock = await getCurrentRoninBlock();
    const safeBlock = getSafeBlock(currentBlock);
    const lastScanned = await getLastRoninBlock();

    // Nothing new to scan
    if (lastScanned >= safeBlock) {
      logger.debug('No new confirmed blocks', { lastScanned, safeBlock, currentBlock });
      return;
    }

    // Scan new blocks for treasury payments
    const payments = await scanBlocks(lastScanned + 1, safeBlock);

    // Process each payment
    for (const payment of payments) {
      try {
        await dispatchPayment(payment);
        actionsProcessed++;
      } catch (err) {
        actionsFailed++;
        logger.error('Failed to dispatch payment', {
          txHash: payment.txHash,
          error: (err as Error).message,
        });
      }
    }

    // Update cursor (even if no payments found — advance the pointer)
    // Cap at the batch limit (scanBlocks caps at 50 blocks)
    const scannedTo = Math.min(safeBlock, lastScanned + 50);
    await setLastRoninBlock(scannedTo);

    if (payments.length > 0) {
      logger.info('Poll cycle complete', {
        blocksScanned: scannedTo - lastScanned,
        paymentsFound: payments.length,
        totalProcessed: actionsProcessed,
        totalFailed: actionsFailed,
      });
    }
  } catch (err) {
    logger.error('Poll cycle error', { error: (err as Error).message });
  }
}

// ── Startup ───────────────────────────────────────────────────────────────────

async function start(): Promise<void> {
  logger.info('═══════════════════════════════════════════════════════');
  logger.info('  CyberPets Bridge Bot starting...');
  logger.info(`  Mode: ${DRY_RUN ? 'DRY RUN (no Ergo TXs)' : 'LIVE'}`);
  logger.info('═══════════════════════════════════════════════════════');

  // Validate config
  const configErrors = validateConfig();
  if (configErrors.length > 0) {
    logger.error('Configuration errors:', { errors: configErrors });
    process.exit(1);
  }

  // Set up bot ErgoTree from treasury address (for UTXO selection)
  // BOT-ADAPT: In production, derive from ERGO_BOT_MNEMONIC instead
  // For now, we use the treasury address as the bot's address
  // This means the bot IS the treasury (simplest model)
  const decoded = base58Decode(ERGO_TREASURY_ADDRESS);
  const botErgoTree = Buffer.from(decoded.slice(1, 37)).toString('hex');
  setBotErgoTree(botErgoTree);
  logger.info('Bot ErgoTree configured', { address: ERGO_TREASURY_ADDRESS });

  // Check Plasma Service connectivity
  const plasmaOk = await isPlasmaReady();
  if (!plasmaOk) {
    logger.warn('Plasma Service not reachable or busy — will retry on first action');
  } else {
    logger.info('Plasma Service connected and idle');
  }

  // Process any pending actions from previous run
  const retried = await processPendingActions();
  if (retried > 0) {
    logger.info(`Retried ${retried} pending actions from previous run`);
  }

  // Start poll loop
  isRunning = true;
  logger.info(`Starting poll loop (interval: ${RONIN_POLL_INTERVAL_MS}ms)`);

  const poll = async () => {
    while (isRunning) {
      await pollCycle();
      await sleep(RONIN_POLL_INTERVAL_MS);
    }
  };

  poll().catch((err) => {
    logger.error('Fatal poll loop error', { error: (err as Error).message });
    process.exit(1);
  });
}

// ── Graceful Shutdown ─────────────────────────────────────────────────────────

function shutdown(signal: string): void {
  logger.info(`Received ${signal} — shutting down gracefully...`);
  isRunning = false;

  // Give in-flight operations 10s to complete
  setTimeout(() => {
    logger.info('Bridge bot stopped', {
      actionsProcessed,
      actionsFailed,
    });
    process.exit(0);
  }, 10_000);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// ── Helpers ───────────────────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function base58Decode(str: string): Uint8Array {
  const bytes: number[] = [0];
  for (const char of str) {
    const idx = BASE58_ALPHABET.indexOf(char);
    if (idx < 0) throw new Error(`Invalid base58 char: ${char}`);
    let carry = idx;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (const char of str) {
    if (char !== '1') break;
    bytes.push(0);
  }
  return new Uint8Array(bytes.reverse());
}

// ── Run ───────────────────────────────────────────────────────────────────────

start();
