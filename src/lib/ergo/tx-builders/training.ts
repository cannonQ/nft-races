/**
 * Sprint 4 — Training TX builder.
 *
 * Builds unsigned training TXs for Nautilus signing.
 *
 * TX structure (from TrainingTxBuilderV2.buildTrainingTx):
 *   Inputs:     [StateBox (ctx vars 0-11), UserFeeBox, ...optional reward boxes]
 *   DataInputs: [SeasonBox]
 *   Outputs:    [NewStateBox (R4=ownerPk, R5=newDigest), FeeOutput, Change, MinerFee]
 *
 * Context vars on Input[0]:
 *   0:  Coll[Byte] — AVL proof
 *   1:  Int        — opType (0=insert, 1=update)
 *   2:  Coll[Byte] — key (32 bytes, blake2b256(tokenId))
 *   3:  Coll[Byte] — newValue (37 bytes, new CreatureState)
 *   4:  Coll[Byte] — oldValue (37 bytes, old CreatureState)
 *   5:  Int        — activityId (1-indexed)
 *   6:  Coll[Byte] — seasonNftId (32 bytes)
 *   7:  Int        — pathId = 1 (training)
 *   8:  Int        — boost input index (optional, -1 if absent)
 *   9:  Int        — recovery input index (optional)
 *  10:  Int        — bonus input index (optional)
 *  11: Coll[Byte] — AVL get proof (for updates)
 */

import type { TrainingProofResponse } from '../plasma-client';
import type { ErgoBox, ErgoBoxAsset } from '../types';
import { sigmaEncodeInt, sigmaEncodeCollByte, bytesToHex, hexToBytes } from '../sigma';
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

export interface TrainingTxParams {
  proof: TrainingProofResponse;
  seasonNftId: string;
  /** Current blockchain height (from wallet or explorer) */
  currentHeight: number;
}

/**
 * Build an unsigned training TX for Nautilus signing.
 */
export async function buildTrainingTx(params: TrainingTxParams) {
  const { proof, seasonNftId, currentHeight } = params;

  // Fetch on-chain boxes
  const [stateBox, seasonBox] = await Promise.all([
    fetchStateBox(),
    fetchSeasonBox(seasonNftId),
  ]);

  // User needs: training fee + miner fee + min box for change
  const totalNeeded = BigInt(proof.trainingFee) + BigInt(TX_FEE) + BigInt(MIN_BOX_VALUE);
  const userUtxos = await getUserUtxos(totalNeeded);
  const changeAddress = await getChangeAddress();
  const changeErgoTree = addressToErgoTree(changeAddress);

  // Build context extensions (sigma-encoded hex strings)
  const extension: Record<string, string> = {
    '0': sigmaEncodeCollByte(proof.proof),        // AVL proof
    '1': sigmaEncodeInt(proof.opType),             // opType
    '2': sigmaEncodeCollByte(proof.key),           // key
    '3': sigmaEncodeCollByte(proof.newValue),      // newValue
    '4': sigmaEncodeCollByte(proof.oldValue),      // oldValue
    '5': sigmaEncodeInt(proof.activityId),         // activityId
    '6': sigmaEncodeCollByte(hexToBytes(seasonNftId)), // seasonNftId
    '7': sigmaEncodeInt(1),                        // pathId=1 (training)
  };

  // Add lookup proof for updates
  if (proof.lookupProof) {
    extension['11'] = sigmaEncodeCollByte(proof.lookupProof);
  }

  // Input[0]: State Box with context extensions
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

  // Input[1+]: User fee boxes (no context extensions)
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

  // DataInputs: Season Box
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
  ];

  // Output[0]: New State Box (self-replicating)
  // Preserves ErgoTree, value, R4 (ownerPk). R5 (digest) is updated by the contract.
  const newStateBox = {
    value: stateBox.value,
    ergoTree: stateBox.ergoTree,
    assets: stateBox.assets,
    additionalRegisters: {
      R4: stateBox.additionalRegisters.R4, // ownerPk preserved
      R5: stateBox.additionalRegisters.R5, // digest — contract will verify against proof result
    },
    creationHeight: currentHeight,
  };

  // Output[1]: Fee output to treasury P2PK address.
  // The contract checks Output[1].value >= trainingFee (not the recipient),
  // so we send fees to the admin treasury address.
  const feeOutput = {
    value: proof.trainingFee.toString(),
    ergoTree: TREASURY_ERGO_TREE,
    assets: [] as ErgoBoxAsset[],
    additionalRegisters: {},
    creationHeight: currentHeight,
  };

  // Output[2]: Change back to user
  const userTotal = sumUtxoValue(userUtxos);
  const changeValue = userTotal - BigInt(proof.trainingFee) - BigInt(TX_FEE);

  const outputs: Array<{
    value: string;
    ergoTree: string;
    assets: ErgoBoxAsset[];
    additionalRegisters: Record<string, string>;
    creationHeight: number;
  }> = [newStateBox, feeOutput];

  if (changeValue > BigInt(MIN_BOX_VALUE)) {
    // Collect user tokens from fee inputs
    const userTokens = collectTokens(userUtxos);
    outputs.push({
      value: changeValue.toString(),
      ergoTree: changeErgoTree,
      assets: userTokens,
      additionalRegisters: {},
      creationHeight: currentHeight,
    });
  }

  // Output[last]: Miner fee
  outputs.push(minerFeeOutput(currentHeight));

  return {
    inputs: [stateInput, ...feeInputs],
    dataInputs,
    outputs,
  };
}

// ── Helpers ──────────────────────────────────────────────────────

/** Convert base58 Ergo address to ErgoTree hex */
function addressToErgoTree(address: string): string {
  // For P2PK addresses, ErgoTree = 0x0008cd + 33-byte pubkey
  // Decode base58: [network_byte, 0x00, 0x08, 0xcd, <33 pubkey bytes>, <4 checksum bytes>]
  const decoded = base58DecodeLocal(address);
  // Skip network byte (1), take prop bytes (36), skip checksum (4)
  const propBytes = decoded.slice(1, 37);
  return bytesToHex(propBytes);
}

/** Collect all tokens from multiple UTXOs into a single list */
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
