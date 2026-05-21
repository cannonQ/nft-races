package cyberpets.avl

import org.ergoplatform.appkit._
import org.ergoplatform.appkit.impl.ErgoTreeContract

import scala.collection.JavaConverters._

/**
 * Builds and submits transactions for AVL tree operations on mainnet.
 *
 * Entries (key-value pairs) are passed via context extension variables,
 * avoiding the need to construct complex Coll[(Coll[Byte], Coll[Byte])] in Scala.
 *
 * Context var layout:
 *   var 0: Coll[Byte]  — AVL proof
 *   var 1: Int          — opType (0=insert, 1=update)
 *   var 2: Coll[Byte]  — key1 (32 bytes)
 *   var 3: Coll[Byte]  — value1 (37 bytes)
 *   var 4: Coll[Byte]  — key2 (for batch, or empty)
 *   var 5: Coll[Byte]  — value2 (for batch, or empty)
 */
object TxBuilder {

  private def contractSource: String = {
    val is = getClass.getResourceAsStream("/state_box.es")
    val src = scala.io.Source.fromInputStream(is)
    try src.mkString finally src.close()
  }

  private def buildProver(ctx: BlockchainContext): ErgoProver = {
    val mnemonic = Mnemonic.create(
      Config.mnemonic.toCharArray,
      Array.emptyCharArray
    )
    ctx.newProverBuilder()
      .withMnemonic(mnemonic, false)
      .withEip3Secret(0)
      .build()
  }

  def compileContract(ctx: BlockchainContext): ErgoContract = {
    ctx.compileContract(ConstantsBuilder.empty(), contractSource)
  }

  /**
   * Create the initial State Box with an empty AVL tree.
   */
  def createStateBox(
    ctx: BlockchainContext,
    ownerAddress: Address,
    plasmaService: PlasmaService,
    fundingBoxes: java.util.List[InputBox],
    changeAddress: Address
  ): (SignedTransaction, String) = {

    val contract = compileContract(ctx)
    val prover = buildProver(ctx)
    val ownerPk = ownerAddress.getPublicKey

    val stateBox = ctx.newTxBuilder().outBoxBuilder()
      .value(Config.minBoxValue * 10)
      .contract(contract)
      .registers(
        ErgoValue.of(ownerPk),
        plasmaService.ergoValue
      )
      .build()

    val tx = ctx.newTxBuilder()
      .boxesToSpend(fundingBoxes)
      .outputs(stateBox)
      .fee(Parameters.MinFee)
      .sendChangeTo(changeAddress)
      .build()

    val signed = prover.sign(tx)
    val stateBoxId = signed.getOutputsToSpend.get(0).getId.toString
    (signed, stateBoxId)
  }

  /**
   * Build an INSERT or UPDATE transaction.
   *
   * Uses input box's ErgoTree for output to guarantee selfReplicating.
   * Requires feeBox to cover miner fee (state box value alone is insufficient).
   */
  def buildModifyTx(
    ctx: BlockchainContext,
    stateBox: InputBox,
    plasmaService: PlasmaService,
    proof: work.lithos.plasma.collections.Proof,
    entries: Seq[(Array[Byte], Array[Byte])],
    opType: Int,  // 0=insert, 1=update
    changeAddress: Address,
    feeBox: Option[InputBox] = None
  ): SignedTransaction = {

    val prover = buildProver(ctx)
    val ownerPk = stateBox.getRegisters.get(0) // R4: SigmaProp

    // Use input box's ErgoTree to guarantee selfReplicating
    val inputErgoTree = stateBox.getErgoTree
    val replicatedContract = new ErgoTreeContract(inputErgoTree, NetworkType.MAINNET)

    val outputBox = ctx.newTxBuilder().outBoxBuilder()
      .value(stateBox.getValue)
      .contract(replicatedContract)
      .registers(
        ownerPk,
        plasmaService.ergoValue  // R5: new AvlTree digest
      )
      .build()

    // Build context vars: proof + opType + key/value pairs
    val ctxVars = new java.util.ArrayList[ContextVar]()
    ctxVars.add(ContextVar.of(0.toByte, proof.ergoValue))       // proof
    ctxVars.add(ContextVar.of(1.toByte, ErgoValue.of(opType)))  // opType

    entries.zipWithIndex.foreach { case ((key, value), idx) =>
      ctxVars.add(ContextVar.of((2 + idx * 2).toByte, ErgoValue.of(key)))
      ctxVars.add(ContextVar.of((3 + idx * 2).toByte, ErgoValue.of(value)))
    }

    val stateBoxWithCtx = stateBox.withContextVars(ctxVars.asScala: _*)

    // State box alone can't cover fee — need a funding box
    val inputs = new java.util.ArrayList[InputBox]()
    inputs.add(stateBoxWithCtx)
    feeBox.foreach(inputs.add)

    val tx = ctx.newTxBuilder()
      .boxesToSpend(inputs)
      .outputs(outputBox)
      .fee(Parameters.MinFee)
      .sendChangeTo(changeAddress)
      .build()

    prover.sign(tx)
  }

  def submit(ctx: BlockchainContext, signedTx: SignedTransaction): String = {
    try {
      ctx.sendTransaction(signedTx)
    } catch {
      case e: Exception if e.getMessage.contains("already in the mempool") =>
        println(s"  TX already in mempool (OK)")
        ""
    }
  }
}
