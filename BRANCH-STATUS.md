# Branch: feature/sprint-4-tx-builders

> 🔗 **Reused by the PoD keeper.** The TX builders on this branch are the Ergo-side primitives that the PoD bridge bot (v2) will call to sign training/treatment/race-entry/admin TXs on behalf of Ronin players. They also remain available as the Ergo-native (Nautilus-direct) play path. See `POD-CLOSEOUT.md` and `ronin-pod-architecture.html` on `main` / working tree for the broader project landscape.

**Purpose:** Client-side TX builders that replace Phase 1 API mutations with direct Ergo contract signing via Nautilus/ErgoPay.

**Status:** ~90% complete — fee output bug FIXED, all builders scaffolded, hooks wired. Ready for first signed mainnet TX test.

**Parent:** `main` (branched from `0688c86`)

**Last updated:** 2026-05-21 · PoD reuse notice added 2026-05-22

---

## What's here

### TX Builders (`src/lib/ergo/tx-builders/`)
| File | Status | Notes |
|------|--------|-------|
| `training.ts` | 90% | Fee output bug **fixed** (was using Season R4 as ErgoTree). Uses `TREASURY_ERGO_TREE` now. |
| `treatment.ts` | 90% | Same fee fix applied. |
| `race-entry.ts` | Complete | Includes UTXO contention retry (3 attempts), R5/R6 append logic. |
| `season-create.ts` | Complete | Admin-only. Mints season NFT, sets R4-R9. |
| `race-create.ts` | Complete | Admin-only. R4 with 7 race params. |
| `shared.ts` | Complete | UTXO selection, signing via Nautilus, miner fee output, base58 decode. |
| `index.ts` | Complete | Barrel export. |

### Supporting Libraries (`src/lib/ergo/`)
| File | Purpose |
|------|---------|
| `constants.ts` | Contract ErgoTrees (5 deployed contracts), `TREASURY_ERGO_TREE`, fee constants, API URLs. |
| `sigma.ts` | Sigma serialization: Int, Coll[Byte], Coll[Long], Coll[Coll[Long]], Coll[Coll[Byte]] encode/decode. |
| `binary.ts` | CreatureState 37-byte binary serialization (8 stats + fatigue + sharpness + budget + heights + treatment). |
| `plasma-client.ts` | HTTP client for Plasma Service: training-v2, treatment-v2, batch-training-v2, race-snapshot, commit, rollback. |
| `ergo-explorer.ts` | Explorer API: box queries by ErgoTree/tokenId, fetchStateBox, fetchSeasonBox, getCurrentHeight. |
| `confirmation.ts` | Two-stage TX confirmation: Explorer poll → indexer sync poll. |

### React Hooks (`src/hooks/`)
| Hook | Purpose |
|------|---------|
| `useTxState.ts` | State machine: idle → building → signing → pending → confirmed/error. |
| `useTrainingV2.ts` | Full training flow: Plasma proof → build TX → Nautilus sign → commit → confirm. |
| `useTreatmentV2.ts` | Same pattern for treatment (pathId=2). |
| `useRaceEntryV2.ts` | Race entry with UTXO contention retry. No Plasma commit (read-only). |
| `useBatchTrainingV2.ts` | Sequential per-creature training with progress tracking. |

## Known blockers / remaining work

1. **Test first signed TX:** Build a training TX via Nautilus on mainnet, verify indexer picks it up.
2. **Wire hooks into UI:** Swap Phase 1 hooks for V2 hooks in `Train.tsx`, `Treatment.tsx`, race entry modal.
3. **ErgoPay path:** Mirrors Nautilus flow but uses existing relay infra (deferred post-MVP).
4. **CYPX/Babel fee payment:** Contract supports it, builder doesn't wire it yet (deferred).
5. **Boost/recovery/bonus inputs:** Contract vars 8-10 supported, builder stubs them (deferred).

## Key fix applied

**Fee output ErgoTree bug** — `training.ts:140` and `treatment.ts:120` used `extractFeeErgoTree(seasonBox)` which read Season Box R4. R4 is a sigma-serialized `Coll[Long]` (23 config params), NOT a valid ErgoTree. The contract only checks `Output[1].value >= trainingFee`, not the recipient ErgoTree, so the fix is simple: use `TREASURY_ERGO_TREE` (the admin P2PK `9frXR12ZVMBVLt2i74SsYYGToDooP9TUqwTabhTzGKLAYonS31h`).

## How to test

```bash
# 1. Ensure Plasma Service is running at localhost:8080
# 2. Connect Nautilus wallet with ERG balance
# 3. In the app, trigger a training action
# 4. V2 hook should: get proof → build TX → prompt Nautilus sign → submit → confirm
```
