package cyberpets.avl

import org.ergoplatform.appkit._
import org.bouncycastle.util.encoders.Hex

import scala.collection.JavaConverters._

object TestHarness {

  import scorex.crypto.hash.Blake2b256

  // Keys must be 32 bytes to match AVL tree keyLength
  val key1: Array[Byte] = Blake2b256.hash("test-creature-001".getBytes("UTF-8"))
  val key2: Array[Byte] = Blake2b256.hash("test-creature-002".getBytes("UTF-8"))
  val key3: Array[Byte] = Blake2b256.hash("test-creature-003".getBytes("UTF-8"))

  /** Find the largest non-state-box output (for change/fee chaining). */
  private def findChangeBox(signedTx: SignedTransaction): InputBox = {
    val outputs = signedTx.getOutputsToSpend
    var changeBox: InputBox = null
    var maxVal = 0L
    for (i <- 0 until outputs.size()) {
      val b = outputs.get(i)
      if (i != 0 && b.getValue > maxVal) {
        maxVal = b.getValue
        changeBox = b
      }
    }
    changeBox
  }

  def runAll(): CostReport = {
    Config.load()

    val networkType = if (Config.networkType == "mainnet")
      NetworkType.MAINNET else NetworkType.TESTNET

    val ergoClient = RestApiErgoClient.create(
      Config.nodeUrl,
      networkType,
      Config.nodeApiKey,
      "https://api.ergoplatform.com"
    )

    val plasmaService = new PlasmaService()
    val report = new CostReport()

    ergoClient.execute { ctx: BlockchainContext =>

      val prover = ctx.newProverBuilder()
        .withMnemonic(
          Mnemonic.create(Config.mnemonic.toCharArray, Array.emptyCharArray),
          false
        )
        .withEip3Secret(0)
        .build()

      val ownerAddress = prover.getEip3Addresses.get(0)
      println(s"Owner address: $ownerAddress")
      println()

      // ============================================
      // Step 0: Create initial State Box
      // ============================================
      println("=" * 60)
      println("STEP 0: Create initial State Box (empty AVL tree)")
      println("=" * 60)

      val walletBoxes = ctx.getUnspentBoxesFor(ownerAddress, 0, 50)
      println(s"  Found ${walletBoxes.size()} unspent boxes")
      val totalNano = walletBoxes.asScala.map(_.getValue).sum
      println(s"  Balance: ${totalNano / 1e9} ERG")

      if (totalNano < Config.minBoxValue * 20) {
        throw new RuntimeException(s"Need at least ${Config.minBoxValue * 20 / 1e9} ERG")
      }

      val (createTx, stateBoxId) = TxBuilder.createStateBox(
        ctx, ownerAddress, plasmaService, walletBoxes, ownerAddress
      )
      val createTxId = TxBuilder.submit(ctx, createTx)
      println(s"  Create TX: $createTxId")
      println(s"  State Box: $stateBoxId")

      val stateBox1 = createTx.getOutputsToSpend.get(0)
      val changeBox1 = findChangeBox(createTx)
      println(s"  Chaining state box: ${stateBox1.getId} (${stateBox1.getValue / 1e9} ERG)")
      println(s"  Change box: ${changeBox1.getId} (${changeBox1.getValue / 1e9} ERG)")

      try {
        // ============================================
        // Test 1: Insert creature 1
        // ============================================
        println()
        println("=" * 60)
        println("TEST 1: Insert creature 1")
        println("=" * 60)

        val creature1 = CreatureState.testCreature1
        println(s"  Creature bytes (${creature1.toBytes.length}): ${Hex.toHexString(creature1.toBytes)}")

        val insertResult = plasmaService.insert(key1, creature1)
        println(s"  Proof generated, entries: ${insertResult.entries.size}")

        val insertTx = TxBuilder.buildModifyTx(
          ctx, stateBox1, plasmaService,
          insertResult.proof, insertResult.entries,
          opType = 0, ownerAddress, feeBox = Some(changeBox1)
        )
        val insertTxId = TxBuilder.submit(ctx, insertTx)
        println(s"  Insert TX: $insertTxId")
        report.insertTxId = insertTxId

        val stateBox2 = insertTx.getOutputsToSpend.get(0)
        val changeBox2 = findChangeBox(insertTx)
        println(s"  Chaining state box: ${stateBox2.getId}")

        // ============================================
        // Test 2: Lookup creature 1 (off-chain)
        // ============================================
        println()
        println("=" * 60)
        println("TEST 2: Lookup creature 1 (off-chain)")
        println("=" * 60)

        val lookupResult = plasmaService.lookup(key1)
        lookupResult.values.headOption.flatten match {
          case Some(retrieved) =>
            val match37 = java.util.Arrays.equals(creature1.toBytes, retrieved.toBytes)
            println(s"  37-byte match: $match37")
            println(s"  stat[0]=${retrieved.stats(0)} (expect 3500)")
            println(s"  fatigue=${retrieved.fatigue} (expect 2400)")
            report.lookupMatch = match37
          case None =>
            println("  [ERROR] Lookup returned None")
            report.lookupMatch = false
        }

        // ============================================
        // Test 3: Update creature 1
        // ============================================
        println()
        println("=" * 60)
        println("TEST 3: Update stat[0] 3500 → 4000")
        println("=" * 60)

        val updatedCreature = creature1.withStat(0, 4000)
        val updateResult = plasmaService.update(key1, updatedCreature)

        val updateTx = TxBuilder.buildModifyTx(
          ctx, stateBox2, plasmaService,
          updateResult.proof, updateResult.entries,
          opType = 1, ownerAddress, feeBox = Some(changeBox2)
        )
        val updateTxId = TxBuilder.submit(ctx, updateTx)
        println(s"  Update TX: $updateTxId")
        report.updateTxId = updateTxId

        val stateBox3 = updateTx.getOutputsToSpend.get(0)
        val changeBox3 = findChangeBox(updateTx)
        println(s"  Chaining state box: ${stateBox3.getId}")

        // Verify update
        val verifyLookup = plasmaService.lookup(key1)
        verifyLookup.values.headOption.flatten match {
          case Some(v) =>
            println(s"  Post-update stat[0]=${v.stats(0)} (expect 4000)")
            println(s"  stat[1]=${v.stats(1)} (expect 2000, unchanged)")
            report.updateVerified = (v.stats(0) == 4000) && (v.stats(1) == 2000)
          case None =>
            println("  [ERROR] Post-update lookup failed")
            report.updateVerified = false
        }

        // ============================================
        // Test 4: Batch insert creatures 2 and 3
        // ============================================
        println()
        println("=" * 60)
        println("TEST 4: Batch insert creatures 2 + 3")
        println("=" * 60)

        val batchEntries = Seq(
          (key2, CreatureState.testCreature2),
          (key3, CreatureState.testCreature3)
        )
        val batchResult = plasmaService.insertBatch(batchEntries)
        println(s"  Batch entries: ${batchResult.entries.size}")

        val batchTx = TxBuilder.buildModifyTx(
          ctx, stateBox3, plasmaService,
          batchResult.proof, batchResult.entries,
          opType = 0, ownerAddress, feeBox = Some(changeBox3)
        )
        val batchTxId = TxBuilder.submit(ctx, batchTx)
        println(s"  Batch TX: $batchTxId")
        report.batchTxId = batchTxId

        // Verify batch
        val found2 = plasmaService.lookup(key2).values.headOption.flatten.isDefined
        val found3 = plasmaService.lookup(key3).values.headOption.flatten.isDefined
        println(s"  Creature 2 found: $found2")
        println(s"  Creature 3 found: $found3")
        report.batchVerified = found2 && found3

      } catch {
        case e: Exception =>
          println(s"  [ERROR] ${e.getClass.getSimpleName}: ${e.getMessage}")
          e.printStackTrace()
      }
    }

    report
  }
}

class CostReport {
  var insertTxId: String = ""
  var lookupMatch: Boolean = false
  var updateTxId: String = ""
  var updateVerified: Boolean = false
  var batchTxId: String = ""
  var batchVerified: Boolean = false

  def print(): Unit = {
    println()
    println("=" * 60)
    println("COST REPORT — Phase 0.6")
    println("=" * 60)
    println(f"  Insert:  ${if (insertTxId.nonEmpty) "✓" else "✗"}  $insertTxId")
    println(f"  Lookup:  ${if (lookupMatch) "✓ match" else "✗ mismatch"}")
    println(f"  Update:  ${if (updateVerified) "✓ verified" else "✗ failed"}  $updateTxId")
    println(f"  Batch:   ${if (batchVerified) "✓ both found" else "✗ failed"}  $batchTxId")
    println()
    val allPass = insertTxId.nonEmpty && lookupMatch && updateVerified && batchVerified
    println(s"  GO/NO-GO: ${if (allPass) "GO ✓" else "NO-GO ✗"}")
  }
}
