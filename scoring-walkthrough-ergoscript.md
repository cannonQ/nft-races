# Race Scoring Walkthrough: 2-NFT Sprint Race (ErgoScript Fixed-Point Analysis)

Mapping the resolution formula from §2.6 of the architecture doc using real creature data. Shows the floating-point intent, the ErgoScript integer equivalent, and where precision is lost.

---

## 0. Sharpness Formula (Confirmed)

The architecture doc and reference data had a stale formula (`0.90 + sharpness/1000`, range [0.90, 1.00]). The actual implementation in `training-engine.ts:549-552` is:

```ts
const floor = config?.sharpness_mod_floor ?? 0.80;
const ceiling = config?.sharpness_mod_ceiling ?? 1.05;
return floor + (sharpness / 100) * (ceiling - floor);
```

**Correct formula:** `sharpnessMod = 0.80 + (sharpness / 100) × 0.25`

| sharpness | Modifier |
|-----------|----------|
| 0         | 0.800    |
| 50        | 0.925    |
| 100       | 1.050    |

Range is [0.80, 1.05] — a 25% swing. This walkthrough uses this formula throughout.

---

## 1. Inputs

### Sprint Weights (sum = 9.5)

| Stat | SPD | STM | AGI | ACC | HRT | FOC |
|------|-----|-----|-----|-----|-----|-----|
| Weight | 3.0 | 0.5 | 1.0 | 3.0 | 0.5 | 1.5 |

### Creature A — Yeti 2805 (Relic, total_base=95)

| Stat | Base | Trained | Effective |
|------|------|---------|-----------|
| SPD | 15.50 | 19.51 | 35.01 |
| STM | 15.99 | 29.60 | 45.59 |
| AGI | 15.50 | 19.16 | 34.66 |
| ACC | 15.50 | 18.43 | 33.93 |
| HRT | 15.50 | 27.09 | 42.59 |
| FOC | 16.97 | 33.23 | 50.20 |

Fatigue: 67.83 · Sharpness: 94.00 · baseFocus: 16.97

### Creature B — Deer 2827 (Epic, total_base=90)

| Stat | Base | Trained | Effective |
|------|------|---------|-----------|
| SPD | 14.59 | 30.73 | 45.32 |
| STM | 16.05 | 32.11 | 48.16 |
| AGI | 14.59 | 8.80 | 23.39 |
| ACC | 14.59 | 14.15 | 28.74 |
| HRT | 14.59 | 28.77 | 43.36 |
| FOC | 15.56 | 28.50 | 44.06 |

Fatigue: 54.00 · Sharpness: 96.00 · baseFocus: 15.56

---

## 2. Floating-Point Calculation (Reference / Ground Truth)

### 2.1 Base Power

```
basePower = Σ(effective[i] × weight[i])
```

**Yeti 2805:**
```
  35.01 × 3.0  = 105.030
  45.59 × 0.5  =  22.795
  34.66 × 1.0  =  34.660
  33.93 × 3.0  = 101.790
  42.59 × 0.5  =  21.295
  50.20 × 1.5  =  75.300
                ─────────
                  360.870
```

**Deer 2827:**
```
  45.32 × 3.0  = 135.960
  48.16 × 0.5  =  24.080
  23.39 × 1.0  =  23.390
  28.74 × 3.0  =  86.220
  43.36 × 0.5  =  21.680
  44.06 × 1.5  =  66.090
                ─────────
                  357.420
```

*(Note: reference data shows 360.88 and 357.42 — the 360.88 is from rounding intermediates to 2 decimals before summing. The precise sum is 360.870.)*

### 2.2 Modifiers

| | Yeti 2805 | Deer 2827 |
|---|---|---|
| fatigueMod = 1 - fatigue/200 | 1 - 67.83/200 = **0.66085** | 1 - 54.00/200 = **0.73000** |
| sharpnessMod = 0.80 + (sharpness/100) × 0.25 | 0.80 + 0.94 × 0.25 = **1.03500** | 0.80 + 0.96 × 0.25 = **1.04000** |

### 2.3 Pre-Luck Score

```
preLuck = basePower × fatigueMod × sharpnessMod
```

| | Yeti 2805 | Deer 2827 |
|---|---|---|
| basePower × fatigueMod | 360.870 × 0.66085 = 238.468 | 357.420 × 0.73000 = 260.917 |
| × sharpnessMod | 238.468 × 1.03500 = **246.813** | 260.917 × 1.04000 = **271.354** |

### 2.4 Luck (RNG)

```
focusSwing  = 0.30 × (1 - effectiveFocus / (80 + baseFocus))
rngSeed     = blake2b256(raceBoxId ++ blockHash ++ tokenId)
rngFloat    = (rngSeed mod 2000 - 1000) / 1000.0          // [-1.0, +1.0)
luck        = focusSwing × rngFloat
finalScore  = preLuck × (1 + luck)
```

| | Yeti 2805 | Deer 2827 |
|---|---|---|
| focusSwing | 0.30 × (1 - 50.20/96.97) = **0.1447** | 0.30 × (1 - 44.06/95.56) = **0.1617** |
| luck range | [-0.1447, +0.1447] | [-0.1617, +0.1617] |
| finalScore range | [211.12, 282.52] | [227.48, 315.21] |

### 2.5 Head-to-Head Analysis

The Deer leads by 9.9% pre-luck (271.35 vs 246.81). The Yeti needs to roll high AND the Deer needs to roll low to win. The Yeti's tighter focus swing gives it less downside but also less upside — which it actually needs here.

**Breakeven:** Yeti wins when `246.81 × (1 + luckY) > 271.35 × (1 + luckD)`. The 9.9% base power gap is partially bridgeable by luck but the Deer is favored, winning roughly 30–35% of the time for the Yeti.

---

## 3. ErgoScript Scale Factor Design

### 3.1 The Problem

ErgoScript has no floating-point types. All values must be integers. Five types available: Byte, Short, Int, Long (64-bit), BigInt (256-bit). The formula involves decimal stats (35.01), decimal weights (0.5), fractional modifiers (0.66085), and division that produces remainders.

### 3.2 Scale Factor Choices

Two scale factors are needed — one for stored values, one for intermediate modifier math:

| Domain | Scale | Reasoning |
|--------|-------|-----------|
| **Stats** (STAT_SCALE) | ×100 | Stats have 2 decimal places (35.01 → 3501). Max effective stat ~100 → 10000, fits Short (max 32767). |
| **Weights** (WEIGHT_SCALE) | ×10 | Weights have 1 decimal place (3.0 → 30, 0.5 → 5). Max weight 3.0 → 30, fits Byte. |
| **Modifiers** (MOD_SCALE) | ×10000 | Fatigue mod has 5 significant digits (0.66085). Sharpness mod at ×10000 gives 10350 for sharpness=94. 4 digits of precision, sufficient. |
| **basePower product** | ×1000 | STAT_SCALE × WEIGHT_SCALE = 100 × 10 = 1000 implicitly. |

### 3.3 Combined Scale in the Full Product

The intermediate product before converting back:

```
rawProduct = basePower_s × fatigueMod_s × sharpnessMod_s × (MOD_SCALE + luck_s)
```

This accumulates scale factors:

```
rawProduct represents: basePower × fatigueMod × sharpnessMod × (1+luck)
                       × 1000    × 10000     × 10000        × 10000
                     = finalScore × 10^15
```

To extract a usable `finalScore_s` (scaled ×1000 for downstream ranking):

```
finalScore_s = rawProduct / 10^12
```

Or equivalently, divide by MOD_SCALE after each multiply (interleaved approach — see §4.3).

---

## 4. Fixed-Point Walkthrough

### 4.1 Scaled Inputs

**Stats (×100):**

| Stat | Yeti_s | Deer_s |
|------|--------|--------|
| SPD | 3501 | 4532 |
| STM | 4559 | 4816 |
| AGI | 3466 | 2339 |
| ACC | 3393 | 2874 |
| HRT | 4259 | 4336 |
| FOC | 5020 | 4406 |

**Weights (×10):**

| Stat | Sprint_s |
|------|----------|
| SPD | 30 |
| STM | 5 |
| AGI | 10 |
| ACC | 30 |
| HRT | 5 |
| FOC | 15 |

**Other (×100):**

| | Yeti_s | Deer_s |
|---|---|---|
| fatigue | 6783 | 5400 |
| sharpness | 9400 | 9600 |
| baseFocus | 1697 | 1556 |

### 4.2 Base Power (Long arithmetic, no overflow risk)

```
basePower_s = Σ(stat_s[i] × weight_s[i])
            = Σ(effective × 100  ×  weight × 10)
            = basePower × 1000
```

**Yeti 2805:**
```
  3501 × 30  = 105,030
  4559 ×  5  =  22,795
  3466 × 10  =  34,660
  3393 × 30  = 101,790
  4259 ×  5  =  21,295
  5020 × 15  =  75,300
               ────────
               360,870     (represents 360.870 × 1000)  ✓
```

**Deer 2827:**
```
  4532 × 30  = 135,960
  4816 ×  5  =  24,080
  2339 × 10  =  23,390
  2874 × 30  =  86,220
  4336 ×  5  =  21,680
  4406 × 15  =  66,090
               ────────
               357,420     (represents 357.420 × 1000)  ✓
```

**Max possible basePower_s:** If all 6 effective stats are at cap (80 → 8000) and max weight (3.0 → 30): `6 × 8000 × 30 = 1,440,000`. Fits Int (max 2.1 × 10⁹) easily.

### 4.3 Modifiers (MOD_SCALE = 10000)

**Fatigue modifier:**
```
fatigueMod_s = 10000 - fatigue_s × 50 / 100

  (derivation: (1 - f/200) × 10000 = 10000 - f×10000/200
   with f_s = f×100: = 10000 - f_s×10000/20000 = 10000 - f_s×50/100)
```

| | Calculation | Result | Float equiv |
|---|---|---|---|
| Yeti | 10000 - 6783 × 50 / 100 = 10000 - 3391 | **6609** | 0.6609 (actual 0.66085) |
| Deer | 10000 - 5400 × 50 / 100 = 10000 - 2700 | **7300** | 0.7300 (actual 0.73000) |

Yeti loses 0.00005 to truncation. Deer is exact. Acceptable.

**Sharpness modifier:**
```
sharpnessMod_s = 8000 + sharpness_s * 25 / 100

  (derivation: (0.80 + (s/100) × 0.25) × 10000 = 8000 + s × 25
   with s_s = s×100: = 8000 + s_s × 25 / 100)
```

| | Calculation | Result | Float equiv |
|---|---|---|---|
| Yeti | 8000 + 9400 × 25 / 100 = 8000 + 2350 | **10350** | 1.0350 (actual 1.03500) ✓ exact |
| Deer | 8000 + 9600 × 25 / 100 = 8000 + 2400 | **10400** | 1.0400 (actual 1.04000) ✓ exact |

### 4.4 Pre-Luck Score (Interleaved Multiply-Divide)

Two approaches — all-at-once vs interleaved. Checking overflow for all-at-once first:

```
rawProduct = basePower_s × fatigueMod_s × sharpnessMod_s
```

**Yeti:** `360,870 × 6,609 × 10,350 = ?`

```
  360,870 × 6,609 = 2,384,387,430
  2,384,387,430 × 10,350 = 24,678,409,930,500
```

That's ~2.47 × 10¹³. Long.MAX is ~9.2 × 10¹⁸. **No overflow.** We have 5 orders of magnitude of headroom.

To extract preLuck_s (×1000, matching basePower_s scale):

```
preLuck_s = rawProduct / (MOD_SCALE × MOD_SCALE)
          = rawProduct / 100,000,000

Yeti: 24,678,409,930,500 / 100,000,000 = 246,784   (represents 246.784)
```

**Deer:**

```
Deer: 357,420 × 7,300 = 2,609,166,000
      2,609,166,000 × 10,400 = 27,135,326,400,000 (... ~2.71 × 10¹³)
      / 100,000,000 = 271,353   (represents 271.353)
```

| | Integer result (÷10⁸) | Float reference | Error |
|---|---|---|---|
| Yeti | 246,784 → **246.784** | 246.813 | -0.012% |
| Deer | 271,353 → **271.353** | 271.354 | -0.000% |

**Precision loss < 0.02%.** Entirely from truncation of fatigueMod (0.66085 → 0.6609 for Yeti). For race ranking purposes this is immaterial — both creatures lose the same direction of rounding, preserving relative order.

### 4.5 Luck / RNG (Fixed-Point)

**Focus swing:**

```
focusSwing_s = 3000 × (denominator - effectiveFocus_s × 100) / denominator / 100
where denominator = 8000 + baseFocus_s    (baseFocus × 100 + 80 × 100)

  (derivation: 0.30 × (1 - eFoc/(80+bFoc)) × 10000
   = 3000 × (1 - eFoc_s/(8000 + bFoc_s)) scaled to ×10000)
```

More precisely, to avoid intermediate loss:

```
focusSwing_s = 3000 × (denom - eFoc_s) / denom
where denom = 8000 + baseFocus_s
      eFoc_s = effectiveFocus_s (already ×100)

Wait — units mismatch. baseFocus_s is ×100 (1697), but 80 is unscaled.
Correct: denom = 80 × 100 + baseFocus_s = 8000 + baseFocus_s
```

**Yeti:**
```
denom = 8000 + 1697 = 9697
focusSwing_s = 3000 × (9697 - 5020) / 9697
             = 3000 × 4677 / 9697
             = 14,031,000 / 9697
             = 1446                    (represents 0.1446)
Float: 0.1447. Off by 0.0001 from integer truncation.
```

**Deer:**
```
denom = 8000 + 1556 = 9556
focusSwing_s = 3000 × (9556 - 4406) / 9556
             = 3000 × 5150 / 9556
             = 15,450,000 / 9556
             = 1616                    (represents 0.1616)
Float: 0.1617. Off by 0.0001.
```

**RNG extraction from block hash:**

```ergoscript
// In ErgoScript:
val seed: Coll[Byte] = SELF.id ++ CONTEXT.headers(0).id ++ tokenIdBytes
val hash: Coll[Byte] = blake2b256(seed)
val rawLong: Long     = byteArrayToLong(hash)
val rngRaw: Long      = if (rawLong < 0L) -(rawLong % 10000L) else (rawLong % 10000L)
// rngRaw ∈ [0, 9999] — representing [0.0000, 0.9999]
// To get [-1.0, +1.0): shift down
val rngCentered: Long = (rawLong % 20000L)  // handle sign carefully
```

Actually, the architecture doc specifies:

```
rngFloat = (rngSeed mod 2000 - 1000) / 1000.0    // [-1.0, +1.0)
```

In fixed-point at MOD_SCALE=10000, expanding the mod range for precision:

```
rngCentered_s = abs(rawLong) % 20000 - 10000
              // range: [-10000, +9999] representing [-1.0000, +0.9999]
```

**Luck factor (×10000):**
```
luck_s = focusSwing_s × rngCentered_s / 10000
       // range: [-focusSwing_s, +focusSwing_s]

Yeti luck_s range: [-1446, +1446]   (representing [-0.1446, +0.1446])
Deer luck_s range: [-1616, +1616]   (representing [-0.1616, +0.1616])
```

### 4.6 Final Score

```
finalScore_s = preLuck_s × (10000 + luck_s) / 10000
```

**Example: Yeti rolls rng = +6000 (favorable), Deer rolls rng = -3000 (unfavorable):**

```
Yeti luck_s = 1446 × 6000 / 10000 = 867
Deer luck_s = 1616 × (-3000) / 10000 = -484

Yeti: 246,784 × (10000 + 867) / 10000 = 246,784 × 10867 / 10000
    = 2,680,815,328 / 10000 = 268,081

Deer: 271,353 × (10000 + (-484)) / 10000 = 271,353 × 9516 / 10000
    = 2,581,916,148 / 10000 = 258,191

Yeti wins: 268.081 > 258.191
```

**Example: Both roll rng = 0 (neutral):**

```
Yeti: 246,784 × 10000 / 10000 = 246,784   (246.784)
Deer: 271,353 × 10000 / 10000 = 271,353   (271.353)

Deer wins by 9.9%.
```

---

## 5. Overflow Analysis

### 5.1 Maximum Possible Values

| Value | Max | Bits needed |
|-------|-----|-------------|
| basePower_s | 1,440,000 (all stats=80, all weights=3.0) | 21 bits |
| fatigueMod_s | 10,000 | 14 bits |
| sharpnessMod_s | 10,500 | 14 bits |
| (10000 + luck_s) | 11,617 (worst case) | 14 bits |

### 5.2 Worst-Case Product Chain (Long)

```
maxProduct = 1,440,000 × 10,000 × 10,500 × 11,617
           = 1,440,000 × 10,000 = 14,400,000,000            (1.44 × 10¹⁰)
           × 10,500            = 151,200,000,000,000         (1.51 × 10¹⁴)
           × 11,617            = 1,756,491,840,000,000,000   (1.76 × 10¹⁸)
```

**Long.MAX = 9.22 × 10¹⁸.** The worst case is 1.76 × 10¹⁸ — fits with 5.2× headroom.

**Verdict: Long arithmetic is sufficient for the entire scoring formula.** No BigInt promotion required. The 5.2× headroom accommodates the full [0.80, 1.05] sharpness range. BigInt costs little and eliminates any future risk if weights or stat caps change, so it remains a reasonable safety measure.

### 5.3 If basePower Were Computed at Higher Precision

If stats were stored ×1000 instead of ×100, basePower_s would be 10× larger (14,400,000 max), pushing the worst-case product to 1.76 × 10¹⁹ — exceeding Long.MAX. **So the choice of STAT_SCALE = 100 (not 1000) is load-bearing for Long-only arithmetic.**

---

## 6. ErgoScript Pseudocode

### 6.1 Score Computation (off-chain, in TX builder)

This runs in TypeScript/Scala in the Plasma Service or TX builder. Not in ErgoScript.

```typescript
function computeScore(
  stats: number[],       // 6 effective stats, ×100
  weights: number[],     // 6 race weights, ×10
  fatigue: number,       // ×100
  sharpness: number,     // ×100
  baseFocus: number,     // ×100
  effectiveFocus: number,// ×100
  raceBoxId: Uint8Array,
  blockHash: Uint8Array,
  tokenId: Uint8Array
): bigint {

  // Base power (×1000)
  let basePower = 0n
  for (let i = 0; i < 6; i++) {
    basePower += BigInt(stats[i]) * BigInt(weights[i])
  }

  // Modifiers (×10000)
  const fatigueMod = 10000n - BigInt(fatigue) * 50n / 100n
  const sharpnessMod = 8000n + BigInt(sharpness) * 25n / 100n

  // Pre-luck (×1000, dividing out MOD_SCALE²)
  const preLuck = basePower * fatigueMod * sharpnessMod / 100_000_000n

  // RNG
  const seed = concat(raceBoxId, blockHash, tokenId)
  const hash = blake2b256(seed)
  const rawLong = byteArrayToLong(hash)
  const rngCentered = (abs(rawLong) % 20000n) - 10000n   // [-10000, +9999]

  // Focus swing (×10000)
  const denom = 8000n + BigInt(baseFocus)
  const focusSwing = 3000n * (denom - BigInt(effectiveFocus)) / denom

  // Luck (×10000)
  const luck = focusSwing * rngCentered / 10000n

  // Final score (×1000)
  const finalScore = preLuck * (10000n + luck) / 10000n

  return finalScore
}
```

### 6.2 On-Chain Verification (ErgoScript)

The contract doesn't compute scores — it verifies the TX builder's claimed results.

```ergoscript
{
  // ── Inputs ──
  // SELF = race box being spent
  // R4 = race params (type, weights, deadline, etc.)
  // R5 = Coll[Coll[Byte]] of entrant snapshots
  // R6 = deadline height

  // ── Context ──
  // CONTEXT.headers(0).id = block hash for RNG seed

  // ── Outputs ──
  // OUTPUTS(0..N) = payout boxes (claimed results)
  // Resolution TX provides claimed scores + ranking via context extension

  val raceParams  = SELF.R4[Coll[Long]].get
  val snapshots   = SELF.R5[Coll[Coll[Byte]]].get
  val deadline    = SELF.R6[Int].get

  // Guard: race must be past deadline
  val expired = HEIGHT >= deadline

  // Guard: minimum 2 entrants (else refund)
  val hasQuorum = snapshots.size >= 2

  // Claimed results from context extension (computed off-chain)
  val claimedScores = getVar[Coll[Long]](0).get   // sorted descending
  val claimedTokenIds = getVar[Coll[Coll[Byte]]](1).get

  // Weights from race params (×10)
  val weights = raceParams.slice(0, 6)   // [SPD_w, STM_w, AGI_w, ACC_w, HRT_w, FOC_w]

  val blockHash = CONTEXT.headers(0).id
  val MOD_SCALE = 10000L

  // Verify each claimed score matches the formula
  val scoresValid = claimedScores.indices.forall({ (idx: Int) =>
    val snap = snapshots(idx)
    val tokenId = claimedTokenIds(idx)

    // Decode snapshot: 6 stats(×100) + fatigue(×100) + sharpness(×100) + baseFocus(×100)
    // (snapshot encoding TBD — could be Coll[Short] or packed bytes)
    val stats     = snap.slice(0, 6)  // 6 Longs, each ×100
    val fatigue   = snap(6)
    val sharpness = snap(7)
    val baseFocus = snap(8)

    // Base power (×1000)
    val basePower = weights.indices.fold(0L, { (acc: Long, i: Int) =>
      acc + stats(i) * weights(i)
    })

    // Modifiers (×10000)
    val fatigueMod   = MOD_SCALE - fatigue * 50L / 100L
    val sharpnessMod = 8000L + sharpness * 25L / 100L

    // Pre-luck (×1000)
    val preLuck = basePower * fatigueMod * sharpnessMod / (MOD_SCALE * MOD_SCALE)

    // RNG
    val seed = SELF.id ++ blockHash ++ tokenId
    val hash = blake2b256(seed)
    val rawLong = byteArrayToLong(hash)
    val absRaw = if (rawLong < 0L) -rawLong else rawLong
    val rngCentered = absRaw % 20000L - 10000L

    // Focus swing (×10000)
    val denom = 8000L + baseFocus
    val focusSwing = 3000L * (denom - stats(5)) / denom  // stats(5) = FOC

    // Luck (×10000)
    val luck = focusSwing * rngCentered / MOD_SCALE

    // Final score (×1000)
    val expectedScore = preLuck * (MOD_SCALE + luck) / MOD_SCALE

    // Must match claimed score
    expectedScore == claimedScores(idx)
  })

  // Verify descending order
  val isSorted = claimedScores.indices.forall({ (i: Int) =>
    if (i == 0) true
    else claimedScores(i - 1) >= claimedScores(i)
  })

  // Verify payout amounts match prize split (50/30/20)
  val totalPool = SELF.value
  val firstPayout  = OUTPUTS(0).value >= totalPool * 50L / 100L
  val secondPayout = OUTPUTS(1).value >= totalPool * 30L / 100L
  val thirdPayout  = OUTPUTS(2).value >= totalPool * 20L / 100L

  sigmaProp(
    expired &&
    hasQuorum &&
    scoresValid &&
    isSorted &&
    firstPayout && secondPayout && thirdPayout
  )
}
```

### 6.3 Cost Budget Estimate (2 entrants)

| Operation | Count | Relative Cost |
|-----------|-------|---------------|
| blake2b256 | 2 (one per entrant) | moderate |
| Long multiply/divide | ~20 (basePower sum + mods + luck per entrant) | low |
| byteArrayToLong | 2 | low |
| Collection iteration (forall, fold) | 2 passes × 6 stats + 2 sort checks | low |
| Box register reads | ~5 | low |
| Sigma protocol (spending auth) | 1 | high (fixed) |

**For 2 entrants: well within the 1,000,000 cost-unit budget.**

At 8 entrants the arithmetic scales linearly (8× the hashes, 8× the fold iterations). Still expected to fit, but worth profiling on testnet. At 16+ entrants, consider splitting into a two-stage TX (compute stage → payout stage).

---

## 7. Key Design Decisions for the Contract

### 7.1 STAT_SCALE = 100 is load-bearing

Going to ×1000 per stat pushes worst-case products past Long.MAX (see §5.3). Either commit to ×100 or mandate BigInt promotion. Since all real stats have ≤2 decimal places, ×100 loses nothing.

### 7.2 Truncation direction is consistent

All integer divisions truncate toward zero (JVM semantics). This means every creature's score is truncated by the same rounding behavior. Relative ranking is preserved. Only edge case: two creatures whose float scores differ by < 0.001 could tie or flip in integer math — but at that margin, the race is effectively a tie regardless.

### 7.3 Snapshot encoding must be nailed down

The architecture doc says "28 bytes/creature" for the AVL tree using `Short×6` for stats. But the race snapshot needs:

- 6 effective stats (each up to ~100.00 → 10000 as ×100, fits Short but is tight)
- fatigue (up to ~200.00 → 20000, exceeds Short max of 32767... barely fits)
- sharpness (up to 100.00 → 10000, fits Short)
- baseFocus (up to ~20.00 → 2000, fits Short)

**Total:** 9 × 2 bytes = 18 bytes per snapshot in the race box R5. The remaining 10 bytes in the AVL tree's 28-byte record cover the non-snapshot fields (lastActionHeight, actionsToday, etc.).

### 7.4 Negative hash values need explicit handling

`byteArrayToLong` can return negative Longs (bit 63 of the hash set). The `%` operator preserves sign (`-7 % 3 = -1`). The RNG pipeline must handle this explicitly — either `abs()` before modulo, or normalize after. The pseudocode above uses `abs()` first, then shifts into [-10000, +9999].

### 7.5 Sharpness formula confirmed

Source of truth is `training-engine.ts:549-552`: `0.80 + (sharpness/100) × 0.25`, range [0.80, 1.05]. The architecture doc and reference data had the stale formula `0.90 + sharpness/1000` and need updating. The ErgoScript fixed-point equivalent is `8000 + sharpness_s * 25 / 100`.
