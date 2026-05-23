# Branch: feature/bridge-bot

> ⚠ **This is bridge bot v1 — superseded by the PoD architecture.**
> The v1 design (treasury-watcher + UTF-8 memos + Supabase-as-truth) is incompatible with the no-DB, event-driven, no-house-wallet goals of the PoD (Proof of Demand) architecture. The v1 code on this branch is partly reusable (Plasma client, Ergo TX builder, dispatcher patterns) but the watcher / memo-parser / DB pieces will be replaced. See `POD-CLOSEOUT.md` and `ronin-pod-architecture.html` on `main` / working tree for the target design and ~30-42 day close-out plan.

**Purpose:** Ronin-to-Ergo bridge watcher service. Detects RON payments to the treasury wallet, decodes action memos, and bridges them to Ergo on-chain actions via the Plasma Service.

**Status:** v1 code complete, compiles clean, untested live. Refactor to v2 (PoD) pending.

**Parent:** `feature/sprint-4-tx-builders` (includes the Sprint 4 fee fix)

**Last updated:** 2026-05-21 · v1-superseded notice added 2026-05-22

---

## What's here

### Bridge Bot Service (`bridge-bot/`)

| File | Lines | Confidence | What it does |
|------|-------|------------|--------------|
| `src/config.ts` | 132 | High | Env config, fee schedule, all 5 contract ErgoTrees baked in, `TREASURY_ERGO_TREE`. |
| `src/types.ts` | 160 | High | Full TypeScript interfaces: `ActionRequest`, `RoninPayment`, `BridgeLogEntry`, `PlasmaProofResponse`, etc. |
| `src/logger.ts` | 36 | High | Structured logger with BigInt-safe JSON, configurable level. |
| `src/memo-parser.ts` | 150 | High | Decodes hex TX data → UTF-8 memo → `ActionRequest`. Validates fee amounts per action type. |
| `src/ronin-watcher.ts` | 169 | High | Polls Ronin RPC block-by-block via ethers.js. Detects native RON transfers to treasury with non-empty data field. 15-block confirmation safety. |
| `src/bridge-db.ts` | 306 | High | Supabase client: idempotency (unique on `ronin_tx_hash`), creature chain mapping, bridge log CRUD, block cursor persistence, stats. |
| `src/plasma-client.ts` | 205 | High | HTTP client for Plasma Service: `/proof/training-v2`, `/proof/treatment-v2`, `/proof/race-snapshot`, `/commit`, `/rollback`, `/health`. |
| `src/ergo-tx.ts` | 864 | Medium | Ergo TX builders ported from Sprint 4 for bot-signed operation. Training, treatment, race entry. Sigma encoding, Explorer API, node signing + submission. **Riskiest file** — may need debugging against live node. |
| `src/dispatcher.ts` | 393 | High | Full pipeline: detect → parse → idempotency check → creature mapping → Plasma proof → Ergo TX → commit/rollback. Race entry has 3-attempt contention retry. |
| `src/index.ts` | 187 | High | Entry point. Config validation, startup retry of pending actions, poll loop, graceful SIGINT/SIGTERM shutdown. |
| `src/migration.sql` | 104 | High | Creates `bridge_log`, `creature_chain_map` tables + block cursor in `indexer_state`. |
| `.env.example` | 37 | — | All env vars documented with defaults. |
| `package.json` | 26 | — | Deps: ethers, @supabase/supabase-js, @fleet-sdk/core, @fleet-sdk/wallet, @fleet-sdk/crypto, dotenv. |

**Total: 2,706 source lines, 10 TypeScript files + 1 SQL migration.**

### Also from Sprint 4 (inherited from parent branch)

All Sprint 4 TX builders, hooks, sigma encoding, plasma client, explorer client, and the fee output bug fix. See `feature/sprint-4-tx-builders` branch status for details.

### HTML Plan Document

`BRIDGE-BOT-PLAN.html` — detailed architecture diagram, data flow, honest confidence assessment, risk log, and execution plan. Open in browser for formatted view.

---

## Data Flow

```
Ronin User pays RON to treasury with memo "train:tokenId:activityId"
  → ronin-watcher.ts polls eth_getBlockByNumber, detects payment
  → memo-parser.ts decodes "train:abc123:3" → ActionRequest
  → bridge-db.ts checks idempotency (ronin_tx_hash unique)
  → bridge-db.ts resolves creature mapping (ronin_wallet → ergo_token_id)
  → plasma-client.ts POST /proof/training-v2 → gets lockId + AVL proof
  → ergo-tx.ts builds unsigned TX with context vars 0-11
  → ergo-tx.ts signs via Ergo node wallet API, submits to network
  → ergo-tx.ts polls Explorer for confirmation
  → plasma-client.ts POST /commit (or /rollback on failure)
  → bridge-db.ts updates status to 'committed'
  → Indexer picks up Ergo TX → mirrors to Supabase → UI refreshes
```

## Memo Format

| Action | Memo | RON Fee | Ergo Endpoint |
|--------|------|---------|---------------|
| Training | `train:{tokenId}:{activityId}` | 0.01 RON | POST /proof/training-v2 |
| Treatment | `treat:{tokenId}:{tierId}` | 0.02/0.05/0.10 RON | POST /proof/treatment-v2 |
| Race Entry | `race:{raceBoxId}:{tokenId}` | 0.05 RON | POST /proof/race-snapshot |

## New Supabase Tables

- **`bridge_log`** — one row per Ronin action detected. Tracks: ronin_tx_hash (unique), status (pending/processing/committed/failed/refund_needed), plasma_lock_id, ergo_tx_hash, error_message, retry_count.
- **`creature_chain_map`** — Ronin NFT ↔ Ergo AVL key. Uses mirror-on-first-action: `sha256(ronin_wallet || ronin_token_id)` → deterministic Ergo key. (Production: replace with blake2b256.)
- **`bridge_cursor`** — row in existing `indexer_state` table tracking last scanned Ronin block.

## How to pick up and test

```bash
cd bridge-bot

# 1. Install deps
npm install

# 2. Copy and fill env
cp .env.example .env
# Fill: SUPABASE_URL, SUPABASE_SERVICE_KEY, ERGO_BOT_MNEMONIC (for live mode)

# 3. Apply migration
psql $DATABASE_URL < src/migration.sql
# Or run via Supabase SQL editor

# 4. Dry run (detects Ronin payments, logs everything, no Ergo TXs)
DRY_RUN=true npm run dev

# 5. Live mode (requires: Plasma Service at :8080, Ergo node, funded hot wallet)
DRY_RUN=false npm start
```

## Known risks / things to debug on first live run

1. **`ergo-tx.ts` signing** — Uses Ergo node `/wallet/transaction/sign` endpoint. Node wallet must be unlocked. May need to switch to Fleet SDK local signing (`@fleet-sdk/wallet` `ErgoHDKey`) if node wallet isn't available.
2. **Creature key derivation** — Currently uses `sha256` not `blake2b256`. For production parity with Ergo conventions, swap to `@noble/hashes/blake2b`.
3. **Race entry R5/R6 append** — The bot passes existing R5/R6 registers as-is. The Sprint 4 `race-entry.ts` does proper `appendCollCollByte` with sigma re-encoding. The bot version is simplified and may need the full append logic if the contract validates output register contents.
4. **Plasma queue contention** — If web users are also hitting the Plasma Service, the bot may get `queue locked` errors. Built-in retry handles this, but worth monitoring.

## Relationship to other branches

```
main
 └── feature/sprint-4-tx-builders   ← Sprint 4 WIP + fee fix (18 files, 2,647 lines)
      └── feature/bridge-bot        ← Bridge bot service (16 files, 4,406 lines)

 └── feature/ronin-phase-1            ← Ronin direct integration (separate, not merged)
```

The bridge bot makes `feature/ronin-phase-1` convergent with Ergo — Ronin users pay RON, bot executes on Ergo, same Supabase read model. Eventually the laptop branch frontend + bridge bot backend = unified dual-chain game.
