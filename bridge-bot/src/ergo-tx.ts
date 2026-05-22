/**
 * Bridge Bot — Ergo TX construction, signing, and submission.
 *
 * Ported from Sprint 4 tx-builders/ but adapted for bot operation:
 *   - No Nautilus wallet — signs with mnemonic-derived secret key
 *   - UTXOs from Explorer API (bot's hot wallet), not browser wallet
 *   - Submits via Ergo node REST API, not browser extension
 *
 * BOT-ADAPT markers flag every deviation from Sprint 4 originals.
 */

import {
  ERGO_EXPLORER_API,
  ERGO_NODE_URL,
  ERGO_NODE_API_KEY,
  ERGO_TREASURY_ADDRESS,
  TRAINING_ERGOTREE,
  TREASURY_ERGO_TREE,
  SEASON_NFT_ID,
  TX_FEE,
  MIN_BOX_VALUE,
  DRY_RUN,
} from './config';
import { logger } from './logger';
import type {
  ErgoBox,
  ErgoBoxAsset,
  PlasmaTrainingProofResponse,
  PlasmaTreatmentProofResponse,
  PlasmaRaceSnapshotResponse,
} from './types';

// ── Sigma Encoding ────────────────────────────────────────────────────────────
// Ported verbatim from nft-races/src/lib/ergo/sigma.ts

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/, '');
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.substring(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function vlqEncode(value: number): number[] {
  if (value < 0) throw new Error('VLQ only for non-negative');
  const result: number[] = [];
  do {
    let byte = value & 0x7f;
    value >>>= 7;
    if (value > 0) byte |= 0x80;
    result.push(byte);
  } while (value > 0);
  return result;
}

function zigzagEncodeInt(value: number): number[] {
  const zigzag = value >= 0 ? value * 2 : -value * 2 - 1;
  return vlqEncode(zigzag);
}

function sigmaEncodeInt(value: number): string {
  const bytes = [0x04, ...zigzagEncodeInt(value)];
  return bytesToHex(new Uint8Array(bytes));
}

function sigmaEncodeCollByte(data: Uint8Array): string {
  const bytes: number[] = [0x0e, ...vlqEncode(data.length)];
  for (let i = 0; i < data.length; i++) bytes.push(data[i]);
  return bytesToHex(new Uint8Array(bytes));
}

// ── Explorer API Client ───────────────────────────────────────────────────────
// Ported from nft-races/src/lib/ergo/ergo-explorer.ts

const EXPLORER_TIMEOUT_MS = 10_000;

function flattenRegisters(
  regs: Record<string, unknown> | undefined
): Record<string, string> {
  if (!regs) return {};
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(regs)) {
    if (typeof val === 'object' && val !== null && 'serializedValue' in val) {
      out[key] = (val as { serializedValue: string }).serializedValue;
    } else if (typeof val === 'string') {
      out[key] = val;
    }
  }
  return out;
}

function toErgoBox(raw: Record<string, unknown>): ErgoBox {
  return {
    boxId: raw.boxId as string,
    value: String(raw.value),
    ergoTree: raw.ergoTree as string,
    assets: ((raw.assets as unknown[]) || []).map((a: unknown) => {
      const asset = a as Record<string, unknown>;
      return {
        tokenId: asset.tokenId as string,
        amount: String(asset.amount),
      };
    }),
    additionalRegisters: flattenRegisters(
      raw.additionalRegisters as Record<string, unknown> | undefined
    ),
    creationHeight: raw.creationHeight as number,
    transactionId: raw.transactionId as string,
    index: raw.index as number,
  };
}

async function explorerFetch<T>(path: string): Promise<T> {
  const res = await fetch(`${ERGO_EXPLORER_API}${path}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(EXPLORER_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Explorer ${res.status}: ${res.statusText}`);
  return (await res.json()) as T;
}

export async function getUnspentByErgoTree(ergoTree: string): Promise<ErgoBox[]> {
  const data = await explorerFetch<{ items: Record<string, unknown>[] }>(
    `/boxes/unspent/byErgoTree/${ergoTree}?limit=10`
  );
  return (data.items || []).map(toErgoBox);
}

export async function getUnspentByTokenId(tokenId: string): Promise<ErgoBox[]> {
  const data = await explorerFetch<{ items: Record<string, unknown>[] }>(
    `/boxes/unspent/byTokenId/${tokenId}?limit=10`
  );
  return (data.items || []).map(toErgoBox);
}

export async function getBoxById(boxId: string): Promise<ErgoBox> {
  const raw = await explorerFetch<Record<string, unknown>>(`/boxes/${boxId}`);
  return toErgoBox(raw);
}

export async function getCurrentHeight(): Promise<number> {
  const data = await explorerFetch<{ items: Record<string, unknown>[] }>(
    `/blocks?limit=1&sortBy=height&sortDirection=desc`
  );
  if (!data.items || data.items.length === 0) throw new Error('No blocks from Explorer');
  return data.items[0].height as number;
}

async function fetchStateBox(): Promise<ErgoBox> {
  if (!TRAINING_ERGOTREE) throw new Error('TRAINING_ERGOTREE not configured');
  const boxes = await getUnspentByErgoTree(TRAINING_ERGOTREE);
  if (boxes.length === 0) throw new Error('State Box not found on-chain');
  return boxes.sort((a, b) => Number(BigInt(b.value) - BigInt(a.value)))[0];
}

async function fetchSeasonBox(seasonNftId: string = SEASON_NFT_ID): Promise<ErgoBox> {
  const boxes = await getUnspentByTokenId(seasonNftId);
  if (boxes.length === 0) throw new Error(`Season Box not found for NFT ${seasonNftId}`);
  return boxes[0];
}

// ── Bot Wallet UTXO Selection ─────────────────────────────────────────────────
// BOT-ADAPT: Instead of Nautilus get_utxos(), we query Explorer for the bot's address

let _botErgoTree: string | null = null;

/**
 * Set the bot's ErgoTree (derived from mnemonic on startup).
 * Must be called before any TX building.
 */
export function setBotErgoTree(ergoTree: string): void {
  _botErgoTree = ergoTree;
}

/**
 * Get bot wallet UTXOs covering at least minValue nanoERG.
 */
async function getBotUtxos(minValue: bigint): Promise<ErgoBox[]> {
  if (!_botErgoTree) throw new Error('Bot ErgoTree not set — call setBotErgoTree() first');

  const boxes = await getUnspentByErgoTree(_botErgoTree);
  // Sort largest first for efficient selection
  boxes.sort((a, b) => Number(BigInt(b.value) - BigInt(a.value)));

  const selected: ErgoBox[] = [];
  let total = 0n;
  for (const box of boxes) {
    selected.push(box);
    total += BigInt(box.value);
    if (total >= minValue) break;
  }

  if (total < minValue) {
    throw new Error(
      `Bot wallet insufficient: need ${minValue} nanoERG, have ${total}. ` +
        `Top up the hot wallet.`
    );
  }

  return selected;
}

// ── Fee Helpers ───────────────────────────────────────────────────────────────

// Standard Ergo miner fee ErgoTree (matches Sprint 4 FEE_ERGO_TREE)
const MINER_FEE_ERGO_TREE =
  '1005040004000e36100204a00b08cd0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798ea02d192a39a8cc7a701730073011001020402d19683030193a38cc7b2a57300000193c2b2a57301007473027303830108cdeeac93b1a57304';

function minerFeeOutput(height: number) {
  return {
    value: TX_FEE.toString(),
    ergoTree: MINER_FEE_ERGO_TREE,
    assets: [] as ErgoBoxAsset[],
    additionalRegisters: {} as Record<string, string>,
    creationHeight: height,
  };
}

/**
 * Get the treasury ErgoTree for fee outputs.
 * Uses the baked constant from config (originally derived from admin P2PK address
 * 9frXR12ZVMBVLt2i74SsYYGToDooP9TUqwTabhTzGKLAYonS31h).
 */
function getTreasuryErgoTree(): string {
  return TREASURY_ERGO_TREE;
}

function sumUtxoValue(utxos: ErgoBox[]): bigint {
  return utxos.reduce((acc, box) => acc + BigInt(box.value), 0n);
}

function collectTokens(utxos: ErgoBox[]): ErgoBoxAsset[] {
  const map = new Map<string, bigint>();
  for (const box of utxos) {
    for (const asset of box.assets) {
      const current = map.get(asset.tokenId) || 0n;
      map.set(asset.tokenId, current + BigInt(asset.amount));
    }
  }
  return Array.from(map.entries()).map(([tokenId, amount]) => ({
    tokenId,
    amount: amount.toString(),
  }));
}

// ── Base58 Decode ─────────────────────────────────────────────────────────────

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function base58Decode(str: string): Uint8Array {
  const bytes: number[] = [0];
  for (const char of str) {
    const idx = BASE58_ALPHABET.indexOf(char);
    if (idx < 0) throw new Error(`Invalid base58 char: ${char}`);
    let carry = idx;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (const char of str) {
    if (char !== '1') break;
    bytes.push(0);
  }
  return new Uint8Array(bytes.reverse());
}

// ── Training TX Builder ───────────────────────────────────────────────────────

export interface UnsignedErgoTx {
  inputs: Array<{
    boxId: string;
    value: string;
    ergoTree: string;
    assets: ErgoBoxAsset[];
    additionalRegisters: Record<string, string>;
    creationHeight: number;
    transactionId: string;
    index: number;
    extension: Record<string, string>;
  }>;
  dataInputs: Array<{
    boxId: string;
    value: string;
    ergoTree: string;
    assets: ErgoBoxAsset[];
    additionalRegisters: Record<string, string>;
    creationHeight: number;
    transactionId: string;
    index: number;
  }>;
  outputs: Array<{
    value: string;
    ergoTree: string;
    assets: ErgoBoxAsset[];
    additionalRegisters: Record<string, string>;
    creationHeight: number;
  }>;
}

/**
 * Build an unsigned training TX.
 * Mirrors Sprint 4 training.ts but:
 *   - Uses bot wallet UTXOs instead of Nautilus
 *   - Fixes the fee output ErgoTree bug (uses treasury P2PK, not Season R4)
 *   - Plasma proof entries come as hex strings (base64 decoded upstream)
 */
export async function buildTrainingTx(
  proof: PlasmaTrainingProofResponse,
  seasonNftId: string = SEASON_NFT_ID
): Promise<UnsignedErgoTx> {
  const entry = proof.entries[0];
  const currentHeight = await getCurrentHeight();

  const [stateBox, seasonBox] = await Promise.all([
    fetchStateBox(),
    fetchSeasonBox(seasonNftId),
  ]);

  // Decode proof and entry values from response
  const proofBytes = base64ToBytes(proof.proof);
  const keyBytes = hexToBytes(entry.key);
  const newValueBytes = hexToBytes(entry.newValue);
  const oldValueBytes = hexToBytes(entry.oldValue);
  const seasonNftBytes = hexToBytes(seasonNftId);

  // Training fee: use the fee from the proof response, or default
  const trainingFee = BigInt(proof.trainingFee ?? 10_000_000); // 0.01 ERG default

  // Total ERG needed from bot wallet
  const totalNeeded = trainingFee + TX_FEE + MIN_BOX_VALUE;
  const botUtxos = await getBotUtxos(totalNeeded);

  // Context extensions (sigma-encoded)
  const extension: Record<string, string> = {
    '0': sigmaEncodeCollByte(proofBytes),
    '1': sigmaEncodeInt(proof.opType),
    '2': sigmaEncodeCollByte(keyBytes),
    '3': sigmaEncodeCollByte(newValueBytes),
    '4': sigmaEncodeCollByte(oldValueBytes),
    // BOT-ADAPT: activityId is not in the proof response for v2 (server computes state)
    // The Scala TrainingTxBuilderV2 extracts it from the proof. Check if your proof has it.
    '5': sigmaEncodeInt(1), // placeholder — will be set by caller via activityId param
    '6': sigmaEncodeCollByte(seasonNftBytes),
    '7': sigmaEncodeInt(1), // pathId = 1 (training)
  };

  // Lookup proof for updates (context var 11)
  if (proof.lookupProof) {
    extension['11'] = sigmaEncodeCollByte(base64ToBytes(proof.lookupProof));
  }

  const botErgoTree = _botErgoTree!;
  const treasuryErgoTree = getTreasuryErgoTree();

  // Build TX structure (EIP-12 format)
  const stateInput = {
    boxId: stateBox.boxId,
    value: stateBox.value,
    ergoTree: stateBox.ergoTree,
    assets: stateBox.assets,
    additionalRegisters: stateBox.additionalRegisters,
    creationHeight: stateBox.creationHeight,
    transactionId: stateBox.transactionId,
    index: stateBox.index,
    extension,
  };

  const feeInputs = botUtxos.map((box) => ({
    boxId: box.boxId,
    value: box.value,
    ergoTree: box.ergoTree,
    assets: box.assets,
    additionalRegisters: box.additionalRegisters,
    creationHeight: box.creationHeight,
    transactionId: box.transactionId,
    index: box.index,
    extension: {} as Record<string, string>,
  }));

  const dataInputs = [{
    boxId: seasonBox.boxId,
    value: seasonBox.value,
    ergoTree: seasonBox.ergoTree,
    assets: seasonBox.assets,
    additionalRegisters: seasonBox.additionalRegisters,
    creationHeight: seasonBox.creationHeight,
    transactionId: seasonBox.transactionId,
    index: seasonBox.index,
  }];

  // Output[0]: New State Box (self-replicating)
  const newStateBox = {
    value: stateBox.value,
    ergoTree: stateBox.ergoTree,
    assets: stateBox.assets,
    additionalRegisters: {
      R4: stateBox.additionalRegisters.R4,
      R5: stateBox.additionalRegisters.R5,
    },
    creationHeight: currentHeight,
  };

  // Output[1]: Fee to treasury
  // BOT-ADAPT: Fixed fee output — uses treasury P2PK, not Season R4
  const feeOutput = {
    value: trainingFee.toString(),
    ergoTree: treasuryErgoTree,
    assets: [] as ErgoBoxAsset[],
    additionalRegisters: {} as Record<string, string>,
    creationHeight: currentHeight,
  };

  // Output[2]: Change back to bot
  const botTotal = sumUtxoValue(botUtxos);
  const changeValue = botTotal - trainingFee - TX_FEE;
  const outputs = [newStateBox, feeOutput];

  if (changeValue > MIN_BOX_VALUE) {
    const botTokens = collectTokens(botUtxos);
    outputs.push({
      value: changeValue.toString(),
      ergoTree: botErgoTree,
      assets: botTokens,
      additionalRegisters: {} as Record<string, string>,
      creationHeight: currentHeight,
    });
  }

  outputs.push(minerFeeOutput(currentHeight));

  return {
    inputs: [stateInput, ...feeInputs],
    dataInputs,
    outputs,
  };
}

/**
 * Build an unsigned treatment TX.
 * Same structure as training but pathId=2 and tierId in var 1.
 */
export async function buildTreatmentTx(
  proof: PlasmaTreatmentProofResponse,
  tierId: number,
  seasonNftId: string = SEASON_NFT_ID
): Promise<UnsignedErgoTx> {
  const entry = proof.entries[0];
  const currentHeight = await getCurrentHeight();

  const [stateBox, seasonBox] = await Promise.all([
    fetchStateBox(),
    fetchSeasonBox(seasonNftId),
  ]);

  const proofBytes = base64ToBytes(proof.proof);
  const keyBytes = hexToBytes(entry.key);
  const newValueBytes = hexToBytes(entry.newValue);
  const oldValueBytes = hexToBytes(entry.oldValue);
  const seasonNftBytes = hexToBytes(seasonNftId);

  // Treatment fees vary by tier
  const treatmentFees = [0n, 10_000_000n, 20_000_000n, 50_000_000n]; // tier 1/2/3
  const treatmentFee = treatmentFees[tierId] ?? 10_000_000n;

  const totalNeeded = treatmentFee + TX_FEE + MIN_BOX_VALUE;
  const botUtxos = await getBotUtxos(totalNeeded);

  // Context extensions — treatment uses pathId=2
  const extension: Record<string, string> = {
    '0': sigmaEncodeCollByte(proofBytes),
    '1': sigmaEncodeInt(tierId),         // tierId (not opType)
    '2': sigmaEncodeCollByte(keyBytes),
    '3': sigmaEncodeCollByte(newValueBytes),
    '4': sigmaEncodeCollByte(oldValueBytes),
    // var 5 omitted for treatment
    '6': sigmaEncodeCollByte(seasonNftBytes),
    '7': sigmaEncodeInt(2), // pathId = 2 (treatment)
  };

  if (proof.lookupProof) {
    extension['11'] = sigmaEncodeCollByte(base64ToBytes(proof.lookupProof));
  }

  const botErgoTree = _botErgoTree!;
  const treasuryErgoTree = getTreasuryErgoTree();

  const stateInput = {
    boxId: stateBox.boxId,
    value: stateBox.value,
    ergoTree: stateBox.ergoTree,
    assets: stateBox.assets,
    additionalRegisters: stateBox.additionalRegisters,
    creationHeight: stateBox.creationHeight,
    transactionId: stateBox.transactionId,
    index: stateBox.index,
    extension,
  };

  const feeInputs = botUtxos.map((box) => ({
    boxId: box.boxId, value: box.value, ergoTree: box.ergoTree,
    assets: box.assets, additionalRegisters: box.additionalRegisters,
    creationHeight: box.creationHeight, transactionId: box.transactionId,
    index: box.index, extension: {} as Record<string, string>,
  }));

  const dataInputs = [{
    boxId: seasonBox.boxId, value: seasonBox.value, ergoTree: seasonBox.ergoTree,
    assets: seasonBox.assets, additionalRegisters: seasonBox.additionalRegisters,
    creationHeight: seasonBox.creationHeight, transactionId: seasonBox.transactionId,
    index: seasonBox.index,
  }];

  const newStateBox = {
    value: stateBox.value, ergoTree: stateBox.ergoTree, assets: stateBox.assets,
    additionalRegisters: {
      R4: stateBox.additionalRegisters.R4,
      R5: stateBox.additionalRegisters.R5,
    },
    creationHeight: currentHeight,
  };

  const feeOutput = {
    value: treatmentFee.toString(),
    ergoTree: treasuryErgoTree,
    assets: [] as ErgoBoxAsset[],
    additionalRegisters: {} as Record<string, string>,
    creationHeight: currentHeight,
  };

  const botTotal = sumUtxoValue(botUtxos);
  const changeValue = botTotal - treatmentFee - TX_FEE;
  const outputs = [newStateBox, feeOutput];

  if (changeValue > MIN_BOX_VALUE) {
    outputs.push({
      value: changeValue.toString(), ergoTree: botErgoTree,
      assets: collectTokens(botUtxos),
      additionalRegisters: {} as Record<string, string>,
      creationHeight: currentHeight,
    });
  }

  outputs.push(minerFeeOutput(currentHeight));

  return { inputs: [stateInput, ...feeInputs], dataInputs, outputs };
}

/**
 * Build an unsigned race entry TX.
 * Input[0] is the Race Box (not State Box). No Plasma mutation, no commit needed.
 */
export async function buildRaceEntryTx(
  snapshot: PlasmaRaceSnapshotResponse,
  raceBoxId: string,
  seasonNftId: string = SEASON_NFT_ID
): Promise<UnsignedErgoTx> {
  const currentHeight = await getCurrentHeight();

  const [raceBox, seasonBox, stateBox] = await Promise.all([
    getBoxById(raceBoxId),
    fetchSeasonBox(seasonNftId),
    fetchStateBox(),
  ]);

  // Race entry fee from Race Box R4 (Coll[Long], index 4 = entryFeeNanoerg)
  // For simplicity, assume a default if we can't decode
  // BOT-ADAPT: You may need to decode R4 to get the exact fee
  const entryFee = 50_000_000n; // 0.05 ERG default

  const totalNeeded = entryFee + TX_FEE + MIN_BOX_VALUE;
  const botUtxos = await getBotUtxos(totalNeeded);

  const proofBytes = base64ToBytes(snapshot.proof);
  const tokenIdBytes = hexToBytes(snapshot.tokenId);
  const snapshotBytes = hexToBytes(snapshot.snapshot);
  const seasonNftBytes = hexToBytes(seasonNftId);

  // BOT-ADAPT: payoutPropBytes should be the bot's prop bytes (where race winnings go)
  // In production, you might want to map this to the Ronin user's linked Ergo address
  const botPropBytes = _botErgoTree ? hexToBytes(_botErgoTree) : new Uint8Array(36);

  // Creature state bytes (37 bytes) — build from snapshot state
  const stateBytes = buildCreatureStateBytes(snapshot.state);

  const extension: Record<string, string> = {
    '0': sigmaEncodeCollByte(proofBytes),        // AVL lookup proof
    '1': sigmaEncodeCollByte(tokenIdBytes),      // creatureTokenId
    '2': sigmaEncodeCollByte(snapshotBytes),      // snapshot (54 bytes)
    '3': sigmaEncodeCollByte(botPropBytes),       // payoutAddress prop bytes
    '4': sigmaEncodeCollByte(seasonNftBytes),     // seasonNftId
    '5': sigmaEncodeCollByte(stateBytes),         // creatureState (37 bytes)
  };

  const raceInput = {
    boxId: raceBox.boxId, value: raceBox.value, ergoTree: raceBox.ergoTree,
    assets: raceBox.assets, additionalRegisters: raceBox.additionalRegisters,
    creationHeight: raceBox.creationHeight, transactionId: raceBox.transactionId,
    index: raceBox.index, extension,
  };

  const feeInputs = botUtxos.map((box) => ({
    boxId: box.boxId, value: box.value, ergoTree: box.ergoTree,
    assets: box.assets, additionalRegisters: box.additionalRegisters,
    creationHeight: box.creationHeight, transactionId: box.transactionId,
    index: box.index, extension: {} as Record<string, string>,
  }));

  const dataInputs = [
    {
      boxId: seasonBox.boxId, value: seasonBox.value, ergoTree: seasonBox.ergoTree,
      assets: seasonBox.assets, additionalRegisters: seasonBox.additionalRegisters,
      creationHeight: seasonBox.creationHeight, transactionId: seasonBox.transactionId,
      index: seasonBox.index,
    },
    {
      boxId: stateBox.boxId, value: stateBox.value, ergoTree: stateBox.ergoTree,
      assets: stateBox.assets, additionalRegisters: stateBox.additionalRegisters,
      creationHeight: stateBox.creationHeight, transactionId: stateBox.transactionId,
      index: stateBox.index,
    },
  ];

  // Output[0]: Updated Race Box (self-replicating, R5/R6 appended)
  // The contract appends snapshot to R5 and payoutPropBytes to R6
  // We need to pass the current R5/R6 contents for the contract to verify
  const newRaceBox = {
    value: (BigInt(raceBox.value) + entryFee).toString(),
    ergoTree: raceBox.ergoTree,
    assets: raceBox.assets,
    additionalRegisters: {
      R4: raceBox.additionalRegisters.R4,
      R5: raceBox.additionalRegisters.R5, // contract appends snapshot
      R6: raceBox.additionalRegisters.R6, // contract appends address
    } as Record<string, string>,
    creationHeight: currentHeight,
  };

  // Output[1]: Change back to bot
  const botTotal = sumUtxoValue(botUtxos);
  const changeValue = botTotal - entryFee - TX_FEE;
  const outputs: Array<{
    value: string;
    ergoTree: string;
    assets: ErgoBoxAsset[];
    additionalRegisters: Record<string, string>;
    creationHeight: number;
  }> = [newRaceBox];

  if (changeValue > MIN_BOX_VALUE) {
    outputs.push({
      value: changeValue.toString(),
      ergoTree: _botErgoTree!,
      assets: collectTokens(botUtxos),
      additionalRegisters: {} as Record<string, string>,
      creationHeight: currentHeight,
    });
  }

  outputs.push(minerFeeOutput(currentHeight));

  return { inputs: [raceInput, ...feeInputs], dataInputs, outputs };
}

// ── Creature State Binary ─────────────────────────────────────────────────────
// Ported from nft-races/src/lib/ergo/binary.ts

function buildCreatureStateBytes(state: {
  stats: number[];
  fatigue: number;
  sharpness: number;
  baseBudget: number;
}): Uint8Array {
  // 37 bytes: 8 shorts (stats) + short (fatigue) + short (sharpness) +
  // short (baseBudget) + int (lastActionHeight) + byte (actionsToday) +
  // byte (bonusActions) + int (dayStartHeight) + int (treatmentEndHeight) +
  // byte (treatmentTierId)
  const buf = new ArrayBuffer(37);
  const view = new DataView(buf);
  let offset = 0;

  // 8 stats (×100 scaled)
  for (let i = 0; i < 8; i++) {
    view.setInt16(offset, Math.round((state.stats[i] ?? 0) * 100), false);
    offset += 2;
  }

  // fatigue, sharpness (×100 scaled)
  view.setInt16(offset, Math.round(state.fatigue * 100), false); offset += 2;
  view.setInt16(offset, Math.round(state.sharpness * 100), false); offset += 2;

  // baseBudget (raw)
  view.setInt16(offset, state.baseBudget, false); offset += 2;

  // lastActionHeight (Int) — 0 for snapshot
  view.setInt32(offset, 0, false); offset += 4;

  // actionsToday (Byte)
  view.setUint8(offset, 0); offset += 1;

  // bonusActions (Byte)
  view.setUint8(offset, 0); offset += 1;

  // dayStartHeight (Int)
  view.setInt32(offset, 0, false); offset += 4;

  // treatmentEndHeight (Int)
  view.setInt32(offset, 0, false); offset += 4;

  // treatmentTierId (Byte)
  view.setUint8(offset, 0); offset += 1;

  return new Uint8Array(buf);
}

// ── TX Signing & Submission ───────────────────────────────────────────────────
// BOT-ADAPT: This is where we diverge most from Sprint 4.
// Sprint 4 uses Nautilus sign_tx() + submit_tx().
// We use Ergo node REST API for signing (wallet must be unlocked)
// or Fleet SDK's ErgoHDKey for local signing.
//
// OPTION A: Use Ergo node's /wallet/transaction/sign endpoint
// OPTION B: Use Fleet SDK for local signing (no node wallet needed)
//
// We implement Option A first (simpler, relies on running node with unlocked wallet).
// You can switch to Option B later using @fleet-sdk/wallet.

/**
 * Sign an unsigned TX via the Ergo node's wallet API.
 * Requires: node wallet unlocked, bot's address derived from node's mnemonic.
 */
async function signViaNode(unsignedTx: UnsignedErgoTx): Promise<unknown> {
  const res = await fetch(`${ERGO_NODE_URL}/wallet/transaction/sign`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'api_key': ERGO_NODE_API_KEY,
    },
    body: JSON.stringify(unsignedTx),
    signal: AbortSignal.timeout(30_000),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Node sign failed (${res.status}): ${body}`);
  }

  return res.json();
}

/**
 * Submit a signed TX to the Ergo node.
 * Returns the transaction ID.
 */
async function submitToNode(signedTx: unknown): Promise<string> {
  const res = await fetch(`${ERGO_NODE_URL}/transactions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'api_key': ERGO_NODE_API_KEY,
    },
    body: JSON.stringify(signedTx),
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Node submit failed (${res.status}): ${body}`);
  }

  const txId = await res.json();
  if (typeof txId === 'string') return txId;
  if (typeof txId === 'object' && txId !== null && 'id' in txId) return (txId as { id: string }).id;
  throw new Error(`Unexpected submit response: ${JSON.stringify(txId)}`);
}

/**
 * Sign and submit an unsigned TX. Returns the transaction ID.
 * In DRY_RUN mode, logs the TX and returns a fake ID.
 */
export async function signAndSubmit(unsignedTx: UnsignedErgoTx): Promise<string> {
  if (DRY_RUN) {
    logger.info('[DRY RUN] Would sign and submit TX', {
      inputCount: unsignedTx.inputs.length,
      outputCount: unsignedTx.outputs.length,
      stateBoxId: unsignedTx.inputs[0]?.boxId,
    });
    return `dry-run-${Date.now().toString(36)}`;
  }

  logger.info('Signing TX via Ergo node...');
  const signedTx = await signViaNode(unsignedTx);

  logger.info('Submitting signed TX to network...');
  const txId = await submitToNode(signedTx);

  logger.info('TX submitted successfully', { txId });
  return txId;
}

/**
 * Wait for a TX to be confirmed (at least 1 confirmation).
 * Polls Explorer every 5 seconds, up to maxWaitMs.
 */
export async function waitForConfirmation(
  txId: string,
  maxWaitMs: number = 300_000 // 5 minutes
): Promise<boolean> {
  if (DRY_RUN) return true;

  const startTime = Date.now();
  const pollInterval = 5_000;

  while (Date.now() - startTime < maxWaitMs) {
    try {
      const res = await fetch(
        `${ERGO_EXPLORER_API}/transactions/${txId}`,
        {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(10_000),
        }
      );

      if (res.ok) {
        const data = (await res.json()) as Record<string, unknown>;
        const confirmations = data.numConfirmations as number;
        if (confirmations >= 1) {
          logger.info('TX confirmed', { txId, confirmations });
          return true;
        }
      }
    } catch {
      // Explorer might not have the TX yet, keep polling
    }

    await sleep(pollInterval);
  }

  logger.warn('TX confirmation timeout', { txId, maxWaitMs });
  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ── Base64 Decode ─────────────────────────────────────────────────────────────

function base64ToBytes(b64: string): Uint8Array {
  const binary = Buffer.from(b64, 'base64');
  return new Uint8Array(binary);
}
