/**
 * Sprint 4 — Race Box creation (admin TX builder).
 *
 * Creates a new Race Box at RACE_CONTRACT_ERGOTREE with:
 *   - R4: Coll[Long] — 7 race parameters
 *   - R5: Coll[Coll[Byte]] — empty (snapshots, populated during entry)
 *   - R6: Coll[Coll[Byte]] — empty (payout addresses, populated during entry)
 *
 * R4 layout:
 *   [0] seasonNftIdHash   — byteArrayToLong(blake2b256(seasonNftId).slice(0, 8))
 *   [1] raceTypeId        — 0-indexed into Season Box R8 weight rows
 *   [2] maxEntries        — max entrants
 *   [3] deadlineHeight    — entry deadline block height
 *   [4] entryFeeNanoerg   — fee per entry
 *   [5] rarityClassId     — 0=open, 1=rookie, 2=contender, 3=champion
 *   [6] classWeight       — LP multiplier for class races
 *
 * TX structure:
 *   Inputs:  [AdminWalletBox]
 *   Outputs: [RaceBox, Change, MinerFee]
 */

import type { ErgoBoxAsset } from '../types';
import {
  sigmaEncodeCollLong,
  sigmaEncodeCollCollByte,
  bytesToHex,
} from '../sigma';
import {
  getUserUtxos,
  getChangeAddress,
  minerFeeOutput,
  sumUtxoValue,
  TX_FEE,
  MIN_BOX_VALUE,
} from './shared';
import { RACE_CONTRACT_ERGOTREE } from '../constants';

export interface RaceConfig {
  /** seasonNftIdHash — pre-computed: byteArrayToLong(blake2b256(seasonNftId)[0:8]) */
  seasonNftIdHash: bigint;
  /** 0-indexed race type (into Season R8 weight rows) */
  raceTypeId: bigint;
  /** Max entrants */
  maxEntries: bigint;
  /** Entry deadline block height */
  deadlineHeight: bigint;
  /** Entry fee in nanoERG */
  entryFeeNanoerg: bigint;
  /** 0=open, 1=rookie, 2=contender, 3=champion */
  rarityClassId: bigint;
  /** LP multiplier for class races (0 for open) */
  classWeight: bigint;
}

export interface RaceCreateTxParams {
  raceConfig: RaceConfig;
  /** nanoERG value for the Race Box (minimum box value) */
  raceBoxValue?: bigint;
  currentHeight: number;
}

export async function buildRaceCreateTx(params: RaceCreateTxParams) {
  const {
    raceConfig,
    raceBoxValue = BigInt(MIN_BOX_VALUE),
    currentHeight,
  } = params;

  const totalNeeded = raceBoxValue + BigInt(TX_FEE) + BigInt(MIN_BOX_VALUE);
  const userUtxos = await getUserUtxos(totalNeeded);
  const changeAddress = await getChangeAddress();
  const changeErgoTree = addressToErgoTree(changeAddress);

  const inputs = userUtxos.map((box) => ({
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

  // R4: Coll[Long] — 7 race params
  const r4 = sigmaEncodeCollLong([
    raceConfig.seasonNftIdHash,
    raceConfig.raceTypeId,
    raceConfig.maxEntries,
    raceConfig.deadlineHeight,
    raceConfig.entryFeeNanoerg,
    raceConfig.rarityClassId,
    raceConfig.classWeight,
  ]);

  // R5, R6: empty Coll[Coll[Byte]]
  const emptyCollCollByte = sigmaEncodeCollCollByte([]);

  // Output[0]: Race Box
  const raceBox = {
    value: raceBoxValue.toString(),
    ergoTree: RACE_CONTRACT_ERGOTREE,
    assets: [] as ErgoBoxAsset[],
    additionalRegisters: {
      R4: r4,
      R5: emptyCollCollByte,
      R6: emptyCollCollByte,
    },
    creationHeight: currentHeight,
  };

  // Output[1]: Change
  const userTotal = sumUtxoValue(userUtxos);
  const changeValue = userTotal - raceBoxValue - BigInt(TX_FEE);
  const userTokens = collectTokens(userUtxos);

  const outputs: Array<{
    value: string;
    ergoTree: string;
    assets: ErgoBoxAsset[];
    additionalRegisters: Record<string, string>;
    creationHeight: number;
  }> = [raceBox];

  if (changeValue > BigInt(MIN_BOX_VALUE)) {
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
    inputs,
    dataInputs: [],
    outputs,
  };
}

// ── Helpers ──────────────────────────────────────────────────────

function addressToErgoTree(address: string): string {
  const decoded = base58DecodeLocal(address);
  return bytesToHex(decoded.slice(1, 37));
}

function collectTokens(utxos: { assets: ErgoBoxAsset[] }[]): ErgoBoxAsset[] {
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
