-- Bridge Bot Migration
-- Run against Supabase after the existing migrations (post-028)
--
-- Creates:
--   1. bridge_log         — one row per Ronin action detected
--   2. creature_chain_map — Ronin NFT ↔ Ergo AVL key mapping
--   3. bridge_cursor      — block height cursor (uses existing indexer_state table)

-- ── 1. Bridge Log ─────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS bridge_log (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Ronin side
  ronin_tx_hash   TEXT UNIQUE NOT NULL,
  ronin_block     BIGINT NOT NULL,
  ronin_sender    TEXT NOT NULL,

  -- Decoded action
  action_type     TEXT NOT NULL CHECK (action_type IN ('train', 'treat', 'race')),
  memo_raw        TEXT NOT NULL,
  token_id        TEXT,                  -- Ronin NFT token ID from memo
  action_param    TEXT,                  -- activityId / tierId / raceBoxId

  -- Payment
  ron_amount_wei  TEXT NOT NULL,         -- stored as text (bigint-safe)

  -- Ergo side (populated during processing)
  ergo_token_id   TEXT,                  -- resolved AVL key from creature_chain_map
  plasma_lock_id  TEXT,                  -- Plasma queue lock
  ergo_tx_hash    TEXT,                  -- submitted Ergo TX

  -- Status tracking
  status          TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN (
                    'pending',           -- detected, not yet processed
                    'processing',        -- Plasma proof acquired, building TX
                    'committed',         -- Ergo TX confirmed, Plasma committed
                    'failed',            -- error (retryable)
                    'refund_needed'      -- unrecoverable, refund user
                  )),
  error_message   TEXT,
  retry_count     INT NOT NULL DEFAULT 0,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Indexes for common queries
CREATE INDEX IF NOT EXISTS idx_bridge_log_status
  ON bridge_log (status) WHERE status IN ('pending', 'processing', 'failed');

CREATE INDEX IF NOT EXISTS idx_bridge_log_sender
  ON bridge_log (ronin_sender, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_bridge_log_ergo_tx
  ON bridge_log (ergo_tx_hash) WHERE ergo_tx_hash IS NOT NULL;

-- ── 2. Creature Chain Map ─────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS creature_chain_map (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Ronin side
  ronin_wallet    TEXT NOT NULL,
  ronin_token_id  TEXT NOT NULL,
  ronin_contract  TEXT NOT NULL DEFAULT '0xfc5e0d385f97c8068acd7c4a3b2cd1f5bdea45f2',

  -- Ergo side
  ergo_token_id   TEXT NOT NULL,         -- deterministic: blake2b256(ronin_wallet || ronin_token_id)

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- One mapping per Ronin NFT
  UNIQUE(ronin_wallet, ronin_token_id)
);

CREATE INDEX IF NOT EXISTS idx_creature_chain_map_ergo
  ON creature_chain_map (ergo_token_id);

CREATE INDEX IF NOT EXISTS idx_creature_chain_map_ronin
  ON creature_chain_map (ronin_wallet);

-- ── 3. Bridge Block Cursor ────────────────────────────────────────────────────
-- Uses existing indexer_state table (key-value store)

INSERT INTO indexer_state (key, value, updated_at)
VALUES ('bridge_last_ronin_block', '0', now())
ON CONFLICT (key) DO NOTHING;

-- ── 4. Auto-update updated_at trigger ─────────────────────────────────────────

CREATE OR REPLACE FUNCTION bridge_log_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_bridge_log_updated_at
  BEFORE UPDATE ON bridge_log
  FOR EACH ROW
  EXECUTE FUNCTION bridge_log_updated_at();
