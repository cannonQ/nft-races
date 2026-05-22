/**
 * Sprint 4 — Race entry hook with UTXO contention retry + confirmation polling.
 *
 * Flow:
 *   1. Get race snapshot + proof from Plasma Service
 *   2. Build race entry TX
 *   3. Sign + submit (with contention retry, max 3 attempts)
 *   4. Poll Explorer for TX confirmation
 *   5. Mark CONFIRMED
 *
 * Race entry does NOT mutate the AVL tree (read-only lookup),
 * so there's no Plasma commit/rollback needed.
 */

import { useState, useCallback } from 'react';
import { useTxState } from './useTxState';
import type { UseTxStateReturn } from './useTxState';
import { getRaceSnapshot } from '@/lib/ergo/plasma-client';
import { buildRaceEntryTx } from '@/lib/ergo/tx-builders/race-entry';
import { signAndSubmit } from '@/lib/ergo/tx-builders/shared';
import { getCurrentHeight } from '@/lib/ergo/ergo-explorer';
import { waitForTxConfirmation } from '@/lib/ergo/confirmation';
import { SEASON_NFT_ID } from '@/lib/ergo/constants';

const MAX_RETRIES = 3;

export interface UseRaceEntryV2Return extends UseTxStateReturn {
  enter: (
    raceBoxId: string,
    tokenId: string,
    seasonNftId?: string,
  ) => Promise<string | null>;
  retryCount: number;
}

export function useRaceEntryV2(): UseRaceEntryV2Return {
  const txState = useTxState();
  const [retryCount, setRetryCount] = useState(0);

  const enter = useCallback(
    async (
      raceBoxId: string,
      tokenId: string,
      seasonNftId: string = SEASON_NFT_ID,
    ): Promise<string | null> => {
      txState.reset();
      setRetryCount(0);

      try {
        // 1. Get snapshot + lookup proof from Plasma (read-only, no lock)
        txState.setStatus('building');
        const snapshotResponse = await getRaceSnapshot(tokenId);

        // 2. Build + sign + submit with contention retry
        let lastError: Error | null = null;
        for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
          try {
            if (attempt > 0) {
              setRetryCount(attempt);
              txState.setStatus('building');
            }

            const height = await getCurrentHeight();
            const unsignedTx = await buildRaceEntryTx({
              raceBoxId,
              snapshotResponse,
              seasonNftId,
              currentHeight: height,
            });

            txState.setStatus('signing');
            const txId = await signAndSubmit(unsignedTx);
            txState.setTxId(txId);

            // 3. Wait for on-chain confirmation
            txState.setStatus('pending');
            const confirmed = await waitForTxConfirmation(txId);

            if (confirmed) {
              txState.setStatus('confirmed');
            }
            // If timeout, leave as pending — TX may still confirm

            return txId;
          } catch (err) {
            lastError = err instanceof Error ? err : new Error('Race entry failed');

            // Check if UTXO contention (input already spent)
            const msg = lastError.message.toLowerCase();
            const isContention =
              msg.includes('input not found') ||
              msg.includes('double spending') ||
              msg.includes('already spent');

            if (isContention && attempt < MAX_RETRIES) {
              // Wait briefly, then retry with fresh Race Box
              await new Promise((r) => setTimeout(r, 1000 + attempt * 500));
              continue;
            }

            throw lastError;
          }
        }

        throw lastError || new Error('Max retries exceeded');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Race entry failed';
        txState.setError(msg);
        return null;
      }
    },
    [txState],
  );

  return { ...txState, enter, retryCount };
}
