import { PLASMA_API_URL, SEASON_NFT_ID } from './config';
import { logger } from './logger';
import type {
  PlasmaHealthResponse,
  PlasmaTrainingProofResponse,
  PlasmaTreatmentProofResponse,
  PlasmaRaceSnapshotResponse,
  PlasmaCommitResponse,
  PlasmaRollbackResponse,
} from './types';

// ── HTTP Helpers ──────────────────────────────────────────────────────────────

const TIMEOUT_MS = 15_000;

async function plasmaFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const url = `${PLASMA_API_URL}${path}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...options.headers,
      },
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Plasma ${path} returned ${res.status}: ${body}`);
    }

    return (await res.json()) as T;
  } finally {
    clearTimeout(timeout);
  }
}

// ── Health Check ──────────────────────────────────────────────────────────────

/**
 * Check Plasma Service health and queue status.
 */
export async function getHealth(): Promise<PlasmaHealthResponse> {
  return plasmaFetch<PlasmaHealthResponse>('/health');
}

/**
 * Check if the Plasma Service is reachable and queue is idle.
 */
export async function isPlasmaReady(): Promise<boolean> {
  try {
    const health = await getHealth();
    return health.status === 'ok' && health.queue === 'idle';
  } catch {
    return false;
  }
}

// ── Training Proof ────────────────────────────────────────────────────────────

/**
 * Request a training proof from the Plasma Service.
 * This acquires the queue lock — you MUST call commit() or rollback() after.
 *
 * @param tokenId    - Creature's AVL key (hex token ID)
 * @param activityId - 1-indexed activity ID (1-7)
 * @param seasonNftId - Season NFT token ID (defaults to current)
 */
export async function getTrainingProof(
  tokenId: string,
  activityId: number,
  seasonNftId: string = SEASON_NFT_ID
): Promise<PlasmaTrainingProofResponse> {
  logger.debug('Requesting training proof', { tokenId, activityId });

  const response = await plasmaFetch<PlasmaTrainingProofResponse>(
    '/proof/training-v2',
    {
      method: 'POST',
      body: JSON.stringify({ tokenId, seasonNftId, activityId }),
    }
  );

  logger.debug('Received training proof', {
    lockId: response.lockId,
    opType: response.opType,
    newDigest: response.newDigest,
  });

  return response;
}

// ── Treatment Proof ───────────────────────────────────────────────────────────

/**
 * Request a treatment proof from the Plasma Service.
 * This acquires the queue lock — you MUST call commit() or rollback() after.
 *
 * @param tokenId    - Creature's AVL key (hex token ID)
 * @param tierId     - Treatment tier (1=Stim Pack, 2=Cryo Pod, 3=Full Reset)
 * @param seasonNftId - Season NFT token ID (defaults to current)
 */
export async function getTreatmentProof(
  tokenId: string,
  tierId: number,
  seasonNftId: string = SEASON_NFT_ID
): Promise<PlasmaTreatmentProofResponse> {
  logger.debug('Requesting treatment proof', { tokenId, tierId });

  const response = await plasmaFetch<PlasmaTreatmentProofResponse>(
    '/proof/treatment-v2',
    {
      method: 'POST',
      body: JSON.stringify({ tokenId, seasonNftId, tierId }),
    }
  );

  logger.debug('Received treatment proof', {
    lockId: response.lockId,
    opType: response.opType,
  });

  return response;
}

// ── Race Snapshot ─────────────────────────────────────────────────────────────

/**
 * Get a race snapshot for a creature (read-only, no queue lock).
 *
 * @param tokenId - Creature's AVL key (hex token ID)
 */
export async function getRaceSnapshot(
  tokenId: string
): Promise<PlasmaRaceSnapshotResponse> {
  logger.debug('Requesting race snapshot', { tokenId });

  return plasmaFetch<PlasmaRaceSnapshotResponse>(
    '/proof/race-snapshot',
    {
      method: 'POST',
      body: JSON.stringify({ tokenId }),
    }
  );
}

// ── Commit / Rollback ─────────────────────────────────────────────────────────

/**
 * Commit a pending Plasma mutation (after Ergo TX is confirmed).
 * This persists the AVL tree change to LevelDB.
 */
export async function commit(lockId: string): Promise<PlasmaCommitResponse> {
  logger.info('Committing Plasma mutation', { lockId });

  const response = await plasmaFetch<PlasmaCommitResponse>('/commit', {
    method: 'POST',
    body: JSON.stringify({ lockId }),
  });

  logger.info('Plasma mutation committed', {
    lockId,
    newDigest: response.newDigest,
  });

  return response;
}

/**
 * Rollback a pending Plasma mutation (on Ergo TX failure).
 * This restores the AVL tree to its pre-mutation state.
 */
export async function rollback(lockId: string): Promise<PlasmaRollbackResponse> {
  logger.warn('Rolling back Plasma mutation', { lockId });

  const response = await plasmaFetch<PlasmaRollbackResponse>('/rollback', {
    method: 'POST',
    body: JSON.stringify({ lockId }),
  });

  logger.info('Plasma mutation rolled back', {
    lockId,
    digest: response.digest,
  });

  return response;
}

// ── Lookup (read-only) ────────────────────────────────────────────────────────

/**
 * Look up a creature's current state in the AVL tree (no lock).
 */
export async function lookupCreature(
  tokenId: string
): Promise<{ found: boolean; state?: Record<string, unknown>; proof: string }> {
  return plasmaFetch(`/proof/lookup/${tokenId}`);
}
