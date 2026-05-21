package cyberpets.avl

import org.scalatest.flatspec.AnyFlatSpec
import org.scalatest.matchers.should.Matchers
import org.bouncycastle.util.encoders.Hex

class CreatureStateSpec extends AnyFlatSpec with Matchers {

  "CreatureState" should "serialize to exactly 37 bytes" in {
    val state = CreatureState.testCreature1
    val bytes = state.toBytes
    bytes.length shouldBe 37
  }

  it should "round-trip through toBytes/fromBytes" in {
    val state = CreatureState.testCreature1
    val bytes = state.toBytes
    val restored = CreatureState.fromBytes(bytes)

    restored.stats should contain theSameElementsInOrderAs state.stats
    restored.fatigue shouldBe state.fatigue
    restored.sharpness shouldBe state.sharpness
    restored.baseBudget shouldBe state.baseBudget
    restored.lastActionHeight shouldBe state.lastActionHeight
    restored.actionsToday shouldBe state.actionsToday
    restored.bonusActions shouldBe state.bonusActions
    restored.dayStartHeight shouldBe state.dayStartHeight
    restored.treatmentEndHeight shouldBe state.treatmentEndHeight
    restored.treatmentTierId shouldBe state.treatmentTierId
  }

  it should "have correct test creature 1 values" in {
    val c1 = CreatureState.testCreature1
    c1.stats(0) shouldBe 3500
    c1.stats(1) shouldBe 2000
    c1.stats(2) shouldBe 4100
    c1.stats(3) shouldBe 1500
    c1.stats(4) shouldBe 2800
    c1.stats(5) shouldBe 3200
    c1.stats(6) shouldBe 0
    c1.stats(7) shouldBe 0
    c1.fatigue shouldBe 2400
    c1.sharpness shouldBe 5000
    c1.baseBudget shouldBe 85
  }

  it should "produce correct byte layout" in {
    // stat[0] = 3500 = 0x0DAC (big-endian Short)
    val bytes = CreatureState.testCreature1.toBytes
    // First two bytes = stat[0] = 3500
    ((bytes(0) & 0xFF) << 8 | (bytes(1) & 0xFF)) shouldBe 3500
    // Bytes 16-17 = fatigue = 2400
    ((bytes(16) & 0xFF) << 8 | (bytes(17) & 0xFF)) shouldBe 2400
  }

  it should "support withStat modification" in {
    val original = CreatureState.testCreature1
    val modified = original.withStat(0, 4000)

    modified.stats(0) shouldBe 4000
    modified.stats(1) shouldBe original.stats(1) // unchanged
    modified.fatigue shouldBe original.fatigue     // unchanged
  }

  it should "reject wrong-length byte arrays" in {
    an[IllegalArgumentException] should be thrownBy {
      CreatureState.fromBytes(new Array[Byte](36))
    }
    an[IllegalArgumentException] should be thrownBy {
      CreatureState.fromBytes(new Array[Byte](38))
    }
  }

  "All test creatures" should "serialize to 37 bytes" in {
    CreatureState.testCreature1.toBytes.length shouldBe 37
    CreatureState.testCreature2.toBytes.length shouldBe 37
    CreatureState.testCreature3.toBytes.length shouldBe 37
  }

  they should "have distinct byte representations" in {
    val b1 = Hex.toHexString(CreatureState.testCreature1.toBytes)
    val b2 = Hex.toHexString(CreatureState.testCreature2.toBytes)
    val b3 = Hex.toHexString(CreatureState.testCreature3.toBytes)

    b1 should not equal b2
    b2 should not equal b3
    b1 should not equal b3
  }
}
