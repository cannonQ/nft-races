package cyberpets.avl

import work.lithos.plasma.ByteConversion

/**
 * ByteConversion instances for PlasmaMap types.
 *
 * Key type: Array[Byte] (raw bytes — PlasmaMap will blake2b256 hash them internally)
 *   - For production: pass raw 32-byte tokenId → stored key = blake2b256(tokenId)
 *   - For testing: pass "test-creature-001".getBytes → stored key = blake2b256(those bytes)
 *
 * Value type: CreatureState (37 bytes, fixed length)
 */
object Conversions {

  /** Identity conversion for raw byte array keys */
  implicit val bytesKeyConversion: ByteConversion[Array[Byte]] =
    new ByteConversion[Array[Byte]] {
      override def convertToBytes(t: Array[Byte]): Array[Byte] = t
      override def convertFromBytes(bytes: Array[Byte]): Array[Byte] = bytes
    }

  /** CreatureState ↔ 37 bytes */
  implicit val creatureStateConversion: ByteConversion[CreatureState] =
    new ByteConversion[CreatureState] {
      override def convertToBytes(t: CreatureState): Array[Byte] = t.toBytes
      override def convertFromBytes(bytes: Array[Byte]): CreatureState =
        CreatureState.fromBytes(bytes)
    }
}
