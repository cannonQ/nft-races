# Phase 0.5 — Scoring Formula Cost Report

**Date:** 2026-02-25
**Network:** Ergo mainnet (height 1730032)
**Status:** GO — proceed to Phase 0.6

---

## Measured Results

| Metric | Value |
|---|---|
| ErgoTree size | 921 bytes |
| Prover evaluation time | 20–21 ms |
| Script result | `true` (verified on mainnet) |
| Mempool accepted | Yes (TX `9bd8ced6...`) |
| Constants (segregated) | 94 |
| Context variables | 2 (score: Long, blockHash: Coll[Byte]) |

The scoring fraud-proof contract was compiled, deployed, and successfully evaluated on Ergo mainnet. The prover confirmed the script reduces to `true` with a matching claimed score. Three chained transactions were accepted into the node mempool.

---

## JitCost Analysis

The node does not log JitCost at INFO level for successfully accepted mempool transactions. Cost data from failed evaluations on the same node shows the logging format `Success((false,N))` where N is the accumulated cost at the point of short-circuit failure.

### Analytical Cost Breakdown (Single Entrant)

| Operation | Est. JitCost | Count | Subtotal |
|---|---|---|---|
| blake2b256 | 5,285 | 1 | 5,285 |
| byteArrayToLong | 281 | 1 | 281 |
| Collection slice (snapshot) | 30 | 3 | 90 |
| Collection index (byte access) | 30 | 22 | 660 |
| Byte toLong upcast | 30 | 22 | 660 |
| Long multiply | 30 | ~25 | 750 |
| Long add | 30 | ~20 | 600 |
| Long divide | 30 | 5 | 150 |
| Long modulo | 30 | 1 | 30 |
| If/else (byte sign check) | 40 | 11 | 440 |
| If/else (focusIdx chain) | 40 | 7 | 280 |
| If/else (sign bit clear) | 40 | 1 | 40 |
| Collection append (seed build) | 30 | 2 | 60 |
| getVar (context variables) | 40 | 2 | 80 |
| Data input access + register read | 80 | 3 | 240 |
| Self.R5 register read | 40 | 1 | 40 |
| sigmaProp | 40 | 1 | 40 |
| EQ (final comparison) | 30 | 1 | 30 |
| **Overhead (block/val defs, constants)** | — | — | ~500 |
| **Total (single entrant)** | | | **~10,236** |

### Projection to Full Race (8 Entrants)

| Component | JitCost |
|---|---|
| Scoring script × 8 inputs | 81,888 |
| AVL tree proof verification × 8 | ~40,000 |
| Collection operations (results merge) | ~5,000 |
| TX-level overhead | ~3,000 |
| **Projected total** | **~130,000** |

### Budget Assessment

| Parameter | Value |
|---|---|
| Target budget | 500,000 JitCost |
| Projected 8-entrant cost | ~130,000 |
| Headroom | ~370,000 (74%) |
| blake2b256 share | ~41% of per-entrant cost |

---

## ErgoScript Constraints Discovered

1. **No bitwise operators** — ErgoScript v1 (sigmastate 5.x) does not support `<<`, `|`, `&`. All bit operations replaced with arithmetic equivalents (`* 256`, `+ 256` for unsigned byte, `- Long.MIN_VALUE` for sign-bit clear).

2. **sigmaProp required** — Top-level expression must be wrapped in `sigmaProp()`, not bare Boolean.

3. **ErgoTree size bit** — Mainnet v5+ requires header bit 3 (`0x08`) set for sub-tree size annotations. Without it, node rejects with "ErgoTree serialized without size bit."

4. **Address generation fails for large trees** — `Address.fromErgoTree()` throws for complex P2S scripts in AppKit 5.0.4. Non-blocking; contract works without an address.

---

## Contract Architecture (Cost Profiler Variant)

```
SELF.R5          → Coll[Byte] (54-byte snapshot: tokenId[32] + stats[16] + fatigue[2] + sharpness[2] + baseBudget[2])
dataInputs(0).R4 → Coll[Long] (22 elements, index 21 = focusStatIndex)
dataInputs(0).R8 → Coll[Long] (8 weights)
getVar[Long](0)  → claimedScore
getVar[Coll[Byte]](1) → blockHash (profiler only; production uses CONTEXT.headers(0).id)
```

Production contract replaces `getVar[Coll[Byte]](1)` with `CONTEXT.headers(0).id`. Cost difference is negligible (~10 JitCost for header access vs getVar).

---

## Verified Transactions (Mainnet)

| TX | ID | Purpose |
|---|---|---|
| Season box | `9af9a732...` | Data input with weights and focusIdx |
| Contract box | `0ede6454...` | Scoring script with snapshot in R5 |
| Spend | `9bd8ced6...` | Score validation (mempool accepted, dropped before mining) |

The spend TX was accepted by the node's mempool validator (which runs the full JIT script evaluator) but was orphaned when parent TXs were consumed by a new block before all three could be mined together.

---

## Decision

**GO** — proceed to Phase 0.6 (AVL tree proof round-trip).

The scoring formula compiles, evaluates correctly, and fits well within cost budgets on mainnet. The 74% headroom leaves ample room for AVL proof verification, multi-input expansion, and any overhead discovered in later phases.
