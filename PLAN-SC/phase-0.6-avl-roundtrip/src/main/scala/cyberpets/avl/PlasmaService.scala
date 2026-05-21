package cyberpets.avl

import work.lithos.plasma.PlasmaParameters
import work.lithos.plasma.collections.{PlasmaMap, ProvenResult, Proof}
import sigmastate.AvlTreeFlags
import org.ergoplatform.appkit.ErgoValue

class PlasmaService {
  import Conversions._

  private val plasmaMap: PlasmaMap[Array[Byte], CreatureState] =
    new PlasmaMap[Array[Byte], CreatureState](
      AvlTreeFlags.AllOperationsAllowed,
      PlasmaParameters.default
    )

  def ergoValue: ErgoValue[_] = plasmaMap.ergoValue

  def insert(rawKey: Array[Byte], state: CreatureState): InsertResult = {
    val result: ProvenResult[CreatureState] = plasmaMap.insert((rawKey, state))
    InsertResult(result.proof, Seq((rawKey, state.toBytes)))
  }

  def insertBatch(entries: Seq[(Array[Byte], CreatureState)]): InsertResult = {
    val result: ProvenResult[CreatureState] = plasmaMap.insert(entries: _*)
    val rawEntries = entries.map { case (rawKey, state) =>
      (rawKey, state.toBytes)
    }
    InsertResult(result.proof, rawEntries)
  }

  def update(rawKey: Array[Byte], newState: CreatureState): UpdateResult = {
    val result: ProvenResult[CreatureState] = plasmaMap.update((rawKey, newState))
    UpdateResult(result.proof, Seq((rawKey, newState.toBytes)))
  }

  def lookup(rawKey: Array[Byte]): LookupResult = {
    val result: ProvenResult[CreatureState] = plasmaMap.lookUp(rawKey)
    val values: Seq[Option[CreatureState]] = result.response.map { op =>
      op.tryOp.toOption.flatten
    }
    LookupResult(result.proof, values)
  }

  def lookupBatch(rawKeys: Seq[Array[Byte]]): LookupResult = {
    val result: ProvenResult[CreatureState] = plasmaMap.lookUp(rawKeys: _*)
    val values: Seq[Option[CreatureState]] = result.response.map { op =>
      op.tryOp.toOption.flatten
    }
    LookupResult(result.proof, values)
  }
}

case class InsertResult(proof: Proof, entries: Seq[(Array[Byte], Array[Byte])])
case class UpdateResult(proof: Proof, entries: Seq[(Array[Byte], Array[Byte])])
case class LookupResult(proof: Proof, values: Seq[Option[CreatureState]])
