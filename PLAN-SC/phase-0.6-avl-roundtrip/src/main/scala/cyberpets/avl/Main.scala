package cyberpets.avl

/**
 * Phase 0.6 — AVL Tree Proof Round-Trip
 *
 * Usage:
 *   sbt run
 *
 * Prerequisites:
 *   1. Copy .env.example to .env and fill in your values
 *   2. Ensure Ergo node is running and synced at the configured URL
 *   3. Wallet must have at least 0.05 ERG for test transactions
 */
object Main extends App {
  println()
  println("╔══════════════════════════════════════════════════════════╗")
  println("║  Phase 0.6 — AVL Tree Proof Round-Trip (Mainnet)       ║")
  println("╚══════════════════════════════════════════════════════════╝")
  println()

  try {
    Config.load()
    println(s"Node URL:    ${Config.nodeUrl}")
    println(s"Network:     ${Config.networkType}")
    println(s"Plasma DB:   ${Config.plasmaDbPath}")
    println(s"Min box val: ${Config.minBoxValue} nanoERG (${Config.minBoxValue / 1e9} ERG)")
    println()

    val report = TestHarness.runAll()
    report.print()

  } catch {
    case e: RuntimeException if e.getMessage.contains("Missing config") =>
      println(s"[CONFIG ERROR] ${e.getMessage}")
      println("Copy .env.example to .env and fill in your node URL, API key, and mnemonic.")

    case e: Exception =>
      println(s"[ERROR] ${e.getClass.getSimpleName}: ${e.getMessage}")
      e.printStackTrace()
  }
}
