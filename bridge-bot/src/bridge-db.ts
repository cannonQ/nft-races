import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_SERVICE_KEY } from './config';
import { logger } from './logger';
import type {
  ActionRequest,
  ActionType,
  BridgeLogEntry,
  BridgeStatus,
  CreatureChainMap,
  RoninPayment,
} from './types';

// ── Supabase Client ───────────────────────────────────────────────────────────

let _client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (!_client) {
    _client = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
      auth: { persistSession: false },
    });
  }
  return _client;
}

// ── Idempotency ───────────────────────────────────────────────────────────────

/**
 * Check if a Ronin TX has already been processed (or is being processed).
 * Returns the existing entry if found, null otherwise.
 */
export async function findByRoninTxHash(
  txHash: string
): Promise<BridgeLogEntry | null> {
  const { data, error } = await getSupabase()
    .from('bridge_log')
    .select('*')
    .eq('ronin_tx_hash', txHash.toLowerCase())
    .maybeSingle();

  if (error) {
    logger.error('Failed to check bridge_log idempotency', { txHash, error: error.message });
    throw error;
  }

  return data as BridgeLogEntry | null;
}

/**
 * Returns true if this TX has already been successfully committed.
 */
export async function isAlreadyProcessed(txHash: string): Promise<boolean> {
  const entry = await findByRoninTxHash(txHash);
  return entry?.status === 'committed';
}

// ── Bridge Log CRUD ───────────────────────────────────────────────────────────

/**
 * Insert a new bridge log entry for a detected Ronin payment.
 * Returns the inserted entry, or null if the TX was already logged (idempotent).
 */
export async function insertBridgeLog(
  payment: RoninPayment,
  action: ActionRequest
): Promise<BridgeLogEntry | null> {
  // Extract token ID and action param based on action type
  let tokenId: string | null = null;
  let actionParam: string | null = null;

  switch (action.type) {
    case 'train':
      tokenId = action.tokenId;
      actionParam = String(action.activityId);
      break;
    case 'treat':
      tokenId = action.tokenId;
      actionParam = String(action.tierId);
      break;
    case 'race':
      tokenId = action.tokenId;
      actionParam = action.raceBoxId;
      break;
  }

  const { data, error } = await getSupabase()
    .from('bridge_log')
    .insert({
      ronin_tx_hash: payment.txHash.toLowerCase(),
      ronin_block: payment.blockNumber,
      ronin_sender: payment.sender.toLowerCase(),
      action_type: action.type as ActionType,
      memo_raw: payment.memo,
      token_id: tokenId,
      action_param: actionParam,
      ron_amount_wei: payment.valueWei.toString(),
      status: 'pending' as BridgeStatus,
    })
    .select()
    .maybeSingle();

  if (error) {
    // Unique constraint violation = already exists, that's fine
    if (error.code === '23505') {
      logger.debug('Bridge log entry already exists (idempotent)', {
        txHash: payment.txHash,
      });
      return null;
    }
    logger.error('Failed to insert bridge_log', { error: error.message });
    throw error;
  }

  return data as BridgeLogEntry;
}

/**
 * Update bridge log status and associated fields.
 */
export async function updateBridgeLog(
  id: string,
  updates: Partial<
    Pick<
      BridgeLogEntry,
      | 'status'
      | 'ergo_token_id'
      | 'plasma_lock_id'
      | 'ergo_tx_hash'
      | 'error_message'
    >
  > & { retry_count?: number }
): Promise<void> {
  const { error } = await getSupabase()
    .from('bridge_log')
    .update(updates)
    .eq('id', id);

  if (error) {
    logger.error('Failed to update bridge_log', { id, error: error.message });
    throw error;
  }
}

/**
 * Get all pending or failed entries that should be (re)processed.
 */
export async function getPendingActions(
  limit = 20
): Promise<BridgeLogEntry[]> {
  const { data, error } = await getSupabase()
    .from('bridge_log')
    .select('*')
    .in('status', ['pending', 'failed'])
    .lt('retry_count', 5)
    .order('ronin_block', { ascending: true })
    .limit(limit);

  if (error) {
    logger.error('Failed to fetch pending actions', { error: error.message });
    throw error;
  }

  return (data ?? []) as BridgeLogEntry[];
}

// ── Creature Chain Map ────────────────────────────────────────────────────────

/**
 * Look up the Ergo AVL key for a Ronin wallet + token ID.
 * Returns null if no mapping exists (first action for this creature).
 */
export async function getCreatureMapping(
  roninWallet: string,
  roninTokenId: string
): Promise<CreatureChainMap | null> {
  const { data, error } = await getSupabase()
    .from('creature_chain_map')
    .select('*')
    .eq('ronin_wallet', roninWallet.toLowerCase())
    .eq('ronin_token_id', roninTokenId)
    .maybeSingle();

  if (error) {
    logger.error('Failed to lookup creature mapping', { error: error.message });
    throw error;
  }

  return data as CreatureChainMap | null;
}

/**
 * Create a new creature mapping (mirror-on-first-action).
 * ergoTokenId should be blake2b256(roninWallet || roninTokenId) hex.
 */
export async function createCreatureMapping(
  roninWallet: string,
  roninTokenId: string,
  ergoTokenId: string,
  roninContract?: string
): Promise<CreatureChainMap> {
  const { data, error } = await getSupabase()
    .from('creature_chain_map')
    .insert({
      ronin_wallet: roninWallet.toLowerCase(),
      ronin_token_id: roninTokenId,
      ronin_contract: roninContract || '0xfc5e0d385f97c8068acd7c4a3b2cd1f5bdea45f2',
      ergo_token_id: ergoTokenId,
    })
    .select()
    .single();

  if (error) {
    // If unique constraint hit, fetch existing
    if (error.code === '23505') {
      const existing = await getCreatureMapping(roninWallet, roninTokenId);
      if (existing) return existing;
    }
    logger.error('Failed to create creature mapping', { error: error.message });
    throw error;
  }

  logger.info('Created creature mapping', {
    roninWallet,
    roninTokenId,
    ergoTokenId,
  });

  return data as CreatureChainMap;
}

// ── Block Cursor ──────────────────────────────────────────────────────────────

const CURSOR_KEY = 'bridge_last_ronin_block';

/**
 * Get the last scanned Ronin block number.
 */
export async function getLastRoninBlock(): Promise<number> {
  const { data, error } = await getSupabase()
    .from('indexer_state')
    .select('value')
    .eq('key', CURSOR_KEY)
    .maybeSingle();

  if (error) {
    logger.error('Failed to read block cursor', { error: error.message });
    return 0;
  }

  return parseInt(data?.value || '0', 10);
}

/**
 * Update the last scanned Ronin block number.
 */
export async function setLastRoninBlock(blockNumber: number): Promise<void> {
  const { error } = await getSupabase()
    .from('indexer_state')
    .upsert(
      { key: CURSOR_KEY, value: String(blockNumber), updated_at: new Date().toISOString() },
      { onConflict: 'key' }
    );

  if (error) {
    logger.error('Failed to update block cursor', { error: error.message });
    throw error;
  }
}

// ── Stats ─────────────────────────────────────────────────────────────────────

/**
 * Get bridge bot stats for monitoring.
 */
export async function getBridgeStats(): Promise<{
  total: number;
  pending: number;
  processing: number;
  committed: number;
  failed: number;
  refund_needed: number;
}> {
  const sb = getSupabase();

  const counts = await Promise.all(
    (['pending', 'processing', 'committed', 'failed', 'refund_needed'] as const).map(
      async (status) => {
        const { count } = await sb
          .from('bridge_log')
          .select('*', { count: 'exact', head: true })
          .eq('status', status);
        return [status, count ?? 0] as const;
      }
    )
  );

  const result = Object.fromEntries(counts) as Record<string, number>;
  return {
    total: Object.values(result).reduce((a, b) => a + b, 0),
    pending: result.pending ?? 0,
    processing: result.processing ?? 0,
    committed: result.committed ?? 0,
    failed: result.failed ?? 0,
    refund_needed: result.refund_needed ?? 0,
  };
}
