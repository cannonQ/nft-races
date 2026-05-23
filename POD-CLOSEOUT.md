# POD Architecture — Close-Out Plan

**Branch:** `feature/bridge-bot` (this document lives here)
**Architecture ref:** `ronin-pod-architecture.html`
**Status:** Planning · awaiting verification-model decision before code work begins
**Last updated:** 2026-05-22

---

## The Point of This Doc

The dual-chain CyberPets x Ronin PoD architecture moves every authoritative piece of game state on-chain. The deliberate consequence is that **no party — including the team — runs a database that tracks who paid, who's ahead, or who gets paid**. That eliminates the regulatory exposure of operating a wagering protocol: when the chain is the only source of truth and the contracts hold the funds, the team is publishing software, not running a gambling site.

This document is the close-out checklist. It enumerates everything still required (excluding the Solidity contracts themselves, which are tracked separately) to ship the architecture without breaking the no-operator stance.

---

## The Architectural Principle (and what it forbids)

| Constraint | Concrete implication |
|---|---|
| **No authoritative database.** | No `bridge_log`, `race_state`, `season_state`, or `creature_chain_map` tables that gate game outcomes. State lives in contracts (Ronin) and AVL trees + boxes (Ergo). |
| **No house wallet holding user funds.** | RON entry fees go directly to `RaceVault.sol` escrow. Payouts come directly from the contract to winners. The keeper bot **never** touches user funds. |
| **No off-chain RNG.** | Ergo PoW block hash seeds race resolution. Verifiable by reading the public Ergo chain. |
| **No off-chain dispute resolution.** | Refund, cancellation, and challenge logic is in the contracts, not in the keeper bot. The keeper can only trigger pre-authorized paths. |
| **No off-chain user identity.** | Wallet addresses only. No accounts, no email, no PII. The existing `wallet_profiles` (display names) is a problem that must be removed or migrated to an on-chain name service. |
| **Replaceable operator.** | The keeper bot is open-source and runnable by anyone. Multiple keepers may coexist. If the team disappears, the game keeps running. |
| **No house cut to an EOA.** | If contracts collect any margin (e.g., a slice of race fees), it routes programmatically to a public pool (e.g., `SeasonVault`), not to an admin wallet. |
| **No admin "god mode".** | Every admin function is either removed (parameter baked in at deploy) or behind a Timelock/Gnosis Safe with public signers. |

If any of these slips, the architecture's legal posture is materially weaker. The close-out tracks each one.

---

## What Stays the Same (zero rework)

The work already done is largely preserved:

- ✅ All 5 deployed Ergo contracts (state_box, training, race_combined, staging, season_box, settlement)
- ✅ Plasma Service (Scala, `localhost:8080`) with v2 endpoints
- ✅ Ergo indexer — repositioned as a *rebuildable cache*, not the source of truth
- ✅ Sprint 4 frontend TX builders (`feature/sprint-4-tx-builders`)
- ✅ Existing bridge bot scaffolding (`feature/bridge-bot`) — significant refactor required, but the patterns and Ergo TX builders are reusable. See `BRIDGE-BOT-PLAN.html` on that branch for the v1 build record (treasury-watcher + memo-parser + Supabase) that this plan supersedes.
- ✅ Ergo contract audit (Mar 7, 2026, two-pass methodology, all CRITICAL fixes applied)
- ✅ Run 10 mainnet test (58/58 passed, end-to-end including settlement + fraud proof)

---

## The Big Decision Before Any Code

**How does the Ronin side verify that the Ergo race resolution it's about to pay out from is the correct one?**

Two viable models:

### Option 1 — Attestation + challenge window (recommended for first ship)

`RaceVault.distributePayout(raceId, ergoTxId, ergoBlockHash, winners[], amounts[])`:
1. Anyone (typically a keeper) calls this with the Ergo resolution data
2. Payout is locked for N hours
3. During the window, anyone can call `disputeResolution(raceId, contradictingEvidence)` proving the result is wrong by referencing the public Ergo chain
4. If undisputed at window close, payout executes; if successfully disputed, the proposer loses a bond and the race is rolled back

**Pros:** Ships in weeks. Operator is non-essential — anyone can post, anyone can dispute.
**Cons:** Trust the dispute window will be checked. Bond economics need tuning.

### Option 2 — On-chain Ergo light-client on Ronin

Verify Ergo PoW header + AVL proof natively in Solidity.

**Pros:** Fully trustless. No dispute window needed.
**Cons:** Months of work. Gas cost per verification is real money. Light-client research for Ergo PoW on EVM is sparse.

**Recommendation:** Ship Option 1. Document Option 2 as the future evolution in `KEEPER-RUNNER-GUIDE.md`.

> **Decision required from team before close-out work begins.** This document assumes Option 1.

---

## Close-Out Workstreams

Day estimates are working days, assuming one focused engineer per workstream. Many workstreams parallelize.

### A. Keeper bot refactor (was "bridge bot") — ~10–13 days

The current bot at `bridge-bot/` was designed for a one-way RON-treasury → ERG model with UTF-8 memos. The PoD architecture is two-way with contract events and on-chain escrow. Most of the bot is rewritten; the Ergo TX builders and Plasma client are reused.

**A1. Event listener refactor — 3–5 days**
- Replace `ronin-watcher.ts` and `memo-parser.ts` with contract event subscriber
- Add ABIs for `CreatureRegistry`, `TrainingVault`, `RaceVault`, `SeasonVault`
- `eth_getLogs` filtering by contract address + event topics
- `ethers.Interface.parseLog()` for typed event decoding
- Handle 7+ event types: `CreatureRegistered`, `TrainingPaid`, `TreatmentPaid`, `RaceEntered`, `RaceSettled`, `SeasonStarted`, `SeasonEnded`

**A2. Outbound Ronin signer — 2 days**
- New `ronin-tx.ts` with `ethers.Wallet` from `RONIN_KEEPER_PRIVATE_KEY`
- `distributePayout()` and `endSeason()` callers
- Nonce management, gas estimation, retry on revert

**A3. Race orchestration — 2–3 days**
- Detect "race ready" by reading `RaceVault.isResolvable(raceId)` on a tick (not by maintaining local state)
- Trigger Ergo race resolution via existing Phase 2 `RaceResolutionTxBuilder.scala` patterns (port to TS or call out to small Scala helper service — see Risk section)
- Read result from Ergo chain (via indexer cache OR direct node reads)
- Call `RaceVault.distributePayout()` on Ronin

**A4. Season orchestration — 2–3 days**
- Read `SeasonVault.isEndable(seasonId)` on a tick
- Aggregate standings by reading Ergo chain
- Build standings Merkle root for gas-efficient `endSeason` call
- Anyone can claim later via `claimSeasonReward(seasonId, proof[])`

**A5. Stateless cursor model — 1 day**
- Last-scanned block per chain stored in a local SQLite file (NOT Supabase)
- If wiped, keeper re-scans from any safe historical block and arrives at same conclusions (idempotency comes from contract state, not local DB)
- Cursor file is *cache*, not authority

**A6. Permissionless multi-keeper handling — 0.5 day**
- Contracts dedup via state checks (e.g., `RaceVault.distributePayout` reverts if `raceStatus == Resolved`)
- First keeper to call wins; losers' TX reverts with no funds at risk
- Keepers may compete for an optional `keeperBounty` paid by the contract

---

### B. Frontend reads-from-chain everywhere — ~9–13 days

This was the most underestimated part of the prior plan. With no authoritative DB, every read currently served by Supabase must come from chain.

**B1. Ronin reads — 2–3 days**
- wagmi + viem for typed contract reads
- Registered creatures list (`CreatureRegistry.getRegisteredByOwner(addr)`)
- Active races (`RaceVault.getActiveRaces()` or event-derived list)
- Race entries / status / payouts (`RaceVault.getRaceInfo(raceId)`)
- Season state (`SeasonVault.getSeasonInfo(seasonId)`)

**B2. Ergo reads — 2–3 days**
- Creature stats from AVL via Plasma Service `/proof/lookup/:tokenIdHex` (existing endpoint)
- Race resolution history from Ergo TX history (via ergo-explorer API or open-source indexer)
- Season payout audit from settlement contract's claim events

**B3. Race lobby UX — 1 day**
- Live entry updates via WebSocket subscriptions to `RaceEntered` events
- Countdown to deadline
- "Field full" / "waiting for keeper" / "resolved" state visualization

**B4. Season standings + claim flow — 1–2 days**
- Read Merkle root from `SeasonVault`
- Frontend fetches proof for connected wallet (from public IPFS / GitHub / open subgraph)
- `claimSeasonReward(seasonId, proof[])` button

**B5. Drop Supabase from Train / Treatment / WalletLedger / Dashboard / FAQ / Races — 2–3 days**
- Every Supabase read replaced with contract or Ergo node read
- Where read performance suffers, route through a cache (see workstream D)

**B6. Live freshness handling — 1 day**
- Block confirmation indicators ("1/3 confirmations on Ronin", "waiting for Ergo indexer mirror")
- Optimistic UI for the bot-mediated paths
- "Anyone can poke the keeper" UX — exposes the public `triggerResolve()` call so users aren't dependent on the team's keeper

---

### C. Public read infrastructure — ~3–4 days

The frontend needs fast reads, but the team can't run an authoritative indexer (= operator). Solution: use public/decentralized read infra.

**C1. Ronin subgraph (The Graph) — 1–2 days**
- Deploy a subgraph indexing the 4 contracts' events
- Public endpoint, anyone can query
- Frontend uses this for fast list queries (active races, recent entries)
- Anyone can fork and run their own — keeps the team off the read-side critical path

**C2. Ergo indexer repositioning — 1–2 days**
- The existing `plasma-service/indexer/` becomes labeled as "rebuildable cache"
- Publish one-command setup (`docker compose up`) so independent operators can run their own
- Add `INDEXER-RUNNER-GUIDE.md` and put rebuild scripts in repo
- Frontend prefers cache for speed, falls back to direct ergo-explorer reads on cache miss

---

### D. Decommission Phase 1 Supabase as authority — ~1–2 days

The Phase 1 alpha currently uses Supabase as authoritative state (training fees, race entries, leaderboards). For the PoD launch, that has to flip.

- Either: shut it down on the alpha domain, redirect to the new chain-backed UI
- Or: keep it running as a "Phase 1 legacy" instance and clearly badge it as such, with the PoD launch on a separate URL
- Either way: publish "Supabase rebuild from chain" script in repo so the cache is provably reconstructible from chain history

---

### E. Identity & display name cleanup — ~0.5–1 day

- The existing `wallet_profiles` (display names) is the only PII-adjacent off-chain data
- Options:
  - (a) Remove entirely — show truncated wallet addresses everywhere
  - (b) Migrate to Ronin Name Service / ENS lookups, read at display time, store nothing
  - (c) Move to a separate opt-in pseudonym registry contract — explicit user opt-in, on-chain

**Recommendation:** (b) for quickest path. (c) if RNS coverage isn't sufficient.

---

### F. Admin function cleanup — ~0.5 day

Per the doc's Section 4, the Solidity contracts include functions like `setFees`, `startSeason`, `endSeason`. Each one is a potential operator-presence finding:

- **`setFees(activityType, amount)`** — kill, or behind Timelock with publicly listed signers (Gnosis Safe 3-of-5)
- **`startSeason(seasonId, params)`** — kill, or make it permissionless after a cooldown (anyone can call after last season ends)
- **`endSeason(seasonId, standings[])`** — already keeper-callable; verify no admin gate

This is a **Solidity decision** (not in scope per the user) but must be confirmed before audit so the keeper bot's expected admin role is correctly sized.

---

### G. Keeper economics & open-source packaging — ~1.5–2.5 days

**G1. Bounty in contracts — 0.5 day (Solidity touchpoint)**
- `RaceVault.distributePayout` pays caller a small bounty (e.g., 0.001 RON) from the race fee pool
- `SeasonVault.endSeason` pays a larger bounty (e.g., 0.05 RON) from the season pool
- Self-funding keeper infrastructure — no team subsidy needed

**G2. Keeper repo open-sourced — 1 day**
- New public repo: `nft-races-keeper`
- AGPL-3.0 or MIT
- One-command setup: `docker compose up` with `.env.example`
- README documents what the keeper does, what it can't do, and how to verify it

**G3. `KEEPER-RUNNER-GUIDE.md` — 1 day**
- Threat model: what the keeper can/can't influence
- How to verify a running keeper is honest (reproducible from chain)
- Economics: gas cost vs. bounty payout
- Multi-keeper competition pattern
- Future direction (Ergo light-client) noted

---

### H. Testing & deployment — ~5–7 days

**H1. Saigon testnet E2E — 2–3 days**
- Deploy 4 Solidity contracts to Saigon (Solidity team)
- Full flow: register → train → enter race → field fills → keeper resolves on Ergo → keeper posts to Ronin → winner claims payout
- Concurrent races (10 in flight)
- Failure paths: race underfills → refund flow; Ergo resolution fails → no Ronin payout, no fee loss
- Dispute window exercised at least once

**H2. Multi-keeper test — 0.5 day**
- Two keepers running simultaneously
- First-to-call wins; second reverts gracefully

**H3. Production deploy — 2 days**
- Ronin mainnet contract deploys (Solidity team)
- First keeper run with bounded float (e.g., 5 RON gas pool)
- Monitoring/alerting (Sentry, uptime, treasury balance, dispute events)
- Pause-readiness drill — what's the manual procedure if something goes wrong (note: pausing the keeper does NOT pause the protocol; users can still register, train, and enter; race resolution stalls until any keeper restarts)

**H4. Beta launch — 1 day setup**
- 5–10 invited Ronin users
- Real-world feedback collection (Discord/Telegram channel, not in-app forms — no PII collection)

---

## Gambling-Avoidance Criteria (the checklist that matters)

These are the items every reviewer (legal, regulatory, community) will care about. The close-out is not done until every box can be checked.

- [ ] **No team-controlled DB authoritatively records who paid what or who owes what**
- [ ] **No team wallet ever holds user race-entry RON; all flows through contracts**
- [ ] **No team-controlled RNG; race outcomes seed from Ergo PoW block hash, verifiable on the public chain**
- [ ] **No admin override of race results, payouts, or season standings; dispute is contract-mediated only**
- [ ] **No off-chain account system; only wallet addresses + optional on-chain pseudonym**
- [ ] **Keeper bot is open-source under permissive license**
- [ ] **At least one third-party can independently run a keeper using the public repo**
- [ ] **Public subgraph or equivalent so anyone can read live game state without the team's infrastructure**
- [ ] **`KEEPER-RUNNER-GUIDE.md` documents how to verify the protocol is honest**
- [ ] **Admin functions in Solidity contracts are removed, hardcoded at deploy, or behind Timelock with publicly listed signers**
- [ ] **House margin (if any) goes to a public on-chain pool, never to an EOA**
- [ ] **Refund / cancellation logic is in the contract, callable by users, not gated by team action**
- [ ] **Dispute window exists, exercised in test, and has documented economics**

---

## Risks & Open Questions

| Risk | Impact | Mitigation |
|---|---|---|
| **Ergo race resolution from a TypeScript keeper.** The current `bridge-bot/src/ergo-tx.ts` does entry-side TXs but not full race resolution + staging + settlement (which Run 10 exercised in Scala via `RaceResolutionTxBuilder.scala`). | Could blow up the keeper timeline by 5–7 days if we port the TS side from scratch. | Run a small Scala helper service (`RaceResolveService`) the keeper calls out to. Reuses audited Scala code. Adds 1–2 days, saves 5–7. |
| **Dispute window economics undefined.** | If bond is too low, griefing is cheap. If too high, no one disputes. | Tune in testnet. Suggested starting point: 0.5 RON bond, 2-hour window, bond split: 50% to challenger if dispute succeeds, 50% burned (or to public pool). |
| **Ergo block-hash binding to Ronin payout.** RaceVault must commit to which Ergo block was used; otherwise the keeper could pick favorable resolutions. | Manipulable race outcomes. | `distributePayout` takes `ergoBlockHash` as required arg; dispute window allows anyone to verify the hash matches what the Ergo race contract actually consumed (already encoded on Ergo). |
| **No DB means no analytics dashboard.** Team can't easily see "active users, daily TX count, treasury balance". | Operational blindness. | Public subgraph + Dune dashboard. Treats analytics as public infrastructure, not private data. |
| **Display names removal hurts UX.** | Players liked seeing "Andrius" on leaderboards. | Migrate to Ronin Name Service / ENS. If RNS isn't widely adopted, ship without display names initially; add opt-in pseudonym contract as v1.1. |
| **Migration confusion.** Existing alpha users have state in Supabase that won't carry forward to PoD launch. | Players angry at lost progress. | Document clearly: PoD launch is a fresh start. Phase 1 alpha is sunset. Consider a "founder NFT" mint for active alpha users as a goodwill gesture (no economic value, recognition only). |
| **Solidity audit timing.** Solidity contracts are out of scope here but the close-out depends on them being audited before mainnet. | Calendar risk. | Schedule Solidity audit in parallel with keeper development. Most TS work can be done against Saigon-deployed (un-audited) contracts; mainnet deploy waits for audit clearance. |

---

## Total Estimate

| Workstream | Days |
|---|---|
| A. Keeper bot refactor | 10–13 |
| B. Frontend reads-from-chain | 9–13 |
| C. Public read infrastructure | 3–4 |
| D. Decommission Phase 1 Supabase | 1–2 |
| E. Identity / display name cleanup | 0.5–1 |
| F. Admin function cleanup *(Solidity-side, not in scope)* | 0.5 |
| G. Keeper economics & open-source | 1.5–2.5 |
| H. Testing & deployment | 5–7 |
| **Total (non-Solidity)** | **~30–42 working days** |

Calendar time with one focused engineer: roughly 6–9 weeks. With two engineers splitting bot + frontend: 4–6 weeks.

This is the cost of the legal posture. A DB-backed version would ship in ~3 weeks. The extra month buys you the position that you're publishing infrastructure, not running a wagering protocol.

---

## Recommended Sequence

| # | Step | When | Blocks on |
|---|---|---|---|
| 0 | **Lock ABIs** for the 4 Ronin contracts even before they're deployed | Day 0 | Solidity design done |
| 1 | Decide verification model (Option 1 attestation+challenge vs Option 2 light-client) | Day 0 | Team decision |
| 2 | Stand up local Hardhat with stub contracts emitting the right events | Day 1 | Step 0 |
| 3 | Workstream A (keeper bot refactor) — parallel | Days 2–14 | Step 2 |
| 4 | Workstream B (frontend reads) — parallel | Days 2–14 | Step 0 (ABIs) |
| 5 | Workstream C (public read infra) — parallel | Days 2–6 | Step 0 |
| 6 | Workstream D (Phase 1 sunset) — late | Days 12–14 | A, B in flight |
| 7 | Workstream E (display names) — small task, anytime | — | none |
| 8 | Workstream G (keeper open-source) | Days 10–14 | A close to done |
| 9 | Saigon E2E (workstream H1) | Days 15–18 | Solidity on Saigon |
| 10 | Production deploy (workstream H3) | Days 19–21 | Solidity mainnet + audit |
| 11 | Beta launch (workstream H4) | Day 22+ | All prior |

Critical path: ABI lock → keeper refactor → Saigon E2E → mainnet deploy. ~22 working days end-to-end on the critical path; the rest can run in parallel.

---

## What to Do First (this week)

1. **Lock the 4 Solidity ABIs** even in draft form. Without this, no parallel work is possible.
2. **Decide Option 1 vs Option 2** for the verification model.
3. **Decide migration story** for the Phase 1 alpha users — fresh start or carry-forward.
4. **Provision Ronin keeper wallet** (one-time setup; needs ~5 RON float for testnet).
5. **Schedule Solidity audit** so it runs in parallel with the keeper/frontend work.

Everything else flows from those four decisions.

---

## What's Out of Scope Here (handled elsewhere)

- Solidity contract source, audit, and deploy
- rCYPX ERC-20 token launch (deferred per `PLAN-RONIN-expansion.md` Phase 3)
- Solidity treasury contract (Phase 4)
- WalletConnect v2 / mobile-specific Ronin signing (a separate UX workstream)
- Marketing, community, beta-tester acquisition

---

## Open Questions for the Team

These are decisions that block close-out work but I can't make them solo:

1. **Verification model** — Option 1 (attestation + challenge) or Option 2 (light-client)?
2. **Race-resolution code path** — port Scala `RaceResolutionTxBuilder` to TS, or run a small Scala helper service that the keeper calls?
3. **Display names** — drop entirely, migrate to RNS, or build opt-in pseudonym contract?
4. **Phase 1 sunset** — hard cutover or parallel running with PoD on a separate URL?
5. **Keeper bounty source** — does the bounty come from race fees (reduces winner pot) or from a separate keeper-funding pool seeded at launch?
6. **Admin function survival** — which admin functions absolutely have to exist (and behind Timelock)? Which can be removed entirely (parameter baked at deploy)?
7. **Multi-keeper economics** — first-come-first-served (losers pay gas for reverts) or some commit-reveal coordination?

Answers to these collapse 1–2 weeks of uncertainty.
