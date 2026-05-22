/**
 * Sprint 4 — Batch training hook.
 *
 * The training contract validates one creature per TX (context vars 2-4 are singular),
 * so batch training = sequential individual training TXs. Each creature gets its own
 * proof request, TX build, sign, submit, and commit cycle.
 *
 * Progress is tracked per-creature via the `progress` field.
 */

import { useState, useCallback } from 'react';
import { useTxState } from './useTxState';
import type { UseTxStateReturn } from './useTxState';
import { getTrainingProof, commitProof, rollbackProof } from '@/lib/ergo/plasma-client';
import { buildTrainingTx } from '@/lib/ergo/tx-builders/training';
import { signAndSubmit } from '@/lib/ergo/tx-builders/shared';
import { getCurrentHeight } from '@/lib/ergo/ergo-explorer';
import { waitForTxConfirmation } from '@/lib/ergo/confirmation';
import { SEASON_NFT_ID } from '@/lib/ergo/constants';

export interface BatchCreatureInput {
  tokenId: string;
  activityId: number;
  creatureId?: string; // for indexer polling
}

export interface BatchProgress {
  total: number;
  completed: number;
  current: string | null; // tokenId of current creature
  txIds: string[];        // successful TX IDs
  errors: string[];       // error messages for failed creatures
}

export interface UseBatchTrainingV2Return extends UseTxStateReturn {
  trainBatch: (
    creatures: BatchCreatureInput[],
    seasonNftId?: string,
  ) => Promise<string[]>;
  progress: BatchProgress;
}

const INITIAL_PROGRESS: BatchProgress = {
  total: 0,
  completed: 0,
  current: null,
  txIds: [],
  errors: [],
};

export function useBatchTrainingV2(): UseBatchTrainingV2Return {
  const txState = useTxState();
  const [progress, setProgress] = useState<BatchProgress>(INITIAL_PROGRESS);

  const trainBatch = useCallback(
    async (
      creatures: BatchCreatureInput[],
      seasonNftId: string = SEASON_NFT_ID,
    ): Promise<string[]> => {
      txState.reset();
      const txIds: string[] = [];
      const errors: string[] = [];

      setProgress({
        total: creatures.length,
        completed: 0,
        current: null,
        txIds: [],
        errors: [],
      });

      txState.setStatus('building');

      for (let i = 0; i < creatures.length; i++) {
        const creature = creatures[i];
        let lockId: string | null = null;

        setProgress((prev) => ({
          ...prev,
          current: creature.tokenId,
        }));

        try {
          // 1. Get proof
          const proof = await getTrainingProof(
            creature.tokenId,
            creature.activityId,
            seasonNftId,
          );
          lockId = proof.lockId;

          // 2. Build TX
          const height = await getCurrentHeight();
          const unsignedTx = await buildTrainingTx({
            proof,
            seasonNftId,
            currentHeight: height,
          });

          // 3. Sign (shows wallet popup for each creature)
          txState.setStatus('signing');
          const txId = await signAndSubmit(unsignedTx);

          // 4. Commit Plasma
          txState.setStatus('pending');
          await commitProof(lockId);
          lockId = null; // committed, no rollback needed

          // 5. Wait for TX confirmation (brief — don't block the batch)
          await waitForTxConfirmation(txId, 6); // ~30s max per creature

          txIds.push(txId);
          txState.setStatus('building'); // back to building for next creature

          setProgress((prev) => ({
            ...prev,
            completed: prev.completed + 1,
            txIds: [...prev.txIds, txId],
          }));
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Training failed';
          errors.push(`${creature.tokenId}: ${msg}`);

          // Rollback if proof was obtained but TX failed
          if (lockId) {
            try {
              await rollbackProof(lockId);
            } catch {
              // Best effort
            }
          }

          setProgress((prev) => ({
            ...prev,
            completed: prev.completed + 1,
            errors: [...prev.errors, `${creature.tokenId}: ${msg}`],
          }));

          // Continue with remaining creatures — don't abort the batch
        }
      }

      // Final state
      setProgress((prev) => ({ ...prev, current: null }));

      if (txIds.length === 0 && errors.length > 0) {
        txState.setError(errors.join('; '));
      } else if (txIds.length > 0) {
        txState.setTxId(txIds[txIds.length - 1]);
        txState.setStatus('confirmed');
      }

      return txIds;
    },
    [txState],
  );

  return { ...txState, trainBatch, progress };
}
