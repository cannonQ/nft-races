# Phase 1.1 — Scala Plasma Service MVP

## Task

Extend the Phase 0.6 `phase-0.6-avl-roundtrip` project into a persistent Plasma Service with an HTTP API and pessimistic proof queue. This service is the backbone of the entire system — the frontend TX builder, Resolution Keeper bot, and (later) the Watcher Bot all depend on it for AVL tree proof generation.

The 0.6 project proved that PlasmaMap insert, update, lookup, and batch insert all work on mainnet. This phase adds: persistent storage (LevelDB), an HTTP API layer, a pessimistic queue to serialize proof requests, and restores the full AVL-verifying ErgoScript contract that was stripped in 0.6.

## Starting Point

The Phase 0.6 project is the codebase to extend. Key established patterns:

**Pinned dependencies (DO NOT CHANGE):**
```scala
("io.github.k-singh" %% "plasma-toolkit" % "1.0.3")
  .exclude("org.ethereum", "leveldbjni-all")
"org.ergoplatform" %% "ergo-appkit" % "5.0.4"

dependencyOverrides ++= Seq(
  "org.ergoplatform"     %% "ergo-appkit" % "5.0.4",
  "org.scorexfoundation" %% "scrypto"     % "2.3.0"
)
```

**plasma-toolkit v1.0.4 is incompatible** — it targets sigma 6.x. Must use v1.0.3.

**Established patterns from 0.6:**
- Keys are 32 bytes, pre-hashed: `Blake2b256.hash(tokenIdBytes)`
- PlasmaMap uses `AvlTreeFlags.AllOperationsAllowed`, `PlasmaParameters.default`
- Entries passed to contract via context vars (not registers): var 0 = proof, var 1 = opType, vars 2–5 = key/value pairs
- Self-replicating output uses `ErgoTreeContract(stateBox.getErgoTree, networkType)` — never recompile
- TX chaining works: spend output of unconfirmed TX as input to next TX
- Change box propagation: largest-non-state-output pattern
- `CreatureState.scala` handles 37-byte fixed-length serialization (already written)

**Existing files to keep/extend:**
- `CreatureState.scala` — 37-byte serialization (keep as-is)
- `Conversions.scala` — `ByteConversion[Array[Byte]]` and `ByteConversion[CreatureState]` (keep as-is)
- `Config.scala` — .env loader (extend with HTTP port, LevelDB path)
- `PlasmaService.scala` — PlasmaMap wrapper (extend with persistence, queue)
- `TxBuilder.scala` — TX building (extend with AVL-verifying contract)

**Files to remove:**
- `TestHarness.scala` — replaced by HTTP API
- `Main.scala` — replaced by HTTP server entry point

---

## Specifications

### Architecture

```
┌──────────────────────────────────────────┐
│ Scala Plasma Service                      │
│                                          │
│ ┌──────────────────────────────────────┐ │
│ │ HTTP API (Akka HTTP or http4s)       │ │
│ │                                      │ │
│ │  GET  /health                        │ │
│ │  GET  /proof/lookup/:tokenId         │ │
│ │  POST /proof/training                │ │
│ │  POST /proof/race-snapshot           │ │
│ │  POST /proof/batch-training          │ │
│ │  POST /commit                        │ │
│ │  POST /rollback                      │ │
│ │  GET  /state/digest                  │ │
│ └──────────────┬───────────────────────┘ │
│                │                          │
│ ┌──────────────▼───────────────────────┐ │
│ │ Pessimistic Queue (Mutex)            │ │
│ │                                      │ │
│ │  IDLE ──→ LOCKED ──→ PROOF_READY     │ │
│ │   ▲         │           │            │ │
│ │   │         │      ┌────┴────┐       │ │
│ │   │      timeout   │         │       │ │
│ │   │         │    commit   rollback   │ │
│ │   └─────────┘      │         │       │ │
│ │                     └────┬────┘       │ │
│ │                          │            │ │
│ │                        IDLE           │ │
│ └──────────────┬───────────────────────┘ │
│                │                          │
│ ┌──────────────▼───────────────────────┐ │
│ │ PlasmaMap (LevelDB-backed)           │ │
│ │                                      │ │
│ │  • Persistent across restarts        │ │
│ │  • ProxyPlasmaMap for safe proofs    │ │
│ │  • Commit/rollback on proxy          │ │
│ └──────────────────────────────────────┘ │
└──────────────────────────────────────────┘
```

### Creature State Schema (37 bytes — from Phase 0.6, unchanged)

| Offset | Field | Type | Scale |
|--------|-------|------|-------|
| 0–15 | stats[0–7] | 8 × Short | ×100 |
| 16–17 | fatigue | Short | ×100 |
| 18–19 | sharpness | Short | ×100 |
| 20–21 | baseBudget | Short | raw |
| 22–25 | lastActionHeight | Int | raw |
| 26 | actionsToday | Byte | raw |
| 27 | bonusActions | Byte | raw |
| 28–31 | dayStartHeight | Int | raw |
| 32–35 | treatmentEndHeight | Int | raw |
| 36 | treatmentTierId | Byte | raw |

### HTTP API Endpoints

#### `GET /health`
Returns service status and current AVL tree digest.
```json
{ "status": "ok", "queue": "idle", "digest": "abcdef...", "creatureCount": 42 }
```

#### `GET /proof/lookup/:tokenId`
Read a creature's current state from the AVL tree. Does NOT acquire the queue lock (read-only).

Request: `GET /proof/lookup/20a0dad3b7c5e...` (hex-encoded token ID)

Response:
```json
{
  "found": true,
  "tokenId": "20a0dad3b7c5e...",
  "state": {
    "stats": [3500, 2000, 4100, 1500, 2800, 3200, 0, 0],
    "fatigue": 2400,
    "sharpness": 5000,
    "baseBudget": 85,
    "lastActionHeight": 1730000,
    "actionsToday": 1,
    "bonusActions": 0,
    "dayStartHeight": 1729800,
    "treatmentEndHeight": 0,
    "treatmentTierId": 0
  },
  "proof": "base64-encoded-lookup-proof"
}
```

#### `POST /proof/training`
Generate an update proof for a single creature training action. Acquires the queue lock.

Request:
```json
{
  "tokenId": "20a0dad3b7c5e...",
  "newState": {
    "stats": [4000, 2000, 4100, 1500, 2800, 3200, 0, 0],
    "fatigue": 3600,
    "sharpness": 4500,
    "baseBudget": 85,
    "lastActionHeight": 1730032,
    "actionsToday": 2,
    "bonusActions": 0,
    "dayStartHeight": 1729800,
    "treatmentEndHeight": 0,
    "treatmentTierId": 0
  }
}
```

Response:
```json
{
  "lockId": "uuid-abc-123",
  "proof": "base64-encoded-update-proof",
  "previousDigest": "hex-digest-before",
  "newDigest": "hex-digest-after",
  "key": "base64-encoded-32-byte-key",
  "value": "base64-encoded-37-byte-value"
}
```

The caller receives the proof and builds the TX. Then calls `/commit` or `/rollback` with the `lockId`.

#### `POST /proof/race-snapshot`
Read-only snapshot for race entry. Does NOT acquire the queue lock (no state mutation).

Request:
```json
{
  "tokenId": "20a0dad3b7c5e..."
}
```

Response:
```json
{
  "tokenId": "20a0dad3b7c5e...",
  "snapshot": "base64-encoded-54-byte-snapshot",
  "proof": "base64-encoded-lookup-proof",
  "state": {
    "stats": [4000, 2000, 4100, 1500, 2800, 3200, 0, 0],
    "fatigue": 3600,
    "sharpness": 4500,
    "baseBudget": 85
  }
}
```

The 54-byte snapshot is pre-packed: `blake2b256(tokenId) [32 bytes] + stats[0-7] + fatigue + sharpness + baseBudget [11 Shorts = 22 bytes]`.

#### `POST /proof/batch-training`
Generate update proofs for multiple creatures in a single proof. Acquires the queue lock.

Request:
```json
{
  "entries": [
    { "tokenId": "aaa...", "newState": { ... } },
    { "tokenId": "bbb...", "newState": { ... } },
    { "tokenId": "ccc...", "newState": { ... } }
  ]
}
```

Response:
```json
{
  "lockId": "uuid-def-456",
  "proof": "base64-encoded-batch-proof",
  "previousDigest": "hex-digest-before",
  "newDigest": "hex-digest-after",
  "entries": [
    { "key": "base64-key", "value": "base64-value" },
    { "key": "base64-key", "value": "base64-value" },
    { "key": "base64-key", "value": "base64-value" }
  ]
}
```

#### `POST /commit`
Commit the pending proof after TX confirmation on-chain.

Request:
```json
{ "lockId": "uuid-abc-123" }
```

Response:
```json
{ "status": "committed", "newDigest": "hex-digest" }
```

#### `POST /rollback`
Rollback the pending proof on TX failure or timeout.

Request:
```json
{ "lockId": "uuid-abc-123" }
```

Response:
```json
{ "status": "rolled_back", "digest": "hex-digest-unchanged" }
```

#### `GET /state/digest`
Return current committed AVL tree digest (hex-encoded).

```json
{ "digest": "abcdef...", "creatureCount": 42 }
```

### Pessimistic Queue State Machine

The queue ensures only one mutating proof is in-flight at a time. Without this, two concurrent training requests would generate proofs against the same tree state — the second TX would fail because the digest changed.

```
States:
  IDLE        — no pending proof, accepts new lock requests
  LOCKED      — proof being generated (brief, sub-second)
  PROOF_READY — proof generated, waiting for commit/rollback

Transitions:
  IDLE → LOCKED:        POST /proof/training or /proof/batch-training
  LOCKED → PROOF_READY: proof generation completes
  PROOF_READY → IDLE:   POST /commit (persist changes)
  PROOF_READY → IDLE:   POST /rollback (discard changes)
  PROOF_READY → IDLE:   timeout (5 minutes, auto-rollback)
  LOCKED → IDLE:        proof generation fails (auto-rollback)

Concurrent requests while LOCKED or PROOF_READY:
  Return 409 Conflict with { "status": "busy", "lockId": "current-lock", "lockedSince": "ISO-timestamp" }

Read-only endpoints (/proof/lookup, /proof/race-snapshot, /state/digest, /health):
  Always available regardless of queue state. Read from committed tree state.
```

**Timeout:** If no commit/rollback is received within 5 minutes of PROOF_READY, auto-rollback. This handles: crashed callers, network failures, abandoned requests. The 5-minute window is generous — a normal TX confirmation takes ~2 minutes (1 Ergo block). Log a warning on auto-rollback.

**Lock ID:** UUID generated per lock acquisition. Commit/rollback must provide the matching lockId — prevents a stale caller from committing/rolling back a different proof session.

### LevelDB Persistence

The Phase 0.6 `PlasmaMap` is in-memory only. Phase 1.1 must persist to disk so the tree survives service restarts.

**plasma-toolkit's `PlasmaMap` uses LevelDB internally** when configured with a storage path. The key change:

```scala
// Phase 0.6 (in-memory):
val plasmaMap = new PlasmaMap[Array[Byte], CreatureState](
  AvlTreeFlags.AllOperationsAllowed,
  PlasmaParameters.default
)

// Phase 1.1 (persistent):
val plasmaMap = new PlasmaMap[Array[Byte], CreatureState](
  AvlTreeFlags.AllOperationsAllowed,
  PlasmaParameters.default,
  Some("./data/creature-state-tree")  // LevelDB storage path
)
```

Verify this constructor exists in plasma-toolkit 1.0.3. If not, the alternative is to manually manage LevelDB and reconstruct the PlasmaMap on startup from persisted state.

**Data directory:** Configurable via `.env` (`LEVELDB_PATH=./data/creature-state-tree`). Must be on a persistent volume in production (Fly.io volume, Railway persistent storage).

**Recovery on startup:**
1. Open LevelDB at configured path
2. Load existing PlasmaMap state (if any)
3. Verify digest matches the on-chain state box R5 (query node)
4. If mismatch: log error, refuse to start (manual intervention required)
5. If match: service is ready

### ErgoScript Contract — AVL-Verifying State Box

Restore the full AVL-verifying contract that was stripped in Phase 0.6. This contract validates that AVL tree operations (insert/update) are correctly applied:

```scala
{
  // State box: R4 = owner SigmaProp, R5 = AvlTree digest
  val outputBox = OUTPUTS(0)
  val selfReplicating = outputBox.propositionBytes == SELF.propositionBytes
  val valuePreserved = outputBox.value >= SELF.value

  val currentTree = SELF.R5[AvlTree].get
  val proof = getVar[Coll[Byte]](0).get
  val opType = getVar[Int](1).get

  // For insert: tree.insert(entries, proof) returns new tree
  // For update: tree.update(entries, proof) returns new tree
  // Build entries from context vars 2-5
  val key1 = getVar[Coll[Byte]](2).get
  val val1 = getVar[Coll[Byte]](3).get

  val newTree = if (opType == 0) {
    // Insert
    currentTree.insert(Coll((key1, val1)), proof).get
  } else {
    // Update
    currentTree.update(Coll((key1, val1)), proof).get
  }

  // Verify output box has the correct new digest
  val outputTree = outputBox.R5[AvlTree].get
  val digestMatch = outputTree.digest == newTree.digest

  // Owner signature required (Phase 1 — will be replaced by contract-specific auth later)
  val ownerPk = SELF.R4[SigmaProp].get
  ownerPk && sigmaProp(selfReplicating && valuePreserved && digestMatch)
}
```

**Important notes:**
- The exact `AvlTree.insert` / `AvlTree.update` API in ErgoScript may differ from this pseudocode. Consult sigmastate-interpreter source for the correct method signatures with plasma-toolkit 1.0.3.
- Batch operations (multiple key/value pairs) need the entries collection built from multiple context vars or a serialized collection in a single var.
- Remember from Phase 0.5: no bitwise operators in ErgoScript. Use arithmetic equivalents.
- `sigmaProp()` wrapper required on top-level expression.
- ErgoTree header bit 3 (`0x08`) must be set for mainnet v5+.

### First-Time Creature Registration

When a creature trains for the first time in a season, it doesn't exist in the AVL tree yet. The Plasma Service must handle this:

1. `/proof/training` receives a tokenId that has no entry in the tree
2. Service detects the key doesn't exist (lookup returns None)
3. Generates an **insert** proof instead of an **update** proof
4. Initializes the creature state:
   - All 8 stats = 0
   - fatigue = 0
   - sharpness = 5000 (50.00 — starting value)
   - baseBudget = from request (caller provides based on NFT rarity tier)
   - lastActionHeight = 0
   - actionsToday = 0
   - bonusActions = 0
   - dayStartHeight = 0
   - treatmentEndHeight = 0
   - treatmentTierId = 0
5. Then applies the training deltas on top of the initialized state
6. Returns the proof with `opType = 0` (insert) instead of `1` (update)

The ErgoScript contract handles both paths (insert vs update) via the `opType` context var.

---

## Deliverables

| # | Deliverable | Description |
|---|-------------|-------------|
| 1 | Extended `PlasmaService.scala` | LevelDB persistence, proxy map for safe proofs, commit/rollback, lookup, insert/update detection |
| 2 | `QueueManager.scala` (new) | Pessimistic queue state machine: IDLE/LOCKED/PROOF_READY, lock IDs, 5-min timeout, auto-rollback |
| 3 | `HttpApi.scala` (new) | HTTP server with all 7 endpoints, JSON serialization, error handling, 409 on busy |
| 4 | `state_box.es` (restored) | Full AVL-verifying ErgoScript contract, tested on mainnet |
| 5 | Extended `Config.scala` | HTTP port, LevelDB path, timeout config from .env |
| 6 | Updated `Main.scala` | Starts HTTP server, initializes persistent PlasmaMap, digest verification on startup |
| 7 | `Dockerfile` | For deployment to Fly.io with persistent volume mount |

### What NOT to build yet (deferred to later phases):
- Training validation logic (cooldowns, stat caps, fee checks) — that's the Training Contract's job, not the Plasma Service
- Season Box reading — the Plasma Service doesn't need to know about seasons
- Race box interaction — separate contract
- Multi-user auth — owner-only for now (Phase 1.4 adds contract-based auth)

---

## Testing

### Unit Tests

| Test | What to verify |
|------|---------------|
| Queue state transitions | IDLE→LOCKED→PROOF_READY→IDLE (commit), IDLE→LOCKED→PROOF_READY→IDLE (rollback), timeout auto-rollback |
| Concurrent lock rejection | Second lock request while PROOF_READY returns 409 |
| Lock ID mismatch | Commit with wrong lockId is rejected |
| Insert vs update detection | New tokenId → insert proof, existing tokenId → update proof |
| Persistence | Insert creature, restart service, lookup returns same state |
| Digest recovery | Start service, verify digest matches mock "on-chain" value |
| Snapshot packing | 54-byte snapshot correctly encodes tokenId + 11 Shorts |
| Batch proof | 3 creatures updated in single proof, all readable after commit |

### Integration Tests (Mainnet)

| Test | What to verify |
|------|---------------|
| Full round-trip | HTTP request → proof → TX build → submit → confirm → commit → lookup |
| AVL contract verification | Restored contract accepts valid insert proof, rejects tampered proof |
| Persistence across restart | Insert via TX, restart service, lookup returns creature |
| Rollback after failed TX | Generate proof, don't submit TX, rollback, tree unchanged |

### Mainnet Test Sequence

Reuse the Phase 0.6 TX chaining pattern:

1. Start service with empty LevelDB
2. `POST /proof/training` (creature 1, first time → insert)
3. Build TX with returned proof, submit to mainnet
4. `POST /commit` after TX confirms
5. `GET /proof/lookup/creature1` — verify state
6. `POST /proof/training` (creature 1, stat update → update)
7. Build TX, submit, commit
8. `GET /proof/lookup/creature1` — verify updated stat
9. `POST /proof/batch-training` (creatures 2 + 3 → batch insert)
10. Build TX, submit, commit
11. `GET /proof/lookup/creature2` and `/creature3` — verify both
12. Restart service — verify all 3 creatures still readable from LevelDB

---

## Configuration (.env)

```bash
# Existing from Phase 0.6
NODE_URL=http://213.239.193.208:9053
MNEMONIC=your testnet mnemonic
API_KEY=your node api key
NETWORK_TYPE=MAINNET

# New for Phase 1.1
HTTP_PORT=8080
LEVELDB_PATH=./data/creature-state-tree
QUEUE_TIMEOUT_SECONDS=300
LOG_LEVEL=INFO
```

---

## Success Criteria

| Criteria | Requirement |
|----------|-------------|
| All 7 HTTP endpoints functional | Return correct JSON, proper status codes |
| Queue serialization works | Concurrent requests return 409, not corrupted state |
| LevelDB persistence | Creature state survives service restart |
| AVL contract verification on-chain | TX with valid proof accepted, tampered proof rejected |
| Startup digest verification | Service refuses to start if LevelDB digest ≠ on-chain digest |
| Auto-rollback on timeout | Locked state released after 5 minutes with no commit/rollback |
| Insert/update auto-detection | New creatures get insert proof, existing get update proof |

---

## Deployment Notes

**Fly.io with persistent volume:**
```bash
fly volumes create plasma_data --size 1 --region ord
# Mount at /data in Dockerfile
# LEVELDB_PATH=/data/creature-state-tree
```

**Docker considerations:**
- JVM-based (Scala) — use `eclipse-temurin:17-jre-alpine` base image
- LevelDB native libs may need `leveldb-jni` or pure-Java fallback
- Remember: plasma-toolkit 1.0.3 excludes `leveldbjni-all` — you may need to add a compatible LevelDB implementation
