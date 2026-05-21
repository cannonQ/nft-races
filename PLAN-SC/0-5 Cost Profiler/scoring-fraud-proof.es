// Scoring Fraud-Proof Contract — Production Version
// Compiled and verified on Ergo mainnet 2026-02-25 (height 1730032)
// ErgoTree size: ~921 bytes
//
// Registers:
//   SELF.R5: Coll[Byte]  — 54-byte snapshot (tokenId[32] + stats[16] + fatigue[2] + sharpness[2] + baseBudget[2])
//   dataInputs(0).R4: Coll[Long]  — 22 elements, index 21 = focusStatIndex
//   dataInputs(0).R8: Coll[Long]  — 8 weights
//   getVar[Long](0): claimedScore
//
// NOTE: ErgoScript v1 has NO bitwise ops. All replaced with arithmetic.
{
  val snapshot    = SELF.R5[Coll[Byte]].get
  val seasonBox   = CONTEXT.dataInputs(0)
  val focusIdx    = seasonBox.R4[Coll[Long]].get(21).toInt
  val weights     = seasonBox.R8[Coll[Long]].get
  val claimedScore = getVar[Long](0).get

  val tokenId = snapshot.slice(0, 32)

  val lo0  = snapshot(33).toLong; val stat0 = snapshot(32).toLong * 256L + (if (lo0 < 0L) lo0 + 256L else lo0)
  val lo1  = snapshot(35).toLong; val stat1 = snapshot(34).toLong * 256L + (if (lo1 < 0L) lo1 + 256L else lo1)
  val lo2  = snapshot(37).toLong; val stat2 = snapshot(36).toLong * 256L + (if (lo2 < 0L) lo2 + 256L else lo2)
  val lo3  = snapshot(39).toLong; val stat3 = snapshot(38).toLong * 256L + (if (lo3 < 0L) lo3 + 256L else lo3)
  val lo4  = snapshot(41).toLong; val stat4 = snapshot(40).toLong * 256L + (if (lo4 < 0L) lo4 + 256L else lo4)
  val lo5  = snapshot(43).toLong; val stat5 = snapshot(42).toLong * 256L + (if (lo5 < 0L) lo5 + 256L else lo5)
  val lo6  = snapshot(45).toLong; val stat6 = snapshot(44).toLong * 256L + (if (lo6 < 0L) lo6 + 256L else lo6)
  val lo7  = snapshot(47).toLong; val stat7 = snapshot(46).toLong * 256L + (if (lo7 < 0L) lo7 + 256L else lo7)

  val loF  = snapshot(49).toLong; val fatigue_s   = snapshot(48).toLong * 256L + (if (loF < 0L) loF + 256L else loF)
  val loS  = snapshot(51).toLong; val sharpness_s = snapshot(50).toLong * 256L + (if (loS < 0L) loS + 256L else loS)
  val loB  = snapshot(53).toLong; val baseBudget  = snapshot(52).toLong * 256L + (if (loB < 0L) loB + 256L else loB)

  val basePower_s = stat0 * weights(0) + stat1 * weights(1) +
                    stat2 * weights(2) + stat3 * weights(3) +
                    stat4 * weights(4) + stat5 * weights(5) +
                    stat6 * weights(6) + stat7 * weights(7)

  val fatigueMod_s = 10000L - fatigue_s * 50L / 100L
  val sharpnessMod_s = 8000L + sharpness_s * 25L / 100L

  val raceBoxId = SELF.id
  val blockHash = CONTEXT.headers(0).id
  val seed      = raceBoxId ++ blockHash ++ tokenId
  val hash      = blake2b256(seed)
  val rawLong   = byteArrayToLong(hash.slice(0, 8))

  val longMin = -9223372036854775807L - 1L
  val absRaw  = if (rawLong >= 0L) rawLong else rawLong - longMin

  val rngCentered = absRaw % 20001L - 10000L

  val effectiveFocus_s = if (focusIdx == 0) stat0
    else if (focusIdx == 1) stat1
    else if (focusIdx == 2) stat2
    else if (focusIdx == 3) stat3
    else if (focusIdx == 4) stat4
    else if (focusIdx == 5) stat5
    else if (focusIdx == 6) stat6
    else stat7

  val baseFocus_s  = baseBudget * 100L
  val denom        = 8000L + baseFocus_s
  val focusSwing_s = 3000L * (denom - effectiveFocus_s) / denom

  val luck_s = focusSwing_s * rngCentered / 10000L

  val preLuck_s    = basePower_s * fatigueMod_s * sharpnessMod_s / 100000000L
  val finalScore_s = preLuck_s * (10000L + luck_s) / 10000L

  sigmaProp(finalScore_s == claimedScore)
}
