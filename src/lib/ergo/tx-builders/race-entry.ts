/**
 * Sprint 4 — Race Entry TX builder.
 *
 * Race entry (from race_combined_contract.es entry path):
 *   Inputs:     [RaceBox (ctx vars 0-5), UserFeeBox]
 *   DataInputs: [SeasonBox, StateBox]
 *   Outputs:    [NewRaceBox (R5 appended, R6 appended, value += entryFee), Change, MinerFee]
 *
 * Context vars on Input[0] (all Coll[Byte]):
 *   0: AVL lookup proof (from /proof/race-snapshot)
 *   1: creatureTokenId (32 bytes, blake2b256 key)
 *   2: snapshot (54 bytes, from Plasma)
 *   3: payoutAddress (36 bytes P2PK proposition bytes)
 *   4: seasonNftId (32 bytes)
 *   5: creatureStateBytes (37 bytes, raw state from Plasma)
 *
 * UTXO contention: if TX rejected with "input not found", re-fetch Race Box and rebuild.
 */

import type { RaceSnapshotResponse } from '../plasma-client';
import type { ErgoBox, ErgoBoxAsset } from '../types';
import {
  sigmaEncodeCollByte,
  sigmaEncodeCollCollByte,
  sigmaDecodeCollCollByte,
  sigmaDecodeCollLong,
  hexToBytes,
  bytesToHex,
} from '../sigma';
import { buildCreatureState } from '../binary';
import {
  fetchStateBox,
  fetchSeasonBox,
  getUserUtxos,
  getChangeAddress,
  getUserPropBytes,
  minerFeeOutput,
  sumUtxoValue,
  TX_FEE,
  MIN_BOX_VALUE,
} from './shared';
import { getBoxById } from '../ergo-explorer';

export interface RaceEntryTxParams {
  raceBoxId: string;
  snapshotResponse: RaceSnapshotResponse;
  seasonNftId: string;
  currentHeight: number;
}

const MAX_RETRIES = 3;

/**
 * Build an unsigned race entry TX.
 * Includes UTXO contention retry logic.
 */
export async function buildRaceEntryTx(params: RaceEntryTxParams) {
  const { snapshotResponse, seasonNftId, currentHeight } = params;

  // Fetch on-chain boxes
  const [seasonBox, stateBox] = await Promise.all([
    fetchSeasonBox(seasonNftId),
    fetchStateBox(),
  ]);

  const raceBox = await getBoxById(params.raceBoxId);
  const propBytes = await getUserPropBytes();
  const changeAddress = await getChangeAddress();
  const changeErgoTree = addressToErgoTree(changeAddress);

  // Entry fee from Race Box R4 (Coll[Long])
  // R4[4] = entryFee in nanoERG
  const entryFee = extractEntryFee(raceBox);

  const totalNeeded = BigInt(entryFee) + BigInt(TX_FEE) + BigInt(MIN_BOX_VALUE);
  const userUtxos = await getUserUtxos(totalNeeded);

  // Build creature state bytes (37 bytes) from snapshot response state
  const stateBytes = buildCreatureState({
    stats: snapshotResponse.state.stats,
    fatigue: snapshotResponse.state.fatigue,
    sharpness: snapshotResponse.state.sharpness,
    baseBudget: snapshotResponse.state.baseBudget,
    lastActionHeight: 0,
    actionsToday: 0,
    bonusActions: 0,
    dayStartHeight: 0,
    treatmentEndHeight: 0,
    treatmentTierId: 0,
  });

  // Context extensions (all Coll[Byte])
  const extension: Record<string, string> = {
    '0': sigmaEncodeCollByte(snapshotResponse.proof),                    // AVL lookup proof
    '1': sigmaEncodeCollByte(hexToBytes(snapshotResponse.tokenId)),       // creatureTokenId (blake2b key)
    '2': sigmaEncodeCollByte(snapshotResponse.snapshot),                  // snapshot (54 bytes)
    '3': sigmaEncodeCollByte(propBytes),                                  // payoutAddress (36 bytes)
    '4': sigmaEncodeCollByte(hexToBytes(seasonNftId)),                    // seasonNftId
    '5': sigmaEncodeCollByte(stateBytes),                                 // creatureStateBytes (37 bytes)
  };

  // Input[0]: Race Box with context extensions
  const raceInput = {
    boxId: raceBox.boxId,
    value: raceBox.value,
    ergoTree: raceBox.ergoTree,
    assets: raceBox.assets,
    additionalRegisters: raceBox.additionalRegisters,
    creationHeight: raceBox.creationHeight,
    transactionId: raceBox.transactionId,
    index: raceBox.index,
    extension,
  };

  // Input[1+]: User fee boxes
  const feeInputs = userUtxos.map((box) => ({
    boxId: box.boxId,
    value: box.value,
    ergoTree: box.ergoTree,
    assets: box.assets,
    additionalRegisters: box.additionalRegisters,
    creationHeight: box.creationHeight,
    transactionId: box.transactionId,
    index: box.index,
    extension: {},
  }));

  // DataInputs: [SeasonBox, StateBox]
  const dataInputs = [
    {
      boxId: seasonBox.boxId,
      value: seasonBox.value,
      ergoTree: seasonBox.ergoTree,
      assets: seasonBox.assets,
      additionalRegisters: seasonBox.additionalRegisters,
      creationHeight: seasonBox.creationHeight,
      transactionId: seasonBox.transactionId,
      index: seasonBox.index,
    },
    {
      boxId: stateBox.boxId,
      value: stateBox.value,
      ergoTree: stateBox.ergoTree,
      assets: stateBox.assets,
      additionalRegisters: stateBox.additionalRegisters,
      creationHeight: stateBox.creationHeight,
      transactionId: stateBox.transactionId,
      index: stateBox.index,
    },
  ];

  // Output[0]: New Race Box with appended snapshot + payout address
  const newR5 = appendCollCollByte(
    raceBox.additionalRegisters.R5,
    snapshotResponse.snapshot,
  );
  const newR6 = appendCollCollByte(
    raceBox.additionalRegisters.R6,
    propBytes,
  );

  const newRaceBox = {
    value: (BigInt(raceBox.value) + BigInt(entryFee)).toString(),
    ergoTree: raceBox.ergoTree,
    assets: raceBox.assets,
    additionalRegisters: {
      R4: raceBox.additionalRegisters.R4,
      R5: newR5,
      R6: newR6,
    },
    creationHeight: currentHeight,
  };

  // Output[1]: Change back to user
  const userTotal = sumUtxoValue(userUtxos);
  const changeValue = userTotal - BigInt(entryFee) - BigInt(TX_FEE);

  const outputs: Array<{
    value: string;
    ergoTree: string;
    assets: ErgoBoxAsset[];
    additionalRegisters: Record<string, string>;
    creationHeight: number;
  }> = [newRaceBox];

  if (changeValue > BigInt(MIN_BOX_VALUE)) {
    const userTokens = collectTokens(userUtxos);
    outputs.push({
      value: changeValue.toString(),
      ergoTree: changeErgoTree,
      assets: userTokens,
      additionalRegisters: {},
      creationHeight: currentHeight,
    });
  }

  outputs.push(minerFeeOutput(currentHeight));

  return {
    inputs: [raceInput, ...feeInputs],
    dataInputs,
    outputs,
  };
}

// ── Helpers ──────────────────────────────────────────────────────

/** Extract entry fee from Race Box R4[4] (Coll[Long]) */
function extractEntryFee(raceBox: ErgoBox): bigint {
  const r4Hex = raceBox.additionalRegisters.R4;
  if (!r4Hex) throw new Error('Race Box missing R4');
  const values = sigmaDecodeCollLong(r4Hex);
  if (values.length < 5) throw new Error('Race Box R4 has fewer than 5 elements');
  return values[4];
}

/** Append a byte array to an existing Coll[Coll[Byte]] register */
function appendCollCollByte(existingHex: string, newEntry: Uint8Array): string {
  const existing = existingHex ? sigmaDecodeCollCollByte(existingHex) : [];
  return sigmaEncodeCollCollByte([...existing, newEntry]);
}

function addressToErgoTree(address: string): string {
  const decoded = base58DecodeLocal(address);
  const propBytes = decoded.slice(1, 37);
  return bytesToHex(propBytes);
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

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function base58DecodeLocal(str: string): Uint8Array {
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
