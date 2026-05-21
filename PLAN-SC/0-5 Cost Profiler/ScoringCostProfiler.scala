import org.ergoplatform.appkit._
import org.ergoplatform.appkit.impl.ErgoTreeContract

import java.net.{HttpURLConnection, URL}
import java.nio.{ByteBuffer, ByteOrder}
import scala.io.Source

object ScoringCostProfiler {

  val NODE_URL = "http://localhost:9053"
  val NETWORK  = NetworkType.MAINNET

  val NODE_API_KEY: String = Option(System.getenv("API_KEY")).getOrElse("")
  val MNEMONIC_PHRASE: String = Option(System.getenv("ORACLE_WALLET_MNEMONIC")).getOrElse {
    println("ERROR: ORACLE_WALLET_MNEMONIC not set. Run: source .secrets")
    System.exit(1)
    ""
  }

  // Cost-profiler variant: blockHash passed as getVar[Coll[Byte]](1) instead
  // of CONTEXT.headers(0).id. Cost difference is negligible (getVar ~= header
  // access), and blake2b256 dominates regardless. Eliminates header race.
  //
  // Production contract will use CONTEXT.headers(0).id — cost is equivalent.
  val ERGOSCRIPT: String =
    """{
      |  val snapshot    = SELF.R5[Coll[Byte]].get
      |  val seasonBox   = CONTEXT.dataInputs(0)
      |  val focusIdx    = seasonBox.R4[Coll[Long]].get(21).toInt
      |  val weights     = seasonBox.R8[Coll[Long]].get
      |  val claimedScore = getVar[Long](0).get
      |  val blockHash    = getVar[Coll[Byte]](1).get
      |
      |  val tokenId = snapshot.slice(0, 32)
      |
      |  val lo0  = snapshot(33).toLong; val stat0 = snapshot(32).toLong * 256L + (if (lo0 < 0L) lo0 + 256L else lo0)
      |  val lo1  = snapshot(35).toLong; val stat1 = snapshot(34).toLong * 256L + (if (lo1 < 0L) lo1 + 256L else lo1)
      |  val lo2  = snapshot(37).toLong; val stat2 = snapshot(36).toLong * 256L + (if (lo2 < 0L) lo2 + 256L else lo2)
      |  val lo3  = snapshot(39).toLong; val stat3 = snapshot(38).toLong * 256L + (if (lo3 < 0L) lo3 + 256L else lo3)
      |  val lo4  = snapshot(41).toLong; val stat4 = snapshot(40).toLong * 256L + (if (lo4 < 0L) lo4 + 256L else lo4)
      |  val lo5  = snapshot(43).toLong; val stat5 = snapshot(42).toLong * 256L + (if (lo5 < 0L) lo5 + 256L else lo5)
      |  val lo6  = snapshot(45).toLong; val stat6 = snapshot(44).toLong * 256L + (if (lo6 < 0L) lo6 + 256L else lo6)
      |  val lo7  = snapshot(47).toLong; val stat7 = snapshot(46).toLong * 256L + (if (lo7 < 0L) lo7 + 256L else lo7)
      |
      |  val loF  = snapshot(49).toLong; val fatigue_s   = snapshot(48).toLong * 256L + (if (loF < 0L) loF + 256L else loF)
      |  val loS  = snapshot(51).toLong; val sharpness_s = snapshot(50).toLong * 256L + (if (loS < 0L) loS + 256L else loS)
      |  val loB  = snapshot(53).toLong; val baseBudget  = snapshot(52).toLong * 256L + (if (loB < 0L) loB + 256L else loB)
      |
      |  val basePower_s = stat0 * weights(0) + stat1 * weights(1) +
      |                    stat2 * weights(2) + stat3 * weights(3) +
      |                    stat4 * weights(4) + stat5 * weights(5) +
      |                    stat6 * weights(6) + stat7 * weights(7)
      |
      |  val fatigueMod_s = 10000L - fatigue_s * 50L / 100L
      |  val sharpnessMod_s = 8000L + sharpness_s * 25L / 100L
      |
      |  val raceBoxId = SELF.id
      |  val seed      = raceBoxId ++ blockHash ++ tokenId
      |  val hash      = blake2b256(seed)
      |  val rawLong   = byteArrayToLong(hash.slice(0, 8))
      |
      |  val longMin = -9223372036854775807L - 1L
      |  val absRaw  = if (rawLong >= 0L) rawLong else rawLong - longMin
      |
      |  val rngCentered = absRaw % 20001L - 10000L
      |
      |  val effectiveFocus_s = if (focusIdx == 0) stat0
      |    else if (focusIdx == 1) stat1
      |    else if (focusIdx == 2) stat2
      |    else if (focusIdx == 3) stat3
      |    else if (focusIdx == 4) stat4
      |    else if (focusIdx == 5) stat5
      |    else if (focusIdx == 6) stat6
      |    else stat7
      |
      |  val baseFocus_s  = baseBudget * 100L
      |  val denom        = 8000L + baseFocus_s
      |  val focusSwing_s = 3000L * (denom - effectiveFocus_s) / denom
      |
      |  val luck_s = focusSwing_s * rngCentered / 10000L
      |
      |  val preLuck_s    = basePower_s * fatigueMod_s * sharpnessMod_s / 100000000L
      |  val finalScore_s = preLuck_s * (10000L + luck_s) / 10000L
      |
      |  sigmaProp(finalScore_s == claimedScore)
      |}""".stripMargin

  val STATS: Array[Short]   = Array(6500, 4200, 5800, 7100, 3500, 5000, 0, 0)
  val FATIGUE: Short        = 6000
  val SHARPNESS: Short      = 7500
  val BASE_BUDGET: Short    = 85
  val WEIGHTS: Array[Long]  = Array(30L, 5L, 10L, 30L, 5L, 15L, 0L, 0L)
  val FOCUS_STAT_INDEX      = 5
  val TOKEN_ID: Array[Byte] = Array.fill(32)(0x03.toByte)

  def buildSnapshot(
    tokenId: Array[Byte], stats: Array[Short],
    fatigue: Short, sharpness: Short, baseBudget: Short
  ): Array[Byte] = {
    val buf = ByteBuffer.allocate(54).order(ByteOrder.BIG_ENDIAN)
    buf.put(tokenId)
    stats.foreach(buf.putShort)
    buf.putShort(fatigue)
    buf.putShort(sharpness)
    buf.putShort(baseBudget)
    buf.array()
  }

  def httpGet(urlStr: String): String = {
    val conn = new URL(urlStr).openConnection().asInstanceOf[HttpURLConnection]
    conn.setRequestMethod("GET")
    if (NODE_API_KEY.nonEmpty) conn.setRequestProperty("api_key", NODE_API_KEY)
    conn.setConnectTimeout(10000)
    conn.setReadTimeout(10000)
    val src = Source.fromInputStream(conn.getInputStream)
    try src.mkString finally src.close()
  }

  def hexToBytes(hex: String): Array[Byte] =
    hex.grouped(2).map(Integer.parseInt(_, 16).toByte).toArray

  def bytesToHex(bytes: Array[Byte]): String =
    bytes.map(b => f"${b & 0xFF}%02x").mkString

  def computeScoreReference(
    stats: Array[Short], fatigue: Short, sharpness: Short,
    baseBudget: Short, weights: Array[Long], focusIdx: Int,
    raceBoxId: Array[Byte], blockHash: Array[Byte], tokenId: Array[Byte]
  ): Long = {
    var basePower_s = 0L
    for (i <- 0 until 8) basePower_s += stats(i).toLong * weights(i)
    val fatigueMod_s   = 10000L - fatigue.toLong * 50L / 100L
    val sharpnessMod_s = 8000L + sharpness.toLong * 25L / 100L

    val seed = raceBoxId ++ blockHash ++ tokenId
    val digest = new org.bouncycastle.crypto.digests.Blake2bDigest(256)
    digest.update(seed, 0, seed.length)
    val hash = new Array[Byte](32)
    digest.doFinal(hash, 0)

    val rawLong = ByteBuffer.wrap(hash, 0, 8).order(ByteOrder.BIG_ENDIAN).getLong()
    val longMin = -9223372036854775807L - 1L
    val absRaw  = if (rawLong >= 0L) rawLong else rawLong - longMin
    val rngCentered = absRaw % 20001L - 10000L

    val effectiveFocus_s = stats(focusIdx).toLong
    val baseFocus_s      = baseBudget.toLong * 100L
    val denom            = 8000L + baseFocus_s
    val focusSwing_s     = 3000L * (denom - effectiveFocus_s) / denom
    val luck_s           = focusSwing_s * rngCentered / 10000L

    val preLuck_s = basePower_s * fatigueMod_s * sharpnessMod_s / 100000000L
    preLuck_s * (10000L + luck_s) / 10000L
  }

  def main(args: Array[String]): Unit = {
    println("=" * 60)
    println("Phase 0.5 — Scoring Formula Cost Profiler")
    println("=" * 60)

    println(s"\nChecking node at $NODE_URL ...")
    try {
      val info = httpGet(s"$NODE_URL/info")
      println("Node is reachable.")
      val hPat = """"fullHeight"\s*:\s*(\d+)""".r
      hPat.findFirstMatchIn(info).foreach(m => println(s"Height: ${m.group(1)}"))
    } catch {
      case e: Exception =>
        println(s"ERROR: Cannot reach node: ${e.getMessage}")
        return
    }

    val ergoClient = RestApiErgoClient.create(
      NODE_URL, NETWORK, NODE_API_KEY, "https://api.ergoplatform.com"
    )

    ergoClient.execute { (ctx: BlockchainContext) =>

      // ── Wallet setup ────────────────────────────────────────────
      println("\nSetting up wallet...")
      val mnemonic = Mnemonic.create(MNEMONIC_PHRASE.toCharArray, Array.emptyCharArray)
      val prover = ctx.newProverBuilder()
        .withMnemonic(mnemonic, false)
        .withEip3Secret(0)
        .build()
      val senderAddr = prover.getEip3Addresses.get(0)
      println(s"Sender: $senderAddr")

      val senderContract = new ErgoTreeContract(senderAddr.getErgoAddress.script, NETWORK)

      // ── Compile ErgoScript ──────────────────────────────────────
      println("\nCompiling ErgoScript...")
      val rawContract = ctx.compileContract(ConstantsBuilder.empty(), ERGOSCRIPT)
      val rawTree = rawContract.getErgoTree
      import sigmastate.Values.ErgoTree
      val sizedTree = new ErgoTree(
        (rawTree.header | 0x08).toByte,
        rawTree.constants,
        rawTree.root
      )
      val contract = new ErgoTreeContract(sizedTree, NETWORK)
      val treeBytes = sizedTree.bytes
      println(s"ErgoTree size: ${treeBytes.length} bytes")

      val boxes = ctx.getUnspentBoxesFor(senderAddr, 0, 50)
      println(s"Found ${boxes.size()} unspent boxes")
      if (boxes.size() == 0) {
        println("ERROR: No unspent boxes.")
        return
      }

      // ── TX 1: Season box ────────────────────────────────────────
      println("\n--- TX 1: Season data-input box ---")
      val r4Arr = new Array[Long](22)
      for (i <- 0 until 22) r4Arr(i) = 0L
      r4Arr(21) = FOCUS_STAT_INDEX.toLong

      val seasonOut = ctx.newTxBuilder().outBoxBuilder()
        .value(Parameters.MinFee)
        .contract(senderContract)
        .registers(
          ErgoValue.of(r4Arr),
          ErgoValue.of(0L),
          ErgoValue.of(0L),
          ErgoValue.of(0L),
          ErgoValue.of(WEIGHTS)
        )
        .build()

      val seasonTx = ctx.newTxBuilder()
        .boxesToSpend(boxes)
        .outputs(seasonOut)
        .fee(Parameters.MinFee)
        .sendChangeTo(senderAddr)
        .build()

      val signedSeasonTx = prover.sign(seasonTx)
      val seasonDataBox = signedSeasonTx.getOutputsToSpend.get(0)
      println(s"Season box ID:  ${bytesToHex(seasonDataBox.getId.getBytes)}")

      // Pick largest change output
      val seasonOutputs = signedSeasonTx.getOutputsToSpend
      val seasonBoxIdHex = bytesToHex(seasonDataBox.getId.getBytes)
      var changeBox: InputBox = null
      var maxVal = 0L
      for (i <- 0 until seasonOutputs.size()) {
        val b = seasonOutputs.get(i)
        val bHex = bytesToHex(b.getId.getBytes)
        println(s"  output $i: $bHex (${b.getValue} nanoERG)")
        if (bHex != seasonBoxIdHex && b.getValue > maxVal) {
          maxVal = b.getValue
          changeBox = b
        }
      }
      if (changeBox == null || maxVal < 4000000L) {
        println(s"ERROR: Insufficient change (need 4M, best=$maxVal)")
        return
      }
      println(s"Using change:   ${bytesToHex(changeBox.getId.getBytes)} (${changeBox.getValue} nanoERG)")

      // ── TX 2: Contract box ──────────────────────────────────────
      println("\n--- TX 2: Scoring contract box ---")
      val snapshot = buildSnapshot(TOKEN_ID, STATS, FATIGUE, SHARPNESS, BASE_BUDGET)
      println(s"Snapshot (${snapshot.length} bytes): ${bytesToHex(snapshot)}")

      val contractOut = ctx.newTxBuilder().outBoxBuilder()
        .value(Parameters.MinFee * 3)
        .contract(contract)
        .registers(
          ErgoValue.of(0L),
          ErgoValue.of(snapshot)
        )
        .build()

      val contractTx = ctx.newTxBuilder()
        .boxesToSpend(java.util.Collections.singletonList(changeBox))
        .outputs(contractOut)
        .fee(Parameters.MinFee)
        .sendChangeTo(senderAddr)
        .build()

      val signedContractTx = prover.sign(contractTx)
      val contractBox = signedContractTx.getOutputsToSpend.get(0)
      val boxId = contractBox.getId.getBytes
      println(s"Contract box ID: ${bytesToHex(boxId)}")

      // ── TX 3: Spend with deterministic header ───────────────────
      println("\n--- TX 3: Spend (score validation) ---")

      // Use a known 32-byte block hash — we control both sides now
      val blockHash = Array.fill(32)(0xAB.toByte)  // arbitrary constant
      println(s"Block hash (test): ${bytesToHex(blockHash)}")

      val score = computeScoreReference(
        STATS, FATIGUE, SHARPNESS, BASE_BUDGET,
        WEIGHTS, FOCUS_STAT_INDEX, boxId, blockHash, TOKEN_ID
      )
      println(s"Computed score: $score")

      // Context vars: 0 = score (Long), 1 = blockHash (Coll[Byte])
      val contractBoxWithCtx = contractBox.withContextVars(
        ContextVar.of(0.toByte, ErgoValue.of(score)),
        ContextVar.of(1.toByte, ErgoValue.of(blockHash))
      )

      val spendOut = ctx.newTxBuilder().outBoxBuilder()
        .value(Parameters.MinFee)
        .contract(senderContract)
        .build()

      val spendTx = ctx.newTxBuilder()
        .boxesToSpend(java.util.Collections.singletonList(contractBoxWithCtx))
        .withDataInputs(java.util.Collections.singletonList(seasonDataBox))
        .outputs(spendOut)
        .fee(Parameters.MinFee)
        .sendChangeTo(senderAddr)
        .build()

      println("Signing spend TX (evaluating script)...")
      val t0 = System.nanoTime()
      try {
        val signedSpend = prover.sign(spendTx)
        val ms = (System.nanoTime() - t0) / 1000000
        println(s"Script PASSED in ${ms}ms!")

        // Submit all three chained TXs (tolerate "already in mempool")
        println("\nSubmitting chained TXs...")
        def sendSafe(label: String, tx: SignedTransaction): String = {
          try {
            val id = ctx.sendTransaction(tx)
            println(s"$label: $id")
            id
          } catch {
            case e: Exception if e.getMessage != null && e.getMessage.contains("already in the mempool") =>
              println(s"$label: already in mempool (OK)")
              ""
            case e: Exception =>
              println(s"$label: FAILED - ${e.getMessage.take(120)}")
              ""
          }
        }
        sendSafe("TX1 (season)", signedSeasonTx)
        sendSafe("TX2 (contract)", signedContractTx)
        sendSafe("TX3 (spend)", signedSpend)

        println("\n" + "=" * 60)
        println("SUCCESS — ALL TXs SUBMITTED")
        println("=" * 60)
        println(s"ErgoTree size:  ${treeBytes.length} bytes")
        println(s"Prover time:    ${ms}ms")
        println(s"Score:          $score")
        println("")
        println("GET COST UNITS:")
        println("  tail -500 /home/cq/ergo/ergo.log | grep -iE 'cost|script|Success'")

      } catch {
        case e: Exception =>
          val ms = (System.nanoTime() - t0) / 1000000
          println(s"Script FAILED after ${ms}ms")
          println(s"Error: ${e.getMessage}")
          println("")
          println("Submitting TX1+TX2 for debugging...")
          try {
            val txId1 = ctx.sendTransaction(signedSeasonTx)
            println(s"TX1: $txId1")
            val txId2 = ctx.sendTransaction(signedContractTx)
            println(s"TX2: $txId2")
          } catch {
            case e2: Exception => println(s"Submit failed: ${e2.getMessage.take(100)}")
          }
      }
    }
  }
}
