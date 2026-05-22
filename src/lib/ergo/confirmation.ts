/**
 * Sprint 4 — TX confirmation polling.
 *
 * Two-stage confirmation:
 *   1. Poll Explorer until TX appears in a block (on-chain confirmation)
 *   2. Poll creature API until indexer has synced the change (Supabase confirmation)
 *
 * The "CONFIRMED" state means the indexer has picked up the change,
 * not just that the TX is in the mempool.
 */

import { EXPLORER_API } from './constants';
import { API_BASE } from '@/api/config';

const TX_POLL_INTERVAL = 5000;   // 5s between TX confirmation checks
const TX_POLL_MAX = 60;          // 5 minutes max (60 * 5s)
const INDEXER_POLL_INTERVAL = 3000; // 3s between indexer sync checks
const INDEXER_POLL_MAX = 40;     // 2 minutes max (40 * 3s)

/**
 * Wait for a TX to be confirmed on-chain (included in a block).
 * Polls Explorer API until the TX has `numConfirmations >= 1`.
 */
export async function waitForTxConfirmation(
  txId: string,
  maxAttempts: number = TX_POLL_MAX,
): Promise<boolean> {
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const resp = await fetch(
        `${EXPLORER_API}/transactions/${txId}`,
        {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        },
      );

      if (resp.ok) {
        const data = await resp.json();
        // Explorer returns numConfirmations for confirmed TXs
        if (data.numConfirmations && data.numConfirmations >= 1) {
          return true;
        }
      }
      // 404 = TX not yet indexed by Explorer, keep polling
    } catch {
      // Network error, keep trying
    }

    await sleep(TX_POLL_INTERVAL);
  }

  return false; // Timed out
}

/**
 * Wait for the indexer to sync a creature's state change.
 *
 * Polls the creature API until `lastActionHeight` changes (for training)
 * or `treatmentEndHeight` changes (for treatment).
 *
 * @param creatureId - Database creature ID or token ID
 * @param field - Which field to watch for changes
 * @param previousValue - Value before the TX was submitted
 * @returns true if sync detected, false if timed out
 */
export async function waitForIndexerSync(
  creatureId: string,
  field: 'lastActionHeight' | 'treatmentEndHeight' | 'stats',
  previousValue: unknown,
  maxAttempts: number = INDEXER_POLL_MAX,
): Promise<boolean> {
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const resp = await fetch(`${API_BASE}/creatures/${creatureId}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(5000),
      });

      if (resp.ok) {
        const creature = await resp.json();
        const currentValue = creature[field];

        if (field === 'stats') {
          // Compare stat arrays
          const prev = previousValue as number[];
          const curr = currentValue as number[];
          if (prev && curr && !arraysEqual(prev, curr)) return true;
        } else {
          // Compare scalar
          if (currentValue !== previousValue) return true;
        }
      }
    } catch {
      // Network error, keep trying
    }

    await sleep(INDEXER_POLL_INTERVAL);
  }

  return false; // Timed out
}

/**
 * Combined confirmation: wait for TX on-chain, then wait for indexer sync.
 *
 * Returns 'confirmed' if both succeed, 'tx_confirmed' if only the TX
 * is on-chain but the indexer hasn't synced, or 'timeout' if the TX
 * never confirmed.
 */
export async function waitForFullConfirmation(
  txId: string,
  creatureId: string | undefined,
  field: 'lastActionHeight' | 'treatmentEndHeight' | 'stats',
  previousValue: unknown,
): Promise<'confirmed' | 'tx_confirmed' | 'timeout'> {
  // Stage 1: Wait for TX on-chain
  const txConfirmed = await waitForTxConfirmation(txId);
  if (!txConfirmed) return 'timeout';

  // Stage 2: Wait for indexer sync (if creature ID provided)
  if (creatureId) {
    const synced = await waitForIndexerSync(creatureId, field, previousValue);
    return synced ? 'confirmed' : 'tx_confirmed';
  }

  // No creature ID — TX confirmation is good enough
  return 'confirmed';
}

// ── Helpers ──────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function arraysEqual(a: unknown[], b: unknown[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((v, i) => v === b[i]);
}
