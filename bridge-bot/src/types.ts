// ── Action Types ──────────────────────────────────────────────────────────────

export type ActionType = 'train' | 'treat' | 'race';

/**
 * Parsed from Ronin TX memo field.
 * train:tokenId:activityId  → { type: 'train', tokenId, activityId: 3 }
 * treat:tokenId:tierId      → { type: 'treat', tokenId, tierId: 2 }
 * race:raceBoxId:tokenId    → { type: 'race',  raceBoxId, tokenId }
 */
export type ActionRequest =
  | { type: 'train'; tokenId: string; activityId: number }
  | { type: 'treat'; tokenId: string; tierId: number }
  | { type: 'race'; raceBoxId: string; tokenId: string };

// ── Ronin TX ──────────────────────────────────────────────────────────────────

export interface RoninPayment {
  txHash: string;
  blockNumber: number;
  sender: string;          // Ronin wallet address (lowercase)
  recipient: string;       // Should be treasury address
  valueWei: bigint;        // RON amount in wei
  dataHex: string;         // Raw hex data field (0x-prefixed)
  memo: string;            // Decoded UTF-8 memo
  timestamp: number;       // Block timestamp (unix seconds)
}

// ── Bridge Log (Supabase) ─────────────────────────────────────────────────────

export type BridgeStatus =
  | 'pending'       // Detected, not yet processed
  | 'processing'    // Plasma proof acquired, building TX
  | 'committed'     // Ergo TX confirmed, Plasma committed
  | 'failed'        // Error during processing (retryable)
  | 'refund_needed' // Unrecoverable — user should be refunded on Ronin
  ;

export interface BridgeLogEntry {
  id: string;
  ronin_tx_hash: string;
  ronin_block: number;
  ronin_sender: string;
  action_type: ActionType;
  memo_raw: string;
  token_id: string | null;
  action_param: string | null;
  ron_amount_wei: string;
  ergo_token_id: string | null;
  plasma_lock_id: string | null;
  ergo_tx_hash: string | null;
  status: BridgeStatus;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

// ── Creature Chain Map (Supabase) ─────────────────────────────────────────────

export interface CreatureChainMap {
  id: string;
  ronin_wallet: string;
  ronin_token_id: string;
  ronin_contract: string;
  ergo_token_id: string;
  created_at: string;
}

// ── Plasma Service Responses ──────────────────────────────────────────────────

export interface PlasmaHealthResponse {
  status: string;
  queue: string;
  digest: string;
  creatureCount: number;
}

export interface PlasmaProofEntry {
  key: string;       // hex
  newValue: string;  // hex
  oldValue: string;  // hex
}

export interface PlasmaTrainingProofResponse {
  lockId: string;
  proof: string;         // base64 AVL mutation proof
  opType: number;        // 0 = insert, 1 = update
  entries: PlasmaProofEntry[];
  newDigest: string;     // hex
  lookupProof?: string;  // base64, present for updates (context var 11)
  trainingFee?: number;  // nanoERG
}

export interface PlasmaTreatmentProofResponse {
  lockId: string;
  proof: string;
  opType: number;
  entries: PlasmaProofEntry[];
  newDigest: string;
  lookupProof?: string;
}

export interface PlasmaRaceSnapshotResponse {
  tokenId: string;
  snapshot: string;     // hex, 54 bytes
  proof: string;        // base64 lookup proof
  state: {
    stats: number[];
    fatigue: number;
    sharpness: number;
    baseBudget: number;
  };
}

export interface PlasmaCommitResponse {
  status: 'committed';
  newDigest: string;
}

export interface PlasmaRollbackResponse {
  status: 'rolled_back';
  digest: string;
}

// ── Ergo Box Types ────────────────────────────────────────────────────────────

export interface ErgoBoxAsset {
  tokenId: string;
  amount: string;
}

export interface ErgoBox {
  boxId: string;
  value: string;           // nanoERG as string
  ergoTree: string;        // hex
  assets: ErgoBoxAsset[];
  additionalRegisters: Record<string, string>; // R4, R5, ... as hex
  creationHeight: number;
  transactionId: string;
  index: number;
}

// ── Bot State ─────────────────────────────────────────────────────────────────

export interface BotState {
  lastRoninBlock: number;
  isRunning: boolean;
  actionsProcessed: number;
  actionsFailed: number;
  startedAt: Date;
}

// ── Logger ────────────────────────────────────────────────────────────────────

export interface Logger {
  debug(msg: string, data?: Record<string, unknown>): void;
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
}
