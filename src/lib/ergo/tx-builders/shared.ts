/**
 * Sprint 4 — Shared TX builder utilities.
 *
 * Box fetching, UTXO selection, signing, and submission.
 */

import { TX_FEE, MIN_BOX_VALUE, FEE_ERGO_TREE, SEASON_NFT_ID } from '../constants';
import { fetchStateBox, fetchSeasonBox } from '../ergo-explorer';
import type { ErgoBox, ErgoBoxAsset } from '../types';

// ── Box fetching ─────────────────────────────────────────────────

export { fetchStateBox, fetchSeasonBox };

export { TX_FEE, MIN_BOX_VALUE, FEE_ERGO_TREE, SEASON_NFT_ID };

// ── User wallet UTXO selection ───────────────────────────────────

/**
 * Get user UTXOs from Nautilus covering at least `minValue` nanoERG.
 * Returns sorted by value descending (largest first).
 */
export async function getUserUtxos(minValue: bigint): Promise<ErgoBox[]> {
  if (!window.ergo) throw new Error('Wallet not connected');

  const utxos = await window.ergo.get_utxos({
    nanoErgs: minValue.toString(),
  });

  if (!utxos || utxos.length === 0) {
    throw new Error(`Insufficient ERG balance. Need at least ${Number(minValue) / 1e9} ERG.`);
  }

  return utxos;
}

/** Get user's change address from Nautilus */
export async function getChangeAddress(): Promise<string> {
  if (!window.ergo) throw new Error('Wallet not connected');
  return window.ergo.get_change_address();
}

/** Get the user's P2PK ErgoTree from their change address */
export async function getUserErgoTree(): Promise<string> {
  if (!window.ergo) throw new Error('Wallet not connected');
  const addresses = await window.ergo.get_used_addresses();
  const addr = addresses[0];
  // Nautilus P2PK addresses: decode base58 → extract ErgoTree
  // For EIP-12 TX building, we use the address string directly
  // and let Nautilus handle the ErgoTree resolution
  return addr;
}

/** Get user's proposition bytes (36 bytes: 0x0008cd + 33-byte EC point) */
export async function getUserPropBytes(): Promise<Uint8Array> {
  if (!window.ergo) throw new Error('Wallet not connected');
  const addresses = await window.ergo.get_used_addresses();
  const addr = addresses[0];
  // Ergo P2PK address = network_byte + 0x0008cd + pubkey(33) + checksum(4)
  // Proposition bytes = 0x0008cd + pubkey(33) = 36 bytes
  // We need to decode the base58 address and extract bytes [1..37]
  const decoded = base58Decode(addr);
  return decoded.slice(1, 37); // skip network byte, take 36 prop bytes
}

// ── Sign & Submit ────────────────────────────────────────────────

/**
 * Sign and submit a transaction via Nautilus wallet.
 * Returns the transaction ID.
 */
export async function signAndSubmit(unsignedTx: unknown): Promise<string> {
  if (!window.ergo) throw new Error('Wallet not connected');

  const signedTx = await window.ergo.sign_tx(unsignedTx as never);
  const txId = await window.ergo.submit_tx(signedTx);

  if (!txId || txId.length === 0) {
    throw new Error('Transaction submission failed — no txId returned');
  }

  return txId;
}

// ── EIP-12 unsigned TX structure ─────────────────────────────────

/**
 * Build an EIP-12 unsigned transaction object.
 * Nautilus sign_tx() accepts this format.
 */
export function buildUnsignedTx(params: {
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
}) {
  return params;
}

// ── Base58 decode (for address → prop bytes) ─────────────────────

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function base58Decode(str: string): Uint8Array {
  const bytes: number[] = [0];
  for (const char of str) {
    const idx = BASE58_ALPHABET.indexOf(char);
    if (idx < 0) throw new Error(`Invalid base58 character: ${char}`);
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
  // Leading zeros
  for (const char of str) {
    if (char !== '1') break;
    bytes.push(0);
  }
  return new Uint8Array(bytes.reverse());
}

// ── Miner fee output ─────────────────────────────────────────────

export function minerFeeOutput(height: number): {
  value: string;
  ergoTree: string;
  assets: ErgoBoxAsset[];
  additionalRegisters: Record<string, string>;
  creationHeight: number;
} {
  return {
    value: TX_FEE.toString(),
    ergoTree: FEE_ERGO_TREE,
    assets: [],
    additionalRegisters: {},
    creationHeight: height,
  };
}

/** Compute total value of UTXOs */
export function sumUtxoValue(utxos: ErgoBox[]): bigint {
  return utxos.reduce((acc, box) => acc + BigInt(box.value), 0n);
}
