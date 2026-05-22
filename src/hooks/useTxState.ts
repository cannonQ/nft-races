/**
 * Sprint 4 — Shared TX state machine hook.
 *
 * State: idle → building → signing → pending → confirmed → (idle)
 *                                              → error → (idle)
 *
 * "confirmed" = TX indexed by the Supabase indexer, not just mempool acceptance.
 */

import { useState, useCallback, useRef } from 'react';

export type TxStatus = 'idle' | 'building' | 'signing' | 'pending' | 'confirmed' | 'error';

export interface TxState {
  status: TxStatus;
  txId: string | null;
  error: string | null;
  lockId: string | null;
}

export interface UseTxStateReturn extends TxState {
  isBuilding: boolean;
  isSigning: boolean;
  isPending: boolean;
  isConfirmed: boolean;
  isError: boolean;
  isIdle: boolean;
  setStatus: (status: TxStatus) => void;
  setTxId: (txId: string) => void;
  setError: (error: string) => void;
  setLockId: (lockId: string) => void;
  reset: () => void;
}

const INITIAL_STATE: TxState = {
  status: 'idle',
  txId: null,
  error: null,
  lockId: null,
};

export function useTxState(): UseTxStateReturn {
  const [state, setState] = useState<TxState>(INITIAL_STATE);

  const setStatus = useCallback((status: TxStatus) => {
    setState((prev) => ({ ...prev, status }));
  }, []);

  const setTxId = useCallback((txId: string) => {
    setState((prev) => ({ ...prev, txId }));
  }, []);

  const setError = useCallback((error: string) => {
    setState((prev) => ({ ...prev, status: 'error', error }));
  }, []);

  const setLockId = useCallback((lockId: string) => {
    setState((prev) => ({ ...prev, lockId }));
  }, []);

  const reset = useCallback(() => {
    setState(INITIAL_STATE);
  }, []);

  return {
    ...state,
    isBuilding: state.status === 'building',
    isSigning: state.status === 'signing',
    isPending: state.status === 'pending',
    isConfirmed: state.status === 'confirmed',
    isError: state.status === 'error',
    isIdle: state.status === 'idle',
    setStatus,
    setTxId,
    setError,
    setLockId,
    reset,
  };
}
