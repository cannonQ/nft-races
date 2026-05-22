import type { ActionRequest, ActionType } from './types';
import { RONIN_FEES, MIN_ACTION_VALUE_WEI } from './config';

// ── Memo Format ───────────────────────────────────────────────────────────────
//
// Memos are UTF-8 strings encoded as hex in the Ronin TX data field.
// Format: "action:param1:param2"
//
//   train:{tokenId}:{activityId}    e.g. "train:abc123def:3"
//   treat:{tokenId}:{tierId}        e.g. "treat:abc123def:2"
//   race:{raceBoxId}:{tokenId}      e.g. "race:boxId123:abc123def"
//
// The data field is 0x-prefixed hex of the UTF-8 bytes.
// Example: "train" = 0x747261696e

/**
 * Decode a hex-encoded UTF-8 data field to a string memo.
 * Returns null if the data is empty or not valid UTF-8.
 */
export function decodeDataFieldToMemo(dataHex: string): string | null {
  if (!dataHex || dataHex === '0x' || dataHex === '0x00') return null;

  const hex = dataHex.startsWith('0x') ? dataHex.slice(2) : dataHex;
  if (hex.length === 0 || hex.length % 2 !== 0) return null;

  try {
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < hex.length; i += 2) {
      bytes[i / 2] = parseInt(hex.substring(i, i + 2), 16);
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Parse a memo string into a structured ActionRequest.
 * Returns null if the memo doesn't match any known format.
 */
export function parseMemo(memo: string): ActionRequest | null {
  const parts = memo.split(':');
  if (parts.length < 3) return null;

  const action = parts[0].toLowerCase() as ActionType;

  switch (action) {
    case 'train': {
      const tokenId = parts[1];
      const activityId = parseInt(parts[2], 10);
      if (!tokenId || isNaN(activityId) || activityId < 1 || activityId > 7) return null;
      return { type: 'train', tokenId, activityId };
    }

    case 'treat': {
      const tokenId = parts[1];
      const tierId = parseInt(parts[2], 10);
      if (!tokenId || isNaN(tierId) || tierId < 1 || tierId > 3) return null;
      return { type: 'treat', tokenId, tierId };
    }

    case 'race': {
      const raceBoxId = parts[1];
      const tokenId = parts[2];
      if (!raceBoxId || !tokenId) return null;
      return { type: 'race', raceBoxId, tokenId };
    }

    default:
      return null;
  }
}

/**
 * Validate that the RON amount paid matches the expected fee for the action.
 * Returns the action if valid, or an error string if not.
 */
export function validateFeeForAction(
  action: ActionRequest,
  valueWei: bigint
): { valid: true } | { valid: false; reason: string } {
  if (valueWei < MIN_ACTION_VALUE_WEI) {
    return { valid: false, reason: `Payment too small: ${valueWei} wei (min: ${MIN_ACTION_VALUE_WEI})` };
  }

  switch (action.type) {
    case 'train': {
      if (valueWei < RONIN_FEES.train) {
        return {
          valid: false,
          reason: `Training requires ${RONIN_FEES.train} wei, got ${valueWei}`,
        };
      }
      return { valid: true };
    }

    case 'treat': {
      const feeKey = `treat_${action.tierId}` as keyof typeof RONIN_FEES;
      const required = RONIN_FEES[feeKey];
      if (!required) {
        return { valid: false, reason: `Unknown treatment tier: ${action.tierId}` };
      }
      if (valueWei < required) {
        return {
          valid: false,
          reason: `Treatment tier ${action.tierId} requires ${required} wei, got ${valueWei}`,
        };
      }
      return { valid: true };
    }

    case 'race': {
      if (valueWei < RONIN_FEES.race) {
        return {
          valid: false,
          reason: `Race entry requires ${RONIN_FEES.race} wei, got ${valueWei}`,
        };
      }
      return { valid: true };
    }

    default:
      return { valid: false, reason: `Unknown action type` };
  }
}

/**
 * Full pipeline: decode data hex → parse memo → validate fee → return ActionRequest.
 */
export function parseAndValidatePayment(
  dataHex: string,
  valueWei: bigint
): { action: ActionRequest } | { error: string } {
  const memo = decodeDataFieldToMemo(dataHex);
  if (!memo) {
    return { error: 'Could not decode memo from TX data field' };
  }

  const action = parseMemo(memo);
  if (!action) {
    return { error: `Unrecognized memo format: "${memo}"` };
  }

  const feeCheck = validateFeeForAction(action, valueWei);
  if (!feeCheck.valid) {
    return { error: feeCheck.reason };
  }

  return { action };
}
