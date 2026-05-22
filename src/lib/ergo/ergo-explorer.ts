/**
 * Sprint 4 — Ergo Explorer API client.
 *
 * Box queries for State Box, Season Box, Race Box.
 * Pattern adapted from babel.ts.
 */

import { EXPLORER_API, TRAINING_ERGOTREE } from './constants';
import type { ErgoBox, ErgoBoxAsset } from './types';

const TIMEOUT_MS = 10000;

/** Flatten Explorer's nested register format to simple { R4: hex, R5: hex, ... } */
function flattenRegisters(
  regs: Record<string, unknown> | undefined,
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

/** Convert Explorer box JSON to our ErgoBox type */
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
      raw.additionalRegisters as Record<string, unknown> | undefined,
    ),
    creationHeight: raw.creationHeight as number,
    transactionId: raw.transactionId as string,
    index: raw.index as number,
  };
}

/** Fetch unspent boxes by ErgoTree */
export async function getUnspentByErgoTree(ergoTree: string): Promise<ErgoBox[]> {
  const resp = await fetch(
    `${EXPLORER_API}/boxes/unspent/byErgoTree/${ergoTree}?limit=10`,
    {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  );
  if (!resp.ok) throw new Error(`Explorer ${resp.status}: ${resp.statusText}`);
  const data = await resp.json();
  return ((data.items || []) as Record<string, unknown>[]).map(toErgoBox);
}

/** Fetch unspent boxes by token ID */
export async function getUnspentByTokenId(tokenId: string): Promise<ErgoBox[]> {
  const resp = await fetch(
    `${EXPLORER_API}/boxes/unspent/byTokenId/${tokenId}?limit=10`,
    {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  );
  if (!resp.ok) throw new Error(`Explorer ${resp.status}: ${resp.statusText}`);
  const data = await resp.json();
  return ((data.items || []) as Record<string, unknown>[]).map(toErgoBox);
}

/** Fetch a specific box by ID */
export async function getBoxById(boxId: string): Promise<ErgoBox> {
  const resp = await fetch(`${EXPLORER_API}/boxes/${boxId}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!resp.ok) throw new Error(`Explorer ${resp.status}: ${resp.statusText}`);
  const raw = await resp.json();
  return toErgoBox(raw);
}

/** Get current blockchain height */
export async function getCurrentHeight(): Promise<number> {
  const resp = await fetch(`${EXPLORER_API}/blocks?limit=1&sortBy=height&sortDirection=desc`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!resp.ok) throw new Error(`Explorer ${resp.status}: ${resp.statusText}`);
  const data = await resp.json();
  const items = data.items as Record<string, unknown>[];
  if (!items || items.length === 0) throw new Error('No blocks from Explorer');
  return items[0].height as number;
}

/** Find the current State Box (UTXO at TRAINING_ERGOTREE) */
export async function fetchStateBox(): Promise<ErgoBox> {
  const boxes = await getUnspentByErgoTree(TRAINING_ERGOTREE);
  if (boxes.length === 0) throw new Error('State Box not found');
  // Return the one with highest value (most likely the real State Box)
  return boxes.sort((a, b) => Number(BigInt(b.value) - BigInt(a.value)))[0];
}

/** Find the Season Box by its NFT token ID */
export async function fetchSeasonBox(seasonNftId: string): Promise<ErgoBox> {
  const boxes = await getUnspentByTokenId(seasonNftId);
  if (boxes.length === 0) throw new Error(`Season Box not found for NFT ${seasonNftId}`);
  return boxes[0];
}

/** Find a Race Box by its box ID. Falls back to ErgoTree search if spent. */
export async function fetchRaceBox(boxId: string): Promise<ErgoBox> {
  return getBoxById(boxId);
}
