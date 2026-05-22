/**
 * Sprint 4 — CreatureState binary serialization.
 *
 * Matches the 37-byte layout in plasma-service/src/main/scala/cyberpets/avl/CreatureState.scala.
 *
 * | Offset | Field              | Type  |
 * |--------|--------------------|-------|
 * | 0–15   | stats[0..7]        | Short |
 * | 16–17  | fatigue            | Short |
 * | 18–19  | sharpness          | Short |
 * | 20–21  | baseBudget         | Short |
 * | 22–25  | lastActionHeight   | Int   |
 * | 26     | actionsToday       | Byte  |
 * | 27     | bonusActions       | Byte  |
 * | 28–31  | dayStartHeight     | Int   |
 * | 32–35  | treatmentEndHeight | Int   |
 * | 36     | treatmentTierId    | Byte  |
 */

export const CREATURE_STATE_BYTES = 37;

export interface CreatureState {
  stats: number[];           // 8 values, ×100 scaled
  fatigue: number;           // ×100
  sharpness: number;         // ×100
  baseBudget: number;        // raw
  lastActionHeight: number;
  actionsToday: number;
  bonusActions: number;
  dayStartHeight: number;
  treatmentEndHeight: number;
  treatmentTierId: number;
}

/** Parse 37-byte CreatureState from raw bytes */
export function parseCreatureState(bytes: Uint8Array): CreatureState {
  if (bytes.length !== CREATURE_STATE_BYTES) {
    throw new Error(`Expected ${CREATURE_STATE_BYTES} bytes, got ${bytes.length}`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const stats: number[] = [];
  for (let i = 0; i < 8; i++) {
    stats.push(view.getInt16(i * 2, false)); // big-endian (Java default)
  }

  return {
    stats,
    fatigue: view.getInt16(16, false),
    sharpness: view.getInt16(18, false),
    baseBudget: view.getInt16(20, false),
    lastActionHeight: view.getInt32(22, false),
    actionsToday: view.getInt8(26),
    bonusActions: view.getInt8(27),
    dayStartHeight: view.getInt32(28, false),
    treatmentEndHeight: view.getInt32(32, false),
    treatmentTierId: view.getInt8(36),
  };
}

/** Serialize CreatureState to 37 bytes */
export function buildCreatureState(state: CreatureState): Uint8Array {
  const buf = new ArrayBuffer(CREATURE_STATE_BYTES);
  const view = new DataView(buf);

  for (let i = 0; i < 8; i++) {
    view.setInt16(i * 2, state.stats[i], false);
  }
  view.setInt16(16, state.fatigue, false);
  view.setInt16(18, state.sharpness, false);
  view.setInt16(20, state.baseBudget, false);
  view.setInt32(22, state.lastActionHeight, false);
  view.setInt8(26, state.actionsToday);
  view.setInt8(27, state.bonusActions);
  view.setInt32(28, state.dayStartHeight, false);
  view.setInt32(32, state.treatmentEndHeight, false);
  view.setInt8(36, state.treatmentTierId);

  return new Uint8Array(buf);
}
