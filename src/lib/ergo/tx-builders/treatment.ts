/**
 * Sprint 4 — Treatment TX builder.
 *
 * Treatment uses pathId=2. Same State Box, different context vars.
 *
 * TX structure (from TrainingTxBuilderV2.buildTreatmentTx):
 *   Inputs:     [StateBox (ctx vars), UserFeeBox]
 *   DataInputs: [SeasonBox]
 *   Outputs:    [NewStateBox, FeeOutput, Change, MinerFee]
 *
 * Context vars on Input[0]:
 *   0:  Coll[Byte] — AVL proof
 *   1:  Int        — tierId (note: var 1 is opType for training, tierId for treatment)
 *   2:  Coll[Byte] — key
 *   3:  Coll[Byte] — newValue
 *   4:  Coll[Byte] — oldValue
 *   6:  Coll[Byte] — seasonNftId
 *   7:  Int        — pathId = 2 (treatment)
 *  11:  Coll[Byte] — AVL get proof
 *
 * Note: var 5 (activityId) is NOT set for treatment.
 */

import type { TreatmentProofResponse } from '../plasma-client';
import type { ErgoBoxAsset } from '../types';
import { sigmaEncodeInt, sigmaEncodeCollByte, hexToBytes, bytesToHex } from '../sigma';
import {
  fetchStateBox,
  fetchSeasonBox,
  getUserUtxos,
  getChangeAddress,
  minerFeeOutput,
  sumUtxoValue,
  TX_FEE,
  MIN_BOX_VALUE,
} from './shared';
import { TREASURY_ERGO_TREE } from '../constants';

export interface TreatmentTxParams {
  proof: TreatmentProofResponse;
  seasonNftId: string;
  currentHeight: number;
}

export async function buildTreatmentTx(params: TreatmentTxParams) {
  const { proof, seasonNftId, currentHeight } = params;

  const [stateBox, seasonBox] = await Promise.all([
    fetchStateBox(),
    fetchSeasonBox(seasonNftId),
  ]);

  const totalNeeded = BigInt(proof.treatmentFee) + BigInt(TX_FEE) + BigInt(MIN_BOX_VALUE);
  const userUtxos = await getUserUtxos(totalNeeded);
  const changeAddress = await getChangeAddress();
  const changeErgoTree = addressToErgoTree(changeAddress);

  // Context extensions for treatment (pathId=2)
  const extension: Record<string, string> = {
    '0': sigmaEncodeCollByte(proof.proof),             // AVL mutation proof
    '1': sigmaEncodeInt(proof.tierId),                 // tierId (NOT opType)
    '2': sigmaEncodeCollByte(proof.key),               // key
    '3': sigmaEncodeCollByte(proof.newValue),           // newValue
    '4': sigmaEncodeCollByte(proof.oldValue),           // oldValue
    '6': sigmaEncodeCollByte(hexToBytes(seasonNftId)),  // seasonNftId
    '7': sigmaEncodeInt(2),                            // pathId=2 (treatment)
  };

  if (proof.lookupProof) {
    extension['11'] = sigmaEncodeCollByte(proof.lookupProof);
  }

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

  // Fee output to treasury P2PK address (fixes extractFeeErgoTree bug)
  const feeOutput = {
    value: proof.treatmentFee.toString(),
    ergoTree: TREASURY_ERGO_TREE,
    assets: [] as ErgoBoxAsset[],
    additionalRegisters: {},
    creationHeight: currentHeight,
  };

  const userTotal = sumUtxoValue(userUtxos);
  const changeValue = userTotal - BigInt(proof.treatmentFee) - BigInt(TX_FEE);

  const outputs: Array<{
    value: string;
    ergoTree: string;
    assets: ErgoBoxAsset[];
    additionalRegisters: Record<string, string>;
    creationHeight: number;
  }> = [newStateBox, feeOutput];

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
    inputs: [stateInput, ...feeInputs],
    dataInputs,
    outputs,
  };
}

// ── Helpers (same as training.ts) ────────────────────────────────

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
