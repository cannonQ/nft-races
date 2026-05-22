/**
 * Sprint 4 — Season Box creation (admin TX builder).
 *
 * Creates a new Season Box at SEASON_ERGOTREE with:
 *   - Minted NFT (token ID = first input box ID, qty 1)
 *   - R4: Coll[Long] — 23 scalar config params
 *   - R5: AvlTree    — empty leaderboard tree digest (pre-computed)
 *   - R6: Coll[Coll[Long]] — activity parameter rows
 *   - R7: Coll[Coll[Long]] — treatment parameter rows
 *   - R8: Coll[Coll[Long]] — race type weight rows
 *   - R9: Coll[Long] — class config (6 values)
 *
 * TX structure:
 *   Inputs:  [AdminWalletBox]
 *   Outputs: [SeasonBox (with minted NFT), Change, MinerFee]
 */

import type { ErgoBoxAsset } from '../types';
import {
  sigmaEncodeCollLong,
  sigmaEncodeCollCollLong,
  bytesToHex,
} from '../sigma';
import {
  getUserUtxos,
  getChangeAddress,
  minerFeeOutput,
  sumUtxoValue,
  TX_FEE,
  MIN_BOX_VALUE,
  SEASON_ERGOTREE,
} from './shared';
import { SEASON_ERGOTREE as SEASON_ET } from '../constants';

export interface SeasonConfig {
  /** R4: 23 scalar config params (see Season Box spec) */
  config: bigint[];
  /** R6: Activity rows — each row is 5 Longs [primaryStatIdx, secondaryStatIdx, baseGain, fatigueCost, sharpnessDelta] */
  activities: bigint[][];
  /** R7: Treatment rows — each row is 6 Longs [lockout, fatMode, fatValue, shrpMode, shrpValue, fee] */
  treatments: bigint[][];
  /** R8: Race weight rows — each row is 8 Longs (LP multipliers per stat) */
  raceWeights: bigint[][];
  /** R9: Class config — 6 Longs [rookieMin, rookieMax, contenderMin, contenderMax, championMin, championMax] */
  classConfig: bigint[];
  /** R5: Pre-computed empty AvlTree digest (hex, sigma-serialized). Get from Plasma Service. */
  emptyTreeDigestHex: string;
}

export interface SeasonCreateTxParams {
  seasonConfig: SeasonConfig;
  /** nanoERG value for the Season Box (minimum box value) */
  seasonBoxValue?: bigint;
  currentHeight: number;
}

export async function buildSeasonCreateTx(params: SeasonCreateTxParams) {
  const {
    seasonConfig,
    seasonBoxValue = BigInt(MIN_BOX_VALUE),
    currentHeight,
  } = params;

  // Total needed: season box value + miner fee + change buffer
  const totalNeeded = seasonBoxValue + BigInt(TX_FEE) + BigInt(MIN_BOX_VALUE);
  const userUtxos = await getUserUtxos(totalNeeded);
  const changeAddress = await getChangeAddress();
  const changeErgoTree = addressToErgoTree(changeAddress);

  // Minted NFT token ID = first input box ID (Ergo convention)
  const mintedTokenId = userUtxos[0].boxId;

  // Build inputs (no context extensions for admin TX)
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

  // Encode registers
  const r4 = sigmaEncodeCollLong(seasonConfig.config);
  const r5 = seasonConfig.emptyTreeDigestHex; // pre-computed sigma-serialized AvlTree
  const r6 = sigmaEncodeCollCollLong(seasonConfig.activities);
  const r7 = sigmaEncodeCollCollLong(seasonConfig.treatments);
  const r8 = sigmaEncodeCollCollLong(seasonConfig.raceWeights);
  const r9 = sigmaEncodeCollLong(seasonConfig.classConfig);

  // Output[0]: Season Box with minted NFT
  const seasonBox = {
    value: seasonBoxValue.toString(),
    ergoTree: SEASON_ET,
    assets: [{ tokenId: mintedTokenId, amount: '1' }] as ErgoBoxAsset[],
    additionalRegisters: { R4: r4, R5: r5, R6: r6, R7: r7, R8: r8, R9: r9 },
    creationHeight: currentHeight,
  };

  // Output[1]: Change
  const userTotal = sumUtxoValue(userUtxos);
  const changeValue = userTotal - seasonBoxValue - BigInt(TX_FEE);
  const userTokens = collectTokens(userUtxos);

  const outputs: Array<{
    value: string;
    ergoTree: string;
    assets: ErgoBoxAsset[];
    additionalRegisters: Record<string, string>;
    creationHeight: number;
  }> = [seasonBox];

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
    mintedTokenId,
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
