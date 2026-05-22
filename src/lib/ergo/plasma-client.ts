/**
 * Sprint 4 — Plasma Service v2 API client.
 *
 * Communicates with the Scala Plasma Service to get AVL proofs
 * with server-side state computation.
 */

import { PLASMA_API } from './constants';

// ── Response types ───────────────────────────────────────────────

export interface TrainingProofResponse {
  lockId: string;
  proof: Uint8Array;         // AVL mutation proof (context var 0)
  opType: number;            // 0=insert, 1=update
  key: Uint8Array;           // 32 bytes (context var 2)
  newValue: Uint8Array;      // 37 bytes (context var 3)
  oldValue: Uint8Array;      // 37 bytes (context var 4)
  lookupProof?: Uint8Array;  // AVL get proof (context var 11, updates only)
  newDigest: string;         // hex digest after mutation
  trainingFee: number;       // nanoERG fee from Season config
  activityId: number;        // echoed back for context var 5
}

export interface BatchTrainingProofResponse {
  lockId: string;
  proof: Uint8Array;
  opType: number;
  entries: Array<{
    key: Uint8Array;
    newValue: Uint8Array;
    oldValue: Uint8Array;
  }>;
  newDigest: string;
  trainingFee: number;
}

export interface TreatmentProofResponse {
  lockId: string;
  proof: Uint8Array;
  opType: number;
  key: Uint8Array;
  newValue: Uint8Array;
  oldValue: Uint8Array;
  lookupProof?: Uint8Array;
  newDigest: string;
  treatmentFee: number;
  tierId: number;
}

export interface RaceSnapshotResponse {
  tokenId: string;
  snapshot: Uint8Array;      // 54 bytes
  proof: Uint8Array;         // AVL lookup proof
  state: {
    stats: number[];
    fatigue: number;
    sharpness: number;
    baseBudget: number;
  };
}

export interface LookupResponse {
  found: boolean;
  state?: Uint8Array;
  proof: Uint8Array;
}

// ── Helpers ──────────────────────────────────────────────────────

function b64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const resp = await fetch(`${PLASMA_API}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });

  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    let detail = '';
    try {
      const json = JSON.parse(text);
      detail = json.error || json.message || json.status || '';
    } catch {
      detail = text;
    }
    throw new Error(`Plasma ${resp.status}: ${detail || resp.statusText}`);
  }

  return resp.json();
}

// ── API methods ──────────────────────────────────────────────────

/** Get training proof with server-side state computation */
export async function getTrainingProof(
  tokenId: string,
  activityId: number,
  seasonNftId: string,
): Promise<TrainingProofResponse> {
  const raw = await post<Record<string, unknown>>('/proof/training-v2', {
    tokenId,
    activityId,
    seasonNftId,
  });

  return {
    lockId: raw.lockId as string,
    proof: b64ToBytes(raw.proof as string),
    opType: raw.opType as number,
    key: b64ToBytes(raw.key as string),
    newValue: b64ToBytes(raw.newValue as string),
    oldValue: b64ToBytes(raw.oldValue as string),
    lookupProof: raw.lookupProof ? b64ToBytes(raw.lookupProof as string) : undefined,
    newDigest: raw.newDigest as string,
    trainingFee: raw.trainingFee as number,
    activityId: raw.activityId as number,
  };
}

/** Get batch training proof with server-side state computation */
export async function getBatchTrainingProof(
  creatures: Array<{ tokenId: string; activityId: number }>,
  seasonNftId: string,
): Promise<BatchTrainingProofResponse> {
  const raw = await post<Record<string, unknown>>('/proof/batch-training-v2', {
    creatures,
    seasonNftId,
  });

  const entries = (raw.entries as Record<string, unknown>[]).map((e) => ({
    key: b64ToBytes(e.key as string),
    newValue: b64ToBytes(e.newValue as string),
    oldValue: b64ToBytes(e.oldValue as string),
  }));

  return {
    lockId: raw.lockId as string,
    proof: b64ToBytes(raw.proof as string),
    opType: raw.opType as number,
    entries,
    newDigest: raw.newDigest as string,
    trainingFee: raw.trainingFee as number,
  };
}

/** Get treatment proof with server-side state computation */
export async function getTreatmentProof(
  tokenId: string,
  tierId: number,
  seasonNftId: string,
): Promise<TreatmentProofResponse> {
  const raw = await post<Record<string, unknown>>('/proof/treatment-v2', {
    tokenId,
    tierId,
    seasonNftId,
  });

  return {
    lockId: raw.lockId as string,
    proof: b64ToBytes(raw.proof as string),
    opType: raw.opType as number,
    key: b64ToBytes(raw.key as string),
    newValue: b64ToBytes(raw.newValue as string),
    oldValue: b64ToBytes(raw.oldValue as string),
    lookupProof: raw.lookupProof ? b64ToBytes(raw.lookupProof as string) : undefined,
    newDigest: raw.newDigest as string,
    treatmentFee: raw.trainingFee as number, // API field is trainingFee
    tierId: raw.activityId as number,        // API field is activityId (overloaded)
  };
}

/** Get race snapshot + lookup proof (existing v1 endpoint) */
export async function getRaceSnapshot(
  tokenId: string,
): Promise<RaceSnapshotResponse> {
  const raw = await post<Record<string, unknown>>('/proof/race-snapshot', {
    tokenId,
  });

  if (raw.error) throw new Error(raw.error as string);

  const stateRaw = raw.state as Record<string, unknown>;
  return {
    tokenId: raw.tokenId as string,
    snapshot: b64ToBytes(raw.snapshot as string),
    proof: b64ToBytes(raw.proof as string),
    state: {
      stats: stateRaw.stats as number[],
      fatigue: stateRaw.fatigue as number,
      sharpness: stateRaw.sharpness as number,
      baseBudget: stateRaw.baseBudget as number,
    },
  };
}

/** Commit pending AVL mutation */
export async function commitProof(lockId: string): Promise<string> {
  const raw = await post<Record<string, unknown>>('/commit', { lockId });
  if (raw.error) throw new Error(raw.error as string);
  return (raw.newDigest || raw.digest) as string;
}

/** Rollback pending AVL mutation */
export async function rollbackProof(lockId: string): Promise<string> {
  const raw = await post<Record<string, unknown>>('/rollback', { lockId });
  if (raw.error) throw new Error(raw.error as string);
  return (raw.digest || raw.newDigest) as string;
}
