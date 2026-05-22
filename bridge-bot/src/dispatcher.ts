/**
 * Bridge Bot — Action Dispatcher.
 *
 * Orchestrates the full pipeline:
 *   Ronin payment detected
 *     → decode memo
 *     → check idempotency
 *     → resolve creature mapping
 *     → get Plasma proof
 *     → build Ergo TX
 *     → sign + submit
 *     → commit Plasma (or rollback on failure)
 *     → update bridge log
 */

import { logger } from './logger';
import { DRY_RUN, SEASON_NFT_ID } from './config';
import { parseAndValidatePayment } from './memo-parser';
import * as db from './bridge-db';
import * as plasma from './plasma-client';
import * as ergoTx from './ergo-tx';
import type { ActionRequest, RoninPayment, BridgeLogEntry } from './types';
import { createHash } from 'crypto';

// ── Creature Key Derivation ───────────────────────────────────────────────────

/**
 * Derive a deterministic Ergo AVL key from a Ronin wallet + token ID.
 * Uses blake2b256(ronin_wallet || ronin_token_id) — same as the mirror-on-first-action model.
 *
 * BOT-ADAPT: Node.js crypto doesn't have blake2b by default.
 * We use sha256 as a placeholder. For production, use @noble/hashes/blake2b.
 * The key just needs to be deterministic and 32 bytes.
 */
function deriveErgoTokenId(roninWallet: string, roninTokenId: string): string {
  // BOT-ADAPT: Replace with blake2b256 for production parity with Ergo conventions
  const hash = createHash('sha256');
  hash.update(roninWallet.toLowerCase());
  hash.update(roninTokenId);
  return hash.digest('hex');
}

// ── Main Dispatch ─────────────────────────────────────────────────────────────

/**
 * Process a single Ronin payment through the full bridge pipeline.
 */
export async function dispatchPayment(payment: RoninPayment): Promise<void> {
  const { txHash } = payment;

  // 1. Parse and validate
  const parsed = parseAndValidatePayment(payment.dataHex, payment.valueWei);
  if ('error' in parsed) {
    logger.warn('Skipping invalid payment', { txHash, error: parsed.error, memo: payment.memo });
    return;
  }

  const action = parsed.action;
  logger.info('Processing action', {
    txHash,
    type: action.type,
    sender: payment.sender,
  });

  // 2. Idempotency check
  const existing = await db.findByRoninTxHash(txHash);
  if (existing) {
    if (existing.status === 'committed') {
      logger.debug('Already processed (committed)', { txHash });
      return;
    }
    if (existing.status === 'processing') {
      logger.warn('Already processing — skipping to avoid double-lock', { txHash });
      return;
    }
    // 'pending' or 'failed' — retry
    logger.info('Retrying previously failed/pending action', {
      txHash,
      previousStatus: existing.status,
      retryCount: (existing as BridgeLogEntry & { retry_count?: number }).retry_count,
    });
  }

  // 3. Insert (or get existing) bridge log entry
  const logEntry = existing || await db.insertBridgeLog(payment, action);
  if (!logEntry) {
    logger.debug('Bridge log insert returned null (race condition)', { txHash });
    return;
  }

  // 4. Resolve creature mapping
  const tokenId = extractTokenId(action);
  let ergoTokenId: string;

  const mapping = await db.getCreatureMapping(payment.sender, tokenId);
  if (mapping) {
    ergoTokenId = mapping.ergo_token_id;
  } else {
    // Mirror-on-first-action: create deterministic mapping
    ergoTokenId = deriveErgoTokenId(payment.sender, tokenId);
    await db.createCreatureMapping(payment.sender, tokenId, ergoTokenId);
    logger.info('Created new creature mapping', {
      roninWallet: payment.sender,
      roninTokenId: tokenId,
      ergoTokenId,
    });
  }

  // Update log with resolved ergo token ID
  await db.updateBridgeLog(logEntry.id, {
    ergo_token_id: ergoTokenId,
    status: 'processing',
  });

  // 5. Execute the action
  try {
    await executeAction(logEntry.id, action, ergoTokenId);
  } catch (err) {
    const error = err as Error;
    logger.error('Action execution failed', {
      txHash,
      error: error.message,
    });

    await db.updateBridgeLog(logEntry.id, {
      status: 'failed',
      error_message: error.message,
      retry_count: ((logEntry as BridgeLogEntry & { retry_count?: number }).retry_count ?? 0) + 1,
    });
  }
}

/**
 * Execute a specific action type against Plasma + Ergo.
 */
async function executeAction(
  logId: string,
  action: ActionRequest,
  ergoTokenId: string
): Promise<void> {
  switch (action.type) {
    case 'train':
      await executeTraining(logId, ergoTokenId, action.activityId);
      break;
    case 'treat':
      await executeTreatment(logId, ergoTokenId, action.tierId);
      break;
    case 'race':
      await executeRaceEntry(logId, ergoTokenId, action.raceBoxId);
      break;
  }
}

// ── Training ──────────────────────────────────────────────────────────────────

async function executeTraining(
  logId: string,
  ergoTokenId: string,
  activityId: number
): Promise<void> {
  logger.info('Executing training', { ergoTokenId, activityId });

  // Get proof from Plasma (acquires queue lock)
  const proof = await plasma.getTrainingProof(ergoTokenId, activityId);

  await db.updateBridgeLog(logId, { plasma_lock_id: proof.lockId });

  try {
    // Build unsigned TX
    const unsignedTx = await ergoTx.buildTrainingTx(proof, SEASON_NFT_ID);

    // Sign and submit
    const txId = await ergoTx.signAndSubmit(unsignedTx);

    await db.updateBridgeLog(logId, { ergo_tx_hash: txId });

    // Wait for confirmation
    const confirmed = await ergoTx.waitForConfirmation(txId);

    if (confirmed) {
      // Commit Plasma mutation
      await plasma.commit(proof.lockId);
      await db.updateBridgeLog(logId, { status: 'committed' });
      logger.info('Training committed', { ergoTokenId, txId });
    } else {
      // TX didn't confirm in time — rollback
      await plasma.rollback(proof.lockId);
      await db.updateBridgeLog(logId, {
        status: 'failed',
        error_message: 'Ergo TX confirmation timeout',
      });
    }
  } catch (err) {
    // Rollback Plasma on any error
    try {
      await plasma.rollback(proof.lockId);
    } catch (rollbackErr) {
      logger.error('Plasma rollback also failed', {
        lockId: proof.lockId,
        error: (rollbackErr as Error).message,
      });
    }
    throw err;
  }
}

// ── Treatment ─────────────────────────────────────────────────────────────────

async function executeTreatment(
  logId: string,
  ergoTokenId: string,
  tierId: number
): Promise<void> {
  logger.info('Executing treatment', { ergoTokenId, tierId });

  const proof = await plasma.getTreatmentProof(ergoTokenId, tierId);

  await db.updateBridgeLog(logId, { plasma_lock_id: proof.lockId });

  try {
    const unsignedTx = await ergoTx.buildTreatmentTx(proof, tierId, SEASON_NFT_ID);
    const txId = await ergoTx.signAndSubmit(unsignedTx);

    await db.updateBridgeLog(logId, { ergo_tx_hash: txId });

    const confirmed = await ergoTx.waitForConfirmation(txId);

    if (confirmed) {
      await plasma.commit(proof.lockId);
      await db.updateBridgeLog(logId, { status: 'committed' });
      logger.info('Treatment committed', { ergoTokenId, txId });
    } else {
      await plasma.rollback(proof.lockId);
      await db.updateBridgeLog(logId, {
        status: 'failed',
        error_message: 'Ergo TX confirmation timeout',
      });
    }
  } catch (err) {
    try { await plasma.rollback(proof.lockId); } catch { /* already logged */ }
    throw err;
  }
}

// ── Race Entry ────────────────────────────────────────────────────────────────

const MAX_RACE_RETRIES = 3;
const RACE_RETRY_DELAY_MS = 3_000;

async function executeRaceEntry(
  logId: string,
  ergoTokenId: string,
  raceBoxId: string
): Promise<void> {
  logger.info('Executing race entry', { ergoTokenId, raceBoxId });

  // Race entry is read-only on Plasma (snapshot lookup, no lock)
  const snapshot = await plasma.getRaceSnapshot(ergoTokenId);

  // Retry loop for UTXO contention (another player entered between our fetch and submit)
  for (let attempt = 1; attempt <= MAX_RACE_RETRIES; attempt++) {
    try {
      const unsignedTx = await ergoTx.buildRaceEntryTx(snapshot, raceBoxId, SEASON_NFT_ID);
      const txId = await ergoTx.signAndSubmit(unsignedTx);

      await db.updateBridgeLog(logId, { ergo_tx_hash: txId });

      const confirmed = await ergoTx.waitForConfirmation(txId);

      if (confirmed) {
        await db.updateBridgeLog(logId, { status: 'committed' });
        logger.info('Race entry committed', { ergoTokenId, raceBoxId, txId });
        return;
      } else {
        await db.updateBridgeLog(logId, {
          status: 'failed',
          error_message: 'Ergo TX confirmation timeout',
        });
        return;
      }
    } catch (err) {
      const error = err as Error;
      const isContention =
        error.message.includes('already spent') ||
        error.message.includes('Double spending') ||
        error.message.includes('not found');

      if (isContention && attempt < MAX_RACE_RETRIES) {
        logger.warn(`Race entry UTXO contention, retry ${attempt}/${MAX_RACE_RETRIES}`, {
          raceBoxId,
          error: error.message,
        });
        await sleep(RACE_RETRY_DELAY_MS * attempt);
        continue; // Re-fetch race box on next iteration (buildRaceEntryTx fetches it)
      }

      // If race is full or non-contention error, mark for refund
      if (error.message.includes('full') || error.message.includes('deadline')) {
        await db.updateBridgeLog(logId, {
          status: 'refund_needed',
          error_message: `Race unavailable: ${error.message}`,
        });
        logger.warn('Race entry failed — refund needed', { raceBoxId, error: error.message });
        return;
      }

      throw err;
    }
  }

  // Exhausted retries
  await db.updateBridgeLog(logId, {
    status: 'failed',
    error_message: `UTXO contention after ${MAX_RACE_RETRIES} attempts`,
  });
}

// ── Process Pending Queue ─────────────────────────────────────────────────────

/**
 * Process all pending/failed bridge log entries.
 * Called on startup and periodically to retry failed actions.
 */
export async function processPendingActions(): Promise<number> {
  const pending = await db.getPendingActions(10);

  if (pending.length === 0) return 0;

  logger.info(`Processing ${pending.length} pending actions`);

  let processed = 0;
  for (const entry of pending) {
    try {
      // Re-parse the memo to get the action
      const parsed = parseAndValidatePayment(
        // Reconstruct dataHex from memo_raw
        '0x' + Array.from(new TextEncoder().encode(entry.memo_raw))
          .map(b => b.toString(16).padStart(2, '0')).join(''),
        BigInt(entry.ron_amount_wei)
      );

      if ('error' in parsed) {
        await db.updateBridgeLog(entry.id, {
          status: 'refund_needed',
          error_message: `Invalid memo on retry: ${parsed.error}`,
        });
        continue;
      }

      const ergoTokenId = entry.ergo_token_id;
      if (!ergoTokenId) {
        // Need to resolve mapping
        const tokenId = extractTokenId(parsed.action);
        const mapping = await db.getCreatureMapping(entry.ronin_sender, tokenId);
        const resolvedId = mapping?.ergo_token_id ?? deriveErgoTokenId(entry.ronin_sender, tokenId);

        if (!mapping) {
          await db.createCreatureMapping(entry.ronin_sender, tokenId, resolvedId);
        }

        await db.updateBridgeLog(entry.id, { ergo_token_id: resolvedId, status: 'processing' });
        await executeAction(entry.id, parsed.action, resolvedId);
      } else {
        await db.updateBridgeLog(entry.id, { status: 'processing' });
        await executeAction(entry.id, parsed.action, ergoTokenId);
      }

      processed++;
    } catch (err) {
      logger.error('Failed to process pending action', {
        id: entry.id,
        txHash: entry.ronin_tx_hash,
        error: (err as Error).message,
      });
      await db.updateBridgeLog(entry.id, {
        status: 'failed',
        error_message: (err as Error).message,
      });
    }
  }

  return processed;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function extractTokenId(action: ActionRequest): string {
  return action.tokenId;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
