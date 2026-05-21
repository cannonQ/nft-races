# Phase 1.1 — Plasma Service MVP: Build Report

**Date:** February 26, 2026
**Status:** All 10 test steps passed. Service running on Ubuntu with local Ergo node.

---

## Task Summary

Extend the Phase 0.6 `phase-0.6-avl-roundtrip` codebase into a persistent Plasma Service with an HTTP API and pessimistic proof queue. The service generates AVL tree proofs for creature state mutations. Downstream consumers: frontend TX builder, Resolution Keeper bot, Watcher Bot.

---

## What Was Delivered

| # | Deliverable | File | Status |
|---|---|---|---|
| 1 | LevelDB-backed PlasmaService | `PlasmaService.scala` | ✅ Delivered |
| 2 | Pessimistic queue state machine | `QueueManager.scala` | ✅ Delivered |
| 3 | HTTP API (8 endpoints) | `HttpApi.scala` | ✅ Delivered |
| 4 | AVL-verifying ErgoScript contract | `state_box.es` | ✅ Delivered (1-10 entries per TX) |
| 5 | Extended config | `Config.scala` | ✅ Delivered |
| 6 | HTTP server entry point | `Main.scala` | ✅ Delivered |
| 7 | Dockerfile | `Dockerfile` | ✅ Delivered |
| — | Unchanged from 0.6 | `Conversions.scala`, `CreatureState.scala` | ✅ No changes |
| — | Updated TX builder | `TxBuilder.scala` | ✅ Delivered (reverted to individual vars) |

---

## Dependency Stack (Verified Working)

```scala
// build.sbt — as-built, compiles and runs on Ubuntu + Java 11

scalaVersion := "2.12.18"

libraryDependencies ++= Seq(
  "org.ergoplatform"    %% "ergo-appkit"          % "5.0.4",
  ("io.github.k-singh"  %% "plasma-toolkit"       % "1.0.3")
    .exclude("org.ethereum", "leveldbjni-all"),
  "org.http4s"          %% "http4s-blaze-server"  % "0.23.16",
  "org.http4s"          %% "http4s-circe"         % "0.23.16",
  "org.http4s"          %% "http4s-dsl"           % "0.23.16",
  "io.circe"            %% "circe-core"           % "0.14.6",
  "io.circe"            %% "circe-generic"        % "0.14.6",
  "io.circe"            %% "circe-parser"         % "0.14.6",
  "org.typelevel"       %% "cats-effect"          % "3.5.2",
  "org.iq80.leveldb"     % "leveldb"              % "0.12",
  "com.google.guava"     % "guava"                % "31.1-jre",
  "org.slf4j"            % "slf4j-jdk14"          % "1.7.36",
  "javax.xml.bind"       % "jaxb-api"             % "2.4.0-b180830.0359"
)

dependencyOverrides ++= Seq(
  "org.ergoplatform"     %% "ergo-appkit"         % "5.0.4",
  "org.scorexfoundation" %% "scrypto"             % "2.3.0"
)

// REQUIRED — ergo's sigma-state depends on circe 0.13.0, we need 0.14.6
libraryDependencySchemes ++= Seq(
  "io.circe" %% "circe-core"    % VersionScheme.Always,
  "io.circe" %% "circe-generic" % VersionScheme.Always,
  "io.circe" %% "circe-parser"  % VersionScheme.Always
)
```

### Dependency Issues Encountered During Build

| Issue | Root Cause | Fix |
|---|---|---|
| `leveldbjni-all:1.18.3` not found | Artifact does not exist in any public Maven repo | Removed from `libraryDependencies`; use only `org.iq80.leveldb` (pure Java) |
| Circe version conflict (0.14.6 vs 0.13.0) | sigma-state and ergo-wallet depend on circe 0.13.0; http4s-circe depends on 0.14.3; we declared 0.14.6 | Added `libraryDependencySchemes` with `VersionScheme.Always` for all three circe modules |
| `special.sigma.AvlTree` not found | sigma 6.x namespace; does not exist in sigma 5.x (appkit 5.0.4) | Replaced with `ergoValue.toHex` (see Workarounds section) |
| `special.collection.Coll` not found | sigma 6.x namespace | Removed typed-collection approach entirely (see Major Deviation #1) |

### Confirmed: plasma-toolkit 1.0.3 Is a Managed Maven Dependency

The Phase 0.6 skill doc incorrectly states plasma-toolkit goes in `lib/` as an unmanaged jar. That was only true for Cheese's unreleased 1.0.4 + appkit 6.0 SNAPSHOT. Version 1.0.3 resolves normally from Maven via:

```scala
("io.github.k-singh" %% "plasma-toolkit" % "1.0.3")
  .exclude("org.ethereum", "leveldbjni-all")
```

No `lib/` directory needed.

---

## API Signatures — Planned vs Actual

### Unchanged from Plan

| Endpoint | Request | Response | Notes |
|---|---|---|---|
| `GET /health` | — | `{ status, queue, digest, creatureCount }` | Matches plan exactly |
| `GET /state/digest` | — | `{ digest, creatureCount }` | Matches plan exactly |
| `POST /commit` | `{ lockId }` | `{ status: "committed", newDigest }` | Matches plan exactly |
| `POST /rollback` | `{ lockId }` | `{ status: "rolled_back", digest }` | Matches plan exactly |
| `GET /proof/lookup/:tokenId` | URL param (hex) | `{ found, tokenId, state, proof }` | Matches plan exactly |
| `POST /proof/race-snapshot` | `{ tokenId }` | `{ tokenId, snapshot, proof, state }` | Matches plan exactly |

### Changed from Plan

| Endpoint | Plan | Actual | Why |
|---|---|---|---|
| `POST /proof/training` response | `{ lockId, proof, previousDigest, newDigest, key, value }` | `{ lockId, proof, previousDigest, newDigest, opType, entries: [{ key, value }] }` | Added `opType` (0=insert, 1=update) so caller knows which TX to build. Changed `key`/`value` to `entries` array for consistency with batch endpoint. |
| `POST /proof/batch-training` response | `{ lockId, proof, previousDigest, newDigest, entries }` | Same shape, but added `opType` | Same reason — caller needs opType for context var 1 |
| `digest` field everywhere | Plan implied hex-encoded 33-byte AVL tree digest | Actual returns `ergoValue.toHex` — full serialized AvlTree hex (longer string) | See Workaround #2 below. Functionally equivalent for comparison purposes (two equal trees produce equal hex). Downstream should treat as opaque string for equality checks. |

### Additional Error Responses (Not in Plan)

| Status | When | Body |
|---|---|---|
| `409 Conflict` | Mutating request while queue is locked | `{ status: "busy", lockId, lockedSince }` |
| `403 Forbidden` | Commit/rollback with wrong lockId | `{ error: "Lock ID mismatch: ..." }` |
| `422 Unprocessable Entity` | Operation failed (e.g., mixed batch) | `{ error: "..." }` |
| `400 Bad Request` | Malformed JSON | `{ error: "Invalid request: ..." }` |

---

## Major Deviations from Plan

### 1. Batch Limit: 10 Entries Per TX

**Plan:** Rewrite `state_box.es` to accept `Coll[(Coll[Byte], Coll[Byte])]` in a single context var, supporting 1–N entries per TX.

**Actual:** The typed-collection approach doesn't compile under sigma 5.x (appkit 5.0.4). Instead, the contract uses individual context vars (var 2/3 through var 20/21) with a 10-branch `if/else` chain to build the entries collection. The Scala-side TxBuilder loops over entries with `zipWithIndex` and assigns vars accordingly.

**Result:** 1–10 entries per TX. A wallet with 10 NFTs can train all at once in a single TX. Wallets with 11+ would need 2 TXs (chained).

### 2. PlasmaMap Persistence: In-Memory + LevelDB Sidecar (Not PlasmaMap's Built-In LevelDB)

**Plan:** Use PlasmaMap's 3-arg constructor with storage path: `new PlasmaMap(..., Some("./data/path"))`.

**Actual:** PlasmaMap stays in-memory. Separate LevelDB store persists committed entries. On startup, all entries are bulk-inserted into a fresh PlasmaMap.

**Why:** The 3-arg constructor in plasma-toolkit 1.0.3 is undocumented and its behavior with the iq80 pure-Java LevelDB (vs the excluded leveldbjni) is untested. The sidecar approach gives us full control over commit/rollback semantics.

**Impact on downstream:** None — the behavior is identical from the API consumer's perspective. Internal detail only.

### 3. Digest Format

**Plan:** Hex-encoded 33-byte AVL tree digest (32-byte hash + 1 byte flags).

**Actual:** `ergoValue.toHex` returns the full serialized AvlTree ErgoValue as hex. This is a longer string that includes tree metadata beyond just the digest.

**Why:** Accessing the raw digest bytes requires casting to `special.sigma.AvlTree` which is a sigma 6.x type. The `toHex` approach works under sigma 5.x.

**Impact on downstream:**
- Digest comparisons still work (equal trees produce equal hex)
- If downstream needs the raw 33-byte digest, it will need to either: (a) parse the ErgoValue hex, or (b) we add a utility that extracts it via sigmastate 5.x internals
- For startup verification (comparing local digest to on-chain R5), both sides should use the same encoding

---

## Patterns and Workarounds for Downstream Code

### 1. Queue Lock Flow (All Mutating Callers Must Follow)

```
1. POST /proof/training or /proof/batch-training
   → receive { lockId, proof, entries, opType, ... }

2. Build TX using proof + entries + opType as context vars
   → TxBuilder.buildModifyTx(ctx, stateBox, plasmaService, proof, entries, opType, ...)

3. Submit TX to Ergo node
   → TxBuilder.submit(ctx, signedTx)

4a. TX confirms → POST /commit { lockId }
4b. TX fails   → POST /rollback { lockId }
4c. Do nothing → auto-rollback after 300 seconds
```

**Critical:** Between steps 1 and 4, all other mutating requests return `409 Conflict`. Read-only endpoints (`/proof/lookup`, `/proof/race-snapshot`, `/health`, `/state/digest`) remain available.

### 2. Insert vs Update Is Auto-Detected

Callers do NOT need to specify insert vs update. The service checks if the key exists:
- Key absent → insert proof (opType=0)
- Key present → update proof (opType=1)

The `opType` field in the response tells the caller which context var value to use.

### 3. Token ID Handling

The API accepts hex-encoded token IDs. Internally:
- If the hex decodes to exactly 32 bytes → used directly as the AVL key
- If it decodes to any other length → blake2b256-hashed to 32 bytes

Production Ergo token IDs are already 32 bytes, so they pass through without hashing.

### 4. Mixed Batch Rejection

If a single `/proof/batch-training` request contains both new creatures (insert) and existing creatures (update), the service rejects it with an error. The ErgoScript contract requires a uniform `opType` per TX. Callers must split mixed batches into separate insert and update requests.

### 5. Rollback Mechanics (Internal, But Good to Know)

- **Update rollback:** Previous values were saved before mutation. PlasmaMap `update()` restores them. Fast, no rebuild.
- **Insert rollback:** PlasmaMap has no `delete()` API. Full rebuild from LevelDB. Heavier, but insert rollbacks should be rare (would mean a TX with new creatures failed on-chain).

### 6. `source .secrets` Required Before Every `sbt run`

The mnemonic and API key are loaded from shell environment variables (set via `source .secrets`), not from `.env`. This matches the Phase 0.6 pattern. If you see `Missing config: ERGO_WALLET_MNEMONIC`, you forgot to source.

---

## Configuration Keys

| Key | Source | Default | Description |
|---|---|---|---|
| `ERGO_NODE_URL` | `.env` | (required) | Ergo node REST API URL |
| `ERGO_NODE_API_KEY` | `.secrets` | (required) | Node API key |
| `ERGO_WALLET_MNEMONIC` | `.secrets` | (required) | Wallet mnemonic phrase |
| `ERGO_NETWORK` | `.env` | `mainnet` | Network type |
| `MIN_BOX_VALUE` | `.env` | `1000000` | Minimum box value in nanoERG |
| `PLASMA_DB_PATH` | `.env` | `./data/creature-state-tree` | LevelDB storage directory |
| `HTTP_PORT` | `.env` | `8080` | HTTP server port |
| `QUEUE_TIMEOUT_SECONDS` | `.env` | `300` | Auto-rollback timeout |
| `LOG_LEVEL` | `.env` | `INFO` | Log level |

---

## ErgoScript Contract — Context Var Layout

```
var 0:  Coll[Byte]  — AVL proof bytes
var 1:  Int         — opType (0=insert, 1=update)
var 2:  Coll[Byte]  — key1 (32 bytes, required)
var 3:  Coll[Byte]  — value1 (37 bytes, required)
var 4:  Coll[Byte]  — key2 (optional)
var 5:  Coll[Byte]  — value2 (optional)
...
var 20: Coll[Byte]  — key10 (optional)
var 21: Coll[Byte]  — value10 (optional)
```

Supports 1–10 entries per TX. The contract uses a 10-branch `if/else` chain to detect how many entries are present (checking `isDefined` on even-numbered vars 4, 6, 8... 20) and builds the entries `Coll` accordingly. Ugly but works under sigma 5.x where the cleaner typed-collection approach can't be constructed from the Scala side. The contract validates:
- `selfReplicating` — output ErgoTree == input ErgoTree
- `valuePreserved` — output value >= input value
- `treeValid` — AVL insert/update with proof produces output R5 digest
- `ownerPk` — R4 SigmaProp signature required

The `compileContract` method in `TxBuilder.scala` now sets the ErgoTree size bit (`header | 0x08`) for mainnet v5+ compatibility. This was not in the Phase 0.6 code.

---

## Open Items for Future Phases

| Item | Priority | Notes |
|---|---|---|
| On-chain digest verification at startup | Medium | Placeholder in `Main.scala`. Needs `STATE_BOX_ID` in config to query node. |
| Extract raw AVL digest from ErgoValue | Low | Current `digestHex` returns full serialized ErgoValue hex. Fine for comparison, but downstream may want the 33-byte digest for display. |
| Concurrent read safety | Low | Read-only endpoints read from the live PlasmaMap. During the brief window between mutation and commit/rollback, reads return the speculative state, not the committed state. For MVP this is acceptable. |
| Wallets with 11+ NFTs | Low | Contract supports 10 entries per TX. 11+ requires 2 chained TXs. Unlikely to be common. |
| ErgoTree size impact | Low | The 10-branch contract is significantly larger than the 2-branch version. Need to measure JitCost on mainnet — may impact TX fees or approach the 500K cost budget with 10 entries. |

---

## Test Results

All 10 validation steps passed on Ubuntu with local Ergo node (Java 11, SBT 1.9.8):

| # | Test | Result |
|---|---|---|
| 1 | Empty tree health check | ✅ `creatureCount: 0` |
| 2 | Insert proof (new creature) | ✅ `opType: 0` |
| 3 | Commit | ✅ `status: committed` |
| 4 | Lookup finds creature | ✅ `found: true`, correct stats |
| 5 | Update proof (existing creature) | ✅ `opType: 1` |
| 6 | Batch insert (2 creatures) | ✅ `opType: 0`, 2 entries |
| 7 | All 3 creatures exist | ✅ `creatureCount: 3` |
| 8 | Rollback reverts state | ✅ Garbage stats not persisted |
| 9 | 409 on concurrent access | ✅ HTTP 409 returned |
| 10 | Data survives restart | ✅ `creatureCount: 3`, correct stats |
