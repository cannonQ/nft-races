/**
 * Sprint 4 — Training hook (replaces Phase 1 useTrain for contract interactions).
 *
 * Flow:
 *   1. Call Plasma v2 endpoint → lockId + proof data
 *   2. Build unsigned TX
 *   3. Sign via Nautilus
 *   4. Submit to network
 *   5. Commit Plasma AVL mutation
 *   6. Poll Explorer for TX confirmation
 *   7. Poll creature API for indexer sync → CONFIRMED
 *   On failure at 3-4: rollback Plasma
 */

import { useCallback } from 'react';
import { useTxState } from './useTxState';
import type { UseTxStateReturn } from './useTxState';
import { getTrainingProof, commitProof, rollbackProof } from '@/lib/ergo/plasma-client';
import { buildTrainingTx } from '@/lib/ergo/tx-builders/training';
import { signAndSubmit } from '@/lib/ergo/tx-builders/shared';
import { getCurrentHeight } from '@/lib/ergo/ergo-explorer';
import { waitForFullConfirmation } from '@/lib/ergo/confirmation';
import { SEASON_NFT_ID } from '@/lib/ergo/constants';

export interface UseTrainingV2Return extends UseTxStateReturn {
  train: (
    tokenId: string,
    activityId: number,
    seasonNftId?: string,
    creatureId?: string,
  ) => Promise<string | null>;
}

export function useTrainingV2(): UseTrainingV2Return {
  const txState = useTxState();

  const train = useCallback(
    async (
      tokenId: string,
      activityId: number,
      seasonNftId: string = SEASON_NFT_ID,
      creatureId?: string,
    ): Promise<string | null> => {
      txState.reset();
      let lockId: string | null = null;

      try {
        // 1. Get proof from Plasma Service
        txState.setStatus('building');
        const proof = await getTrainingProof(tokenId, activityId, seasonNftId);
        lockId = proof.lockId;
        txState.setLockId(lockId);

        // 2. Build unsigned TX
        const height = await getCurrentHeight();
        const unsignedTx = await buildTrainingTx({
          proof,
          seasonNftId,
          currentHeight: height,
        });

        // 3. Sign via Nautilus
        txState.setStatus('signing');
        const txId = await signAndSubmit(unsignedTx);
        txState.setTxId(txId);

        // 4. Commit Plasma AVL mutation
        txState.setStatus('pending');
        await commitProof(lockId);

        // 5. Wait for on-chain confirmation + indexer sync
        const result = await waitForFullConfirmation(
          txId,
          creatureId,
          'lastActionHeight',
          0, // any change from current value counts
        );

        if (result === 'timeout') {
          // TX may still confirm — don't error, just mark pending
          // User can check manually
          return txId;
        }

        txState.setStatus('confirmed');
        return txId;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Training failed';
        txState.setError(msg);

        // Rollback Plasma if we got a lockId but TX failed
        if (lockId) {
          try {
            await rollbackProof(lockId);
          } catch {
            // Best effort — queue will auto-rollback on timeout
          }
        }

        return null;
      }
    },
    [txState],
  );

  return { ...txState, train };
}
