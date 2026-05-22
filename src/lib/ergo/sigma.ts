/**
 * Sprint 4 — Sigma serialization/deserialization.
 *
 * Ported from plasma-service/indexer/src/utils.ts.
 * Used for encoding context extension values and decoding register data.
 */

// ── Hex ↔ Bytes ──────────────────────────────────────────────────

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/, '');
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.substring(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// ── VLQ encoding (unsigned) ──────────────────────────────────────

export function vlqEncode(value: number): number[] {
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

function vlqEncodeBigint(value: bigint): number[] {
  const result: number[] = [];
  do {
    let byte = Number(value & 0x7fn);
    value >>= 7n;
    if (value > 0n) byte |= 0x80;
    result.push(byte);
  } while (value > 0n);
  return result;
}

// ── VLQ decoding ─────────────────────────────────────────────────

export function vlqDecode(bytes: Uint8Array, offset: number): [number, number] {
  let result = 0;
  let shift = 0;
  let pos = offset;
  while (true) {
    const byte = bytes[pos++];
    result |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7;
  }
  return [result, pos];
}

function vlqDecodeBigint(bytes: Uint8Array, offset: number): [bigint, number] {
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  while (true) {
    const byte = bytes[pos++];
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7n;
  }
  return [result, pos];
}

// ── ZigZag encoding (signed → unsigned) ──────────────────────────

export function zigzagEncodeInt(value: number): number[] {
  const zigzag = value >= 0 ? value * 2 : -value * 2 - 1;
  return vlqEncode(zigzag);
}

export function zigzagEncodeLong(value: bigint): number[] {
  const zigzag = value >= 0n ? value * 2n : -value * 2n - 1n;
  return vlqEncodeBigint(zigzag);
}

// ── ZigZag decoding ──────────────────────────────────────────────

function zigzagDecodeInt(encoded: number): number {
  return (encoded >>> 1) ^ -(encoded & 1);
}

function zigzagDecodeLong(encoded: bigint): bigint {
  return (encoded >> 1n) ^ -(encoded & 1n);
}

// ── Sigma Encode ─────────────────────────────────────────────────

/** Encode Int (type 0x04) */
export function sigmaEncodeInt(value: number): string {
  const bytes = [0x04, ...zigzagEncodeInt(value)];
  return bytesToHex(new Uint8Array(bytes));
}

/** Encode Coll[Byte] (type 0x0e) */
export function sigmaEncodeCollByte(data: Uint8Array): string {
  const bytes: number[] = [0x0e, ...vlqEncode(data.length)];
  for (let i = 0; i < data.length; i++) bytes.push(data[i]);
  return bytesToHex(new Uint8Array(bytes));
}

/** Encode Coll[Long] (embedded type 0x11 = 12 + 5) */
export function sigmaEncodeCollLong(values: bigint[]): string {
  const bytes: number[] = [0x11, ...vlqEncode(values.length)];
  for (const v of values) bytes.push(...zigzagEncodeLong(v));
  return bytesToHex(new Uint8Array(bytes));
}

/** Encode Coll[Coll[Long]] (generic type 0x0c 0x11) */
export function sigmaEncodeCollCollLong(rows: bigint[][]): string {
  const bytes: number[] = [0x0c, 0x11, ...vlqEncode(rows.length)];
  for (const row of rows) {
    bytes.push(...vlqEncode(row.length));
    for (const v of row) bytes.push(...zigzagEncodeLong(v));
  }
  return bytesToHex(new Uint8Array(bytes));
}

/** Encode Coll[Coll[Byte]] (embedded type 0x1a = 24 + 2) */
export function sigmaEncodeCollCollByte(arrays: Uint8Array[]): string {
  const bytes: number[] = [0x1a, ...vlqEncode(arrays.length)];
  for (const arr of arrays) {
    bytes.push(...vlqEncode(arr.length));
    for (let i = 0; i < arr.length; i++) bytes.push(arr[i]);
  }
  return bytesToHex(new Uint8Array(bytes));
}

// ── Sigma Decode ─────────────────────────────────────────────────

/** Decode Int (type 0x04) */
export function sigmaDecodeInt(hex: string): number {
  const bytes = hexToBytes(hex);
  let offset = 0;
  if (bytes[0] === 0x04) offset = 1;
  const [encoded, _] = vlqDecode(bytes, offset);
  return zigzagDecodeInt(encoded);
}

/** Decode Coll[Byte] (type 0x0e) */
export function sigmaDecodeCollByte(hex: string): Uint8Array {
  const bytes = hexToBytes(hex);
  let offset = 0;
  if (bytes[0] === 0x0e) offset = 1;
  const [length, pos] = vlqDecode(bytes, offset);
  return bytes.slice(pos, pos + length);
}

/** Decode Coll[Long] (type 0x11 embedded, or 0x0c 0x05 generic) */
export function sigmaDecodeCollLong(hex: string): bigint[] {
  const bytes = hexToBytes(hex);
  let offset = 0;
  if (bytes[0] === 0x11) {
    offset = 1;
  } else if (bytes[0] === 0x0c && bytes[1] === 0x05) {
    offset = 2;
  }
  const [length, pos1] = vlqDecode(bytes, offset);
  let pos = pos1;
  const values: bigint[] = [];
  for (let i = 0; i < length; i++) {
    const [encoded, nextPos] = vlqDecodeBigint(bytes, pos);
    values.push(zigzagDecodeLong(encoded));
    pos = nextPos;
  }
  return values;
}

/** Decode Coll[Coll[Byte]] (type 0x1a embedded, or 0x0c 0x0e generic) */
export function sigmaDecodeCollCollByte(hex: string): Uint8Array[] {
  const bytes = hexToBytes(hex);
  let offset = 0;
  if (bytes[0] === 0x1a) {
    offset = 1;
  } else if (bytes[0] === 0x0c && bytes[1] === 0x0e) {
    offset = 2;
  } else if (bytes[0] === 0x0c && bytes[1] === 0x0c && bytes[2] === 0x01) {
    offset = 3;
  }
  const [outerLen, pos1] = vlqDecode(bytes, offset);
  let pos = pos1;
  const result: Uint8Array[] = [];
  for (let i = 0; i < outerLen; i++) {
    const [innerLen, pos2] = vlqDecode(bytes, pos);
    pos = pos2;
    result.push(bytes.slice(pos, pos + innerLen));
    pos += innerLen;
  }
  return result;
}

/** Decode Coll[Coll[Long]] (type 0x0c 0x11) — used for Season R6/R7 */
export function sigmaDecodeCollCollLong(hex: string): bigint[][] {
  const bytes = hexToBytes(hex);
  let offset = 0;
  // Type prefix: 0x0c 0x11 (generic Coll of embedded Coll[Long])
  if (bytes[0] === 0x0c && bytes[1] === 0x11) {
    offset = 2;
  }
  const [outerLen, pos1] = vlqDecode(bytes, offset);
  let pos = pos1;
  const result: bigint[][] = [];
  for (let i = 0; i < outerLen; i++) {
    const [innerLen, pos2] = vlqDecode(bytes, pos);
    pos = pos2;
    const row: bigint[] = [];
    for (let j = 0; j < innerLen; j++) {
      const [encoded, nextPos] = vlqDecodeBigint(bytes, pos);
      row.push(zigzagDecodeLong(encoded));
      pos = nextPos;
    }
    result.push(row);
  }
  return result;
}
