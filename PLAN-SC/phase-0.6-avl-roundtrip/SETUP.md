# Phase 0.6 — Setup Guide (ELI5)

Step-by-step instructions for running the AVL tree proof round-trip on your Ubuntu box with an Ergo mainnet node.

---

## Prerequisites

You already have:
- Ubuntu with Ergo node running at `localhost:9053` (mainnet, v6.1.2)
- Java 11+ installed (the node runs on it)
- SBT installed from Phase 0.5 work

If SBT is not yet installed:
```bash
# Install SBT
echo "deb https://repo.scala-sbt.org/scalasbt/debian all main" | sudo tee /etc/apt/sources.list.d/sbt.list
curl -sL "https://keyserver.ubuntu.com/pks/lookup?op=get&search=0x99E82A75642AC823" | sudo apt-key add
sudo apt-get update
sudo apt-get install sbt
```

---

## Step 1: Clone / Copy the Project

```bash
# Create project directory
mkdir -p ~/ergo-dev/phase-0.6-avl-roundtrip
cd ~/ergo-dev/phase-0.6-avl-roundtrip

# Copy all project files here (from the zip or however you transfer them)
# You should see:
#   build.sbt
#   project/build.properties
#   src/main/scala/cyberpets/avl/*.scala
#   src/main/resources/state_box.es
#   .env.example
#   lib/   (empty for now)
```

---

## Step 2: Get the Plasma-Toolkit JAR

Cheese (K-Singh) is providing a 6.0-compatible jar. Once you have it:

```bash
cd ~/ergo-dev/phase-0.6-avl-roundtrip
mkdir -p lib

# Place the jar cheese gives you into lib/
cp /path/to/plasma-toolkit_2.12-X.X.X.jar lib/
```

**If you need to test before the 6.0 jar arrives**, the v1.0.4 release works with appkit 5.x:

```bash
# From GitHub releases page (browser):
#   Go to: https://github.com/K-Singh/Plasma-Toolkit/releases/tag/v1.0.4
#   Download the jar → place in lib/
```

If the GitHub release only has source code:

```bash
cd /tmp
git clone https://github.com/K-Singh/Plasma-Toolkit.git
cd Plasma-Toolkit
sbt package
cp target/scala-2.12/plasma-toolkit_2.12-*.jar \
   ~/ergo-dev/phase-0.6-avl-roundtrip/lib/
```

---

## Step 3: Configure .env

```bash
cd ~/ergo-dev/phase-0.6-avl-roundtrip
cp .env.example .env
nano .env
```

Fill in:
```
ERGO_NODE_URL=http://localhost:9053
ERGO_NODE_API_KEY=<your node API key from ergo.conf>
ERGO_WALLET_MNEMONIC=<your 15-word mnemonic>
ERGO_NETWORK=mainnet
PLASMA_DB_PATH=./plasma-db
MIN_BOX_VALUE=1000000
```

**Finding your node API key:**
```bash
grep "apiKeyHash" ~/.ergo/ergo.conf
# Or wherever your ergo.conf lives
# The API key is the plain-text key you use, not the hash
```

**Security:** The `.env` file contains your mnemonic. Do NOT commit it to git.

```bash
echo ".env" >> .gitignore
echo "plasma-db/" >> .gitignore
```

---

## Step 4: Ensure Wallet Has Funds

The test needs ~0.05 ERG (5 transactions × ~0.01 ERG each). Verify your wallet has funds:

```bash
curl -s http://localhost:9053/wallet/balances \
  -H "api_key: YOUR_API_KEY" | python3 -m json.tool
```

Or check your address on the explorer.

---

## Step 5: Compile and Run

```bash
cd ~/ergo-dev/phase-0.6-avl-roundtrip

# First compile — this downloads dependencies (takes a few minutes first time)
sbt compile

# Run the test harness
sbt run
```

The test harness will:
1. Create an initial State Box with empty AVL tree (~2 min wait)
2. Insert creature 1 → verify digest (~2 min wait)
3. Lookup creature 1 → verify 37 bytes match (instant, off-chain)
4. Update creature 1 stat[0] → verify (~2 min wait)
5. Batch insert creatures 2 + 3 → verify (~2 min wait)
6. Print cost report

**Total time:** ~10-12 minutes (mostly waiting for block confirmations).

---

## Troubleshooting

**"Missing config" error:**
→ Check your `.env` file. All required fields must be present.

**"Connection refused" on node URL:**
→ Is your Ergo node running? Check with `curl http://localhost:9053/info`

**"Insufficient balance":**
→ Send at least 0.05 ERG to the wallet address shown in the output.

**State box not found after TX:**
→ Block times vary. Try increasing the wait time in `TestHarness.scala` (the `Thread.sleep` calls).

**Compilation errors with Plasma jar:**
→ Version mismatch between Plasma-Toolkit and appkit. The v1.0.4 jar targets appkit 5.x.
  Once cheese provides the 6.0 jar, use that instead. If you get class-not-found errors:
  1. Check the jar is actually in `lib/` and ends in `.jar`
  2. Run `sbt clean compile` to force recompilation
  3. If the jar was built for a different Scala version (2.13 vs 2.12), it won't work — must match

**"Script validation failed" on TX submission:**
→ The AVL proof doesn't match. This could mean:
  - The PlasmaMap state diverged from the on-chain state
  - The entries format doesn't match what the contract expects
  - Check the console output for digest values before/after

---

## What's Next

After this test passes, the results feed into Phase 0.7+ where the Training Contract builds on top of this proven AVL tree mechanism. The key outputs are:
- Confirmed proof sizes (bytes)
- Confirmed operation costs (from node logs)
- Confidence that PlasmaMap ↔ ErgoScript AvlTree interop works
