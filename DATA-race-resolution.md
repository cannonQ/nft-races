# Race Resolution — Reference Data

Data extracted from Supabase + NFT metadata for the smart-contract architecture spec.

---

## 1. Scoring Formula

```
finalScore = basePower × fatigueMod × sharpnessMod × (1 + luck)
```

| Component | Formula | Range |
|-----------|---------|-------|
| Base Power | `Σ(effectiveStat[i] × weight[i])` | — |
| Fatigue Mod | `1.0 - fatigue / 200` | 0.50 – 1.00 |
| Sharpness Mod | `0.80 + sharpness / 400` | 0.80 – 1.05 |
| Luck (RNG) | deterministic from `blake2b256(raceBoxId ++ blockHash ++ tokenId)` | compressed by Focus |
| Focus Swing | `0.30 × (1 - effectiveFocus / (80 + baseFocus))` | — |

- `effectiveStat = baseStat + trainedStat`
- `baseFocus` = creature's untrained focus from NFT metadata (per-creature, not a constant)
- `perStatCap` = 80

---

## 2. Race Type Weights

Each row sums to **9.5**.

| Race Type | SPD | STM | AGI | ACC | HRT | FOC |
|-----------|-----|-----|-----|-----|-----|-----|
| Sprint    | 3.0 | 0.5 | 1.0 | 3.0 | 0.5 | 1.5 |
| Distance  | 1.5 | 3.0 | 1.0 | 0.5 | 3.0 | 1.5 |
| Technical | 1.0 | 1.5 | 3.0 | 0.5 | 1.0 | 3.0 |
| Mixed     | 2.0 | 2.0 | 1.5 | 1.5 | 1.5 | 1.0 |
| Hazard    | 1.0 | 1.0 | 2.5 | 1.0 | 1.5 | 3.0 |

Source: `game_config.config.race_type_weights` (Supabase JSONB).

---

## 3. Base Stat Templates (CyberPets)

Rarity determines the total base stat budget. No per-stat bias — points are distributed evenly, then adjusted by body part count (+0.5 stamina per part) and material quality (+0.5 focus per level). If adjustments push the total above the budget, all stats are scaled down proportionally.

| Rarity     | total_base |
|------------|------------|
| Common     | 60         |
| Uncommon   | 70         |
| Rare       | 80         |
| Masterwork | 85         |
| Epic       | 90         |
| Relic      | 95         |
| Legendary  | 100        |
| Mythic     | 110        |
| Cyberium   | 120        |

Material quality tiers: Silver=1, Golden=2, Diamond=3, Cyberium=4.

Source: `collections.base_stat_template` (Supabase) / `scripts/fix-base-stat-template.ts`.

---

## 4. Creature Snapshots

### Creature A — Yeti 2805 (Relic)

- **Token ID:** `dbf0c1e2826c7bc3d2d5b17c3354471f9271eed04d06ee0fafbc468efc46d4f9`
- **Rarity:** Relic (total_base = 95)
- **Body parts:** 1 (Diamond Robotic Face) → materialQuality = 3

| Stat | Base  | Trained | Effective |
|------|-------|---------|-----------|
| SPD  | 15.50 | 19.51   | 35.01     |
| STM  | 15.99 | 29.60   | 45.59     |
| AGI  | 15.50 | 19.16   | 34.66     |
| ACC  | 15.50 | 18.43   | 33.93     |
| HRT  | 15.50 | 27.09   | 42.59     |
| FOC  | 16.97 | 33.23   | 50.20     |

| Modifier  | Value |
|-----------|-------|
| Fatigue   | 67.83 |
| Sharpness | 94.00 |
| baseFocus | 16.97 |

**Derived values:**
- fatigueMod = `1.0 - 67.83/200` = **0.6609**
- sharpnessMod = `0.80 + 94.00/400` = **1.0350**
- focusSwing = `0.30 × (1 - 50.20/(80 + 16.97))` = **0.1448**

### Creature B — Deer 2827 (Epic)

- **Token ID:** `e1ecb92c659fac77c3dbc887771698272525be74a47ca696d351c0e84e64cc36`
- **Rarity:** Epic (total_base = 90)
- **Body parts:** 3 (2× Silver, 1× Golden) → materialQuality = 2

| Stat | Base  | Trained | Effective |
|------|-------|---------|-----------|
| SPD  | 14.59 | 30.73   | 45.32     |
| STM  | 16.05 | 32.11   | 48.16     |
| AGI  | 14.59 | 8.80    | 23.39     |
| ACC  | 14.59 | 14.15   | 28.74     |
| HRT  | 14.59 | 28.77   | 43.36     |
| FOC  | 15.56 | 28.50   | 44.06     |

| Modifier  | Value |
|-----------|-------|
| Fatigue   | 54.00 |
| Sharpness | 96.00 |
| baseFocus | 15.56 |

**Derived values:**
- fatigueMod = `1.0 - 54.00/200` = **0.7300**
- sharpnessMod = `0.80 + 96.00/400` = **1.0400**
- focusSwing = `0.30 × (1 - 44.06/(80 + 15.56))` = **0.1617**

---

## 5. Example Score Calculation (Sprint)

Sprint weights: SPD=3.0, STM=0.5, AGI=1.0, ACC=3.0, HRT=0.5, FOC=1.5

### Yeti 2805

```
basePower = (35.01×3.0) + (45.59×0.5) + (34.66×1.0) + (33.93×3.0) + (42.59×0.5) + (50.20×1.5)
         = 105.03 + 22.80 + 34.66 + 101.79 + 21.30 + 75.30
         = 360.88

finalScore = 360.88 × 0.6609 × 1.0350 × (1 + luck)
           = 246.86 × (1 + luck)
```

### Deer 2827

```
basePower = (45.32×3.0) + (48.16×0.5) + (23.39×1.0) + (28.74×3.0) + (43.36×0.5) + (44.06×1.5)
         = 135.96 + 24.08 + 23.39 + 86.22 + 21.68 + 66.09
         = 357.42

finalScore = 357.42 × 0.7300 × 1.0400 × (1 + luck)
           = 271.31 × (1 + luck)
```

Despite similar base power, the Deer scores ~10% higher pre-luck because it has lower fatigue (0.73 vs 0.66). The Yeti's higher focus compresses its luck swing (±0.1448) vs the Deer's (±0.1617), making the Yeti more consistent but the Deer has more upside variance.
