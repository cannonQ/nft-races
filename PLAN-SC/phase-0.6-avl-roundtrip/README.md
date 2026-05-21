# Phase 0.6 — AVL Tree Proof Round-Trip

Minimal ErgoScript contract + Scala Plasma Service test proving the AVL tree proof generation → contract verification pipeline works on Ergo mainnet. Prerequisite for every on-chain contract in the racing protocol.

---

## Architecture

```
┌─────────────────────────────────────────────────┐
│ PlasmaService (off-chain, Scala)                │
│                                                 │
│  PlasmaMap[Array[Byte], CreatureState]           │
│    Key:   raw bytes → blake2b256 internally      │
│    Value: 37-byte CreatureState struct            │
│                                                 │
│  insert(key, state)  → InsertResult(proof, entries) │
│  update(key, state)  → UpdateResult(proof, entries) │
│  lookup(key)         → LookupResult(proof, values)  │
└──────────────────────┬──────────────────────────┘
                       │ proof + entries
                       ▼
┌─────────────────────────────────────────────────┐
│ ErgoScript State Box (on-chain)                  │
│                                                 │
│  R4: SigmaProp (owner PK — Phase 0.6 auth)      │
│  R5: AvlTree   (current digest)                  │
│  R6: Coll[(Coll[Byte], Coll[Byte])] (entries)   │
│  R7: Int       (0=insert, 1=update)              │
│                                                 │
│  Context var 0: Coll[Byte] (AVL proof)           │
│                                                 │
│  Verifies:                                       │
│    tree.insert(entries, proof).digest == newDigest │
│    OR                                            │
│    tree.update(entries, proof).digest == newDigest │
│                                                 │
│  Self-replicates with updated R5                 │
└─────────────────────────────────────────────────┘
```

## AVL Tree Key/Value Schema

**Key:** `blake2b256(tokenId)` — 32 bytes (hashed internally by PlasmaMap)

**Value:** 37-byte Creature State

| Offset | Field              | Type  | Scale |
|--------|--------------------|-------|-------|
| 0–15   | stat[0]–stat[7]    | 8×Short | ×100 |
| 16–17  | fatigue            | Short | ×100  |
| 18–19  | sharpness          | Short | ×100  |
| 20–21  | baseBudget         | Short | raw   |
| 22–25  | lastActionHeight   | Int   | raw   |
| 26     | actionsToday       | Byte  | raw   |
| 27     | bonusActions       | Byte  | raw   |
| 28–31  | dayStartHeight     | Int   | raw   |
| 32–35  | treatmentEndHeight | Int   | raw   |
| 36     | treatmentTierId    | Byte  | raw   |

## Tests

| # | Operation    | What It Proves                                    |
|---|-------------|---------------------------------------------------|
| 1 | Insert      | Proof round-trips: PlasmaMap → proof → contract → new digest |
| 2 | Lookup      | Off-chain proof resolves to correct 37-byte value |
| 3 | Update      | Modified field reads back correctly, others unchanged |
| 4 | Batch insert| Single TX inserts 2 creatures, both retrievable    |

## Libraries

| Library          | Version  | Role                              |
|-----------------|----------|-----------------------------------|
| Plasma-Toolkit  | 1.0.4+   | PlasmaMap, proof generation       |
| ergo-appkit     | 5.0.4    | Node interaction, TX building     |
| LevelDB         | 1.18.3   | Persistent storage (future use)   |

## Files

```
├── build.sbt                              # SBT project config
├── project/build.properties               # SBT version
├── .env.example                           # Config template
├── SETUP.md                               # ELI5 setup guide
├── lib/                                   # GetBlok Plasma jar goes here
│   └── plasma-toolkit_2.12-X.X.X.jar
└── src/main/
    ├── resources/
    │   └── state_box.es                   # ErgoScript contract
    └── scala/cyberpets/avl/
        ├── Config.scala                   # .env loader
        ├── Conversions.scala              # ByteConversion instances
        ├── CreatureState.scala            # 37-byte struct
        ├── Main.scala                     # Entry point
        ├── PlasmaService.scala            # AVL tree operations
        ├── TestHarness.scala              # 4 sequential tests
        └── TxBuilder.scala                # TX construction + submission
```

## Quick Start

```bash
cp .env.example .env    # Edit with your node credentials
sbt compile             # Download deps, compile
sbt run                 # Run all 4 tests (~10 min)
```

See [SETUP.md](SETUP.md) for detailed instructions.

## Key Decisions

- **Mainnet only** — no testnet, per project convention
- **Plasma-Toolkit** (`work.lithos.plasma`) — updated fork of GetBlok Plasma by K-Singh (cheese)
- **Raw keys** passed to PlasmaMap — library hashes with blake2b256 internally (avoids double-hash)
- **Entries in R6 of output box** — simplifies type handling vs. context extension for complex types
- **Owner PK authorization** — placeholder for Phase 0.6; production contracts use game logic
