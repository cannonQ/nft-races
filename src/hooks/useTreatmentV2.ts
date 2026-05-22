/**
 * Sprint 4 — Treatment hook (replaces Phase 1 useTreatment for contract interactions).
 *
 * Same two-phase commit + confirmation polling as useTrainingV2.
 */

import { useCallback } from 'react';
import { useTxState } from './useTxState';
import type { UseTxStateReturn } from './useTxState';
import { getTreatmentProof, commitProof, rollbackProof } from '@/lib/ergo/plasma-client';
import { buildTreatmentTx } from '@/lib/ergo/tx-builders/treatment';
import { signAndSubmit } from '@/lib/ergo/tx-builders/shared';
import { getCurrentHeight } from '@/lib/ergo/ergo-explorer';
import { waitForFullConfirmation } from '@/lib/ergo/confirmation';
import { SEASON_NFT_ID } from '@/lib/ergo/constants';

export interface UseTreatmentV2Return extends UseTxStateReturn {
  treat: (
    tokenId: string,
    tierId: number,
    seasonNftId?: string,
    creatureId?: string,
  ) => Promise<string | null>;
}

export function useTreatmentV2(): UseTreatmentV2Return {
  const txState = useTxState();

  const treat = useCallback(
    async (
      tokenId: string,
      tierId: number,
      seasonNftId: string = SEASON_NFT_ID,
      creatureId?: string,
    ): Promise<string | null> => {
      txState.reset();
      let lockId: string | null = null;

      try {
        // 1. Get proof from Plasma Service
        txState.setStatus('building');
        const proof = await getTreatmentProof(tokenId, tierId, seasonNftId);
        lockId = proof.lockId;
        txState.setLockId(lockId);

        // 2. Build unsigned TX
        const height = await getCurrentHeight();
        const unsignedTx = await buildTreatmentTx({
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

        // 5. Wait for confirmation + indexer sync
        const result = await waitForFullConfirmation(
          txId,
          creatureId,
          'treatmentEndHeight',
          0,
        );

        if (result === 'timeout') {
          return txId;
        }

        txState.setStatus('confirmed');
        return txId;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Treatment failed';
        txState.setError(msg);

        if (lockId) {
          try {
            await rollbackProof(lockId);
          } catch {
            // Best effort
          }
        }

        return null;
      }
    },
    [txState],
  );

  return { ...txState, treat };
}
