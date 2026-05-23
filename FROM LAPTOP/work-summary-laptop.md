# CyberPets Racing — Work Summary (Laptop / This Machine)

## Project Overview
A full-stack NFT racing game at `C:\Users\Cannon\Documents\ERGO\nft-races`. Stack: Vite+React frontend, Vercel serverless backend, Supabase (PostgreSQL), with dual-chain blockchain support (Ergo + Ronin).

---

## Features Built / Completed

### 1. Multi-Collection Architecture (16 Steps)
Added support for multiple NFT collections running simultaneously with independent seasons, leaderboards, and stat systems. Built the collection loader/registry pattern (`api/_lib/collections/`), per-collection game config, and a reusable `CollectionFilter` pill component used throughout the UI. Added Aneta Angels (4406 tokens) as the second collection alongside CyberPets.

### 2. TX Processing & Real Fee Payments
Retired free-play mode. Built the shared `execute-action.ts` executor handling both Nautilus (ERG) and ErgoPay flows. Implemented `credit_ledger` with `tx_id` + `shadow` flag to track real vs. test payments. Both training (0.01 ERG) and race entry (0.05 ERG) fees verified on mainnet.

### 3. ErgoPay TX Flow (with Registers)
Full reduced TX pipeline — server-side UTXO fetching, sigma-serialized R4-R6 registers, POSTed to the `ergopay.duckdns.org` relay. Verified on mainnet with registers decoding correctly. Includes QR code / deep-link connect flow and polling modal.

### 4. Fatigue/Sharpness Rework
Per-activity sharpness deltas, wider race modifier (x0.80-1.05), scaled fatigue decay tiers, 12h sharpness grace period. Added **Meditation** (recovery action) and full **Treatment Center** (Stim Pack / Cryo Pod / Full Reset) with lockout timers, lazy completion model, and full fee flows.

### 5. Rarity Class Races
Rookie/Contender/Champion classes restricting entry by rarity. Per-collection rarity-to-class mapping. Fractional league points, recovery reward packs from class race placements. Entry modal enforces treatment/already-entered guards.

### 6. Security Audit — Phase 1 (37 Findings)
Across 7 batches:
- Timing-safe admin auth, input validation helpers, stricter token/address validation
- `verify-tx.ts` — TX dedup via credit_ledger, on-chain amount verification via Explorer API
- Security headers in `vercel.json` (HSTS, X-Frame-Options, nosniff, etc.)
- Process-local rate limiting on all mutation endpoints
- 24h ownership staleness checks, composite DB indexes, capacity trigger, atomic leaderboard upsert RPC
- Parallel race resolution (~3 queries vs ~60 sequential)

### 7. Token Fees (CYPX via Babel Boxes)
EIP-0031 Babel box support for zero-ERG UX. Custom Babel swap bypassing Fleet SDK validation (due to ErgoTree `0x10` vs `0x18c101` header format mismatch). Decimal scaling in 10 locations. Credit ledger tracks `fee_token_id` + `fee_token_amount`. Both Nautilus and ErgoPay Babel flows verified on mainnet. Health endpoint monitors Babel box liquidity.

### 8. Race Scheduling System
Schedule generator, CSV parser, batch-create endpoint (max 100 races). Admin tabbed layout.

### 9. Season Payout Views
Admin expandable past seasons with full payout breakdown (40/35/25% pools). Dashboard Season Earnings card. Accurate separation of real vs. shadow earnings throughout leaderboard and wallet ledger.

### 10. Batch Training
Train up to 20 creatures in one TX. Grid matrix UI with per-creature activity overrides, auto-apply boosts/recovery packs, inline MiniStatBars, cooldown indicators. Same N-output TX structure as batch race entry. Nautilus ERG + CYPX verified on mainnet; ErgoPay verified on live preview. RON-compatible.

### 11. Ronin Wallet Integration (Fully Done, Alpha Testing)
CyberCitizens (ERC-721) on Ronin chain. Full implementation:
- **Frontend**: `src/lib/ronin/` — `client.ts` (wallet connect), `discovery.ts` (ERC-721 enumeration via `balanceOf`+`tokenOfOwnerByIndex`), `transactions.ts` (RON native fee TX with UTF-8 memo in `data` field)
- **Backend**: `cybercitizens-ronin.ts` collection loader, `verifyRoninTxOnChain()` in verify-tx, `isValidAddress(addr, chain)` chain-aware validation
- **Fees**: 0.01 RON training, 0.05 RON race entry, 0.02/0.05/0.10 RON treatment tiers
- **TX memos**: Stored in `credit_ledger.memo`, shown in Wallet Ledger with Ronin Explorer links
- **DB**: `collections.chain` + `collections.contract_address` columns
- Batch training and treatment center both RON-compatible

### 12. Treatment Center RON Support
Chain-aware ownership checks in `execute-treatment.ts`, RON fee payment branch in frontend, RON tier costs in confirm dialogs, `ronin_fees.treatment_fees` in game config overrides.

---

## Key Pitfalls Documented
1. `__dirname` undefined in Vercel ESM — use `process.cwd()`
2. `creature_stats` columns are `numeric(5,2)`, not int
3. Training log must be inserted BEFORE updating creature_stats
4. `training_log` requires `owner_address` (NOT NULL)
5. `vercel dev` env vars require `vercel env add`, not `.env.local`
6. `season_races` has no `updated_at` column — selecting it silently kills the query
7. CHECK constraints on `training_log`, `credit_ledger`, `ergopay_tx_requests` — must ALTER for new values
8. `api/v2/config.ts` is an explicit allowlist — new `game_config_overrides` keys must be added manually
9. ERG entry fee lives in `game_config_overrides`, not `collections` table
10. `recordLedgerEntry()` must be `await`ed — Vercel kills the process after response
11. Image proxy requires collection-aware loaders everywhere
12. Babel boxes have dual ErgoTree formats (`0x10` / `0x18c101`) — must search both
13. `verifyRoninNFTOwnership(ownerAddr, contractAddr, tokenId)` — arg order critical; wrong order causes ENS crash
14. `creature_stats` has no `cooldown_ends_at` — computed from `training_log` + config

---

## What's Still Pending (PLAN-RONIN-expansion.md)
The current Ronin implementation is a direct integration (not abstracted). The full plan calls for:
- `ChainAdapter` / `ChainProvider` abstraction layer (Phases 1-2)
- WalletConnect v2 for Ronin mobile users (Phase 2)
- rCYPX ERC-20 token fees on Ronin (Phase 3)
- Solidity treasury contract deployment (Phase 4)
- Saigon testnet -> mainnet final deployment (Phase 5)

None of these have been started yet.
