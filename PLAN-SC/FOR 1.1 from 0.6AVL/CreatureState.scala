package cyberpets.avl

import java.nio.ByteBuffer

/**
 * Creature State — 37 bytes total.
 *
 * | Offset | Field              | Type  | Scale |
 * |--------|--------------------|-------|-------|
 * | 0–1    | stat[0]            | Short | ×100  |
 * | 2–3    | stat[1]            | Short | ×100  |
 * | 4–5    | stat[2]            | Short | ×100  |
 * | 6–7    | stat[3]            | Short | ×100  |
 * | 8–9    | stat[4]            | Short | ×100  |
 * | 10–11  | stat[5]            | Short | ×100  |
 * | 12–13  | stat[6]            | Short | ×100  |
 * | 14–15  | stat[7]            | Short | ×100  |
 * | 16–17  | fatigue            | Short | ×100  |
 * | 18–19  | sharpness          | Short | ×100  |
 * | 20–21  | baseBudget         | Short | raw   |
 * | 22–25  | lastActionHeight   | Int   | raw   |
 * | 26     | actionsToday       | Byte  | raw   |
 * | 27     | bonusActions       | Byte  | raw   |
 * | 28–31  | dayStartHeight     | Int   | raw   |
 * | 32–35  | treatmentEndHeight | Int   | raw   |
 * | 36     | treatmentTierId    | Byte  | raw   |
 */
case class CreatureState(
  stats: Array[Short],           // 8 stats, each ×100
  fatigue: Short,                // ×100
  sharpness: Short,              // ×100
  baseBudget: Short,             // raw
  lastActionHeight: Int,         // raw
  actionsToday: Byte,            // raw
  bonusActions: Byte,            // raw
  dayStartHeight: Int,           // raw
  treatmentEndHeight: Int,       // raw
  treatmentTierId: Byte          // raw
) {
  require(stats.length == 8, s"Expected 8 stats, got ${stats.length}")

  def toBytes: Array[Byte] = {
    val buf = ByteBuffer.allocate(37)
    stats.foreach(buf.putShort)         // 0–15: 8 shorts
    buf.putShort(fatigue)               // 16–17
    buf.putShort(sharpness)             // 18–19
    buf.putShort(baseBudget)            // 20–21
    buf.putInt(lastActionHeight)        // 22–25
    buf.put(actionsToday)               // 26
    buf.put(bonusActions)               // 27
    buf.putInt(dayStartHeight)          // 28–31
    buf.putInt(treatmentEndHeight)      // 32–35
    buf.put(treatmentTierId)            // 36
    buf.array()
  }

  /** Return a copy with one stat modified */
  def withStat(index: Int, newValue: Short): CreatureState = {
    val newStats = stats.clone()
    newStats(index) = newValue
    copy(stats = newStats)
  }
}

object CreatureState {
  val BYTE_LENGTH = 37

  def fromBytes(bytes: Array[Byte]): CreatureState = {
    require(bytes.length == BYTE_LENGTH,
      s"Expected $BYTE_LENGTH bytes, got ${bytes.length}")

    val buf = ByteBuffer.wrap(bytes)
    val stats = Array.fill(8)(buf.getShort)
    CreatureState(
      stats              = stats,
      fatigue            = buf.getShort,
      sharpness          = buf.getShort,
      baseBudget         = buf.getShort,
      lastActionHeight   = buf.getInt,
      actionsToday       = buf.get,
      bonusActions       = buf.get,
      dayStartHeight     = buf.getInt,
      treatmentEndHeight = buf.getInt,
      treatmentTierId    = buf.get
    )
  }

  /** Test creature 1 from the spec */
  val testCreature1: CreatureState = CreatureState(
    stats              = Array[Short](3500, 2000, 4100, 1500, 2800, 3200, 0, 0),
    fatigue            = 2400,
    sharpness          = 5000,
    baseBudget         = 85,
    lastActionHeight   = 0,
    actionsToday       = 0,
    bonusActions       = 0,
    dayStartHeight     = 0,
    treatmentEndHeight = 0,
    treatmentTierId    = 0
  )

  /** Test creature 2 — different stats */
  val testCreature2: CreatureState = CreatureState(
    stats              = Array[Short](4200, 1800, 3000, 2500, 3600, 2100, 0, 0),
    fatigue            = 1500,
    sharpness          = 6200,
    baseBudget         = 90,
    lastActionHeight   = 0,
    actionsToday       = 0,
    bonusActions       = 0,
    dayStartHeight     = 0,
    treatmentEndHeight = 0,
    treatmentTierId    = 0
  )

  /** Test creature 3 — yet another variant */
  val testCreature3: CreatureState = CreatureState(
    stats              = Array[Short](2800, 3500, 2200, 4000, 1900, 2700, 0, 0),
    fatigue            = 3100,
    sharpness          = 4500,
    baseBudget         = 75,
    lastActionHeight   = 0,
    actionsToday       = 0,
    bonusActions       = 0,
    dayStartHeight     = 0,
    treatmentEndHeight = 0,
    treatmentTierId    = 0
  )
}
