/**
 * Zero-dependency Protobuf binary codec for Feishu/Lark pbbp2.Frame long-connection framing.
 *
 * Schema (pbbp2.Frame):
 *   1: uint64 SeqID
 *   2: uint64 LogID
 *   3: int32  service
 *   4: int32  method       (0 = CONTROL, 1 = DATA)
 *   5: repeated Header { 1: string key; 2: string value }
 *   6: string payload_encoding
 *   7: string payload_type
 *   8: bytes  payload
 *   9: string LogIDNew
 */

export const FRAME_TYPE_CONTROL = 0;
export const FRAME_TYPE_DATA = 1;

export interface Pbbp2Header {
  readonly key: string;
  readonly value: string;
}

export interface Pbbp2Frame {
  readonly seqId: bigint;
  readonly logId: bigint;
  readonly service: number;
  readonly method: number;
  readonly headers: readonly Pbbp2Header[];
  readonly payloadEncoding?: string;
  readonly payloadType?: string;
  readonly payload?: Uint8Array;
  readonly logIdNew?: string;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function getPbbp2Header(
  headers: readonly Pbbp2Header[],
  key: string,
): string | undefined {
  for (const item of headers) {
    if (item.key === key) return item.value;
  }
  return undefined;
}

export function encodePbbp2Frame(frame: Pbbp2Frame): Uint8Array {
  const chunks: Uint8Array[] = [];
  if (frame.seqId !== 0n) {
    pushTag(chunks, 1, 0);
    pushVarintBigInt(chunks, frame.seqId);
  }
  if (frame.logId !== 0n) {
    pushTag(chunks, 2, 0);
    pushVarintBigInt(chunks, frame.logId);
  }
  if (frame.service !== 0) {
    pushTag(chunks, 3, 0);
    pushVarintBigInt(chunks, BigInt(frame.service >>> 0));
  }
  if (frame.method !== 0) {
    pushTag(chunks, 4, 0);
    pushVarintBigInt(chunks, BigInt(frame.method >>> 0));
  }
  for (const header of frame.headers) {
    const headerBytes = encodeHeader(header);
    pushTag(chunks, 5, 2);
    pushBytes(chunks, headerBytes);
  }
  if (frame.payloadEncoding && frame.payloadEncoding.length > 0) {
    pushTag(chunks, 6, 2);
    pushBytes(chunks, encoder.encode(frame.payloadEncoding));
  }
  if (frame.payloadType && frame.payloadType.length > 0) {
    pushTag(chunks, 7, 2);
    pushBytes(chunks, encoder.encode(frame.payloadType));
  }
  if (frame.payload && frame.payload.byteLength > 0) {
    pushTag(chunks, 8, 2);
    pushBytes(chunks, frame.payload);
  }
  if (frame.logIdNew && frame.logIdNew.length > 0) {
    pushTag(chunks, 9, 2);
    pushBytes(chunks, encoder.encode(frame.logIdNew));
  }
  return concatBytes(chunks);
}

export function decodePbbp2Frame(bytes: Uint8Array): Pbbp2Frame {
  let offset = 0;
  let seqId = 0n;
  let logId = 0n;
  let service = 0;
  let method = 0;
  const headers: Pbbp2Header[] = [];
  let payloadEncoding: string | undefined;
  let payloadType: string | undefined;
  let payload: Uint8Array | undefined;
  let logIdNew: string | undefined;

  while (offset < bytes.byteLength) {
    const tag = readVarintBigInt(bytes, offset);
    offset = tag.nextOffset;
    const fieldNumber = Number(tag.value >> 3n);
    const wireType = Number(tag.value & 7n);

    switch (fieldNumber) {
      case 1: {
        const val = readVarintBigInt(bytes, offset);
        seqId = val.value;
        offset = val.nextOffset;
        break;
      }
      case 2: {
        const val = readVarintBigInt(bytes, offset);
        logId = val.value;
        offset = val.nextOffset;
        break;
      }
      case 3: {
        const val = readVarintBigInt(bytes, offset);
        service = Number(BigInt.asIntN(32, val.value));
        offset = val.nextOffset;
        break;
      }
      case 4: {
        const val = readVarintBigInt(bytes, offset);
        method = Number(BigInt.asIntN(32, val.value));
        offset = val.nextOffset;
        break;
      }
      case 5: {
        const len = readLengthDelimited(bytes, offset);
        headers.push(decodeHeader(len.slice));
        offset = len.nextOffset;
        break;
      }
      case 6: {
        const len = readLengthDelimited(bytes, offset);
        payloadEncoding = decoder.decode(len.slice);
        offset = len.nextOffset;
        break;
      }
      case 7: {
        const len = readLengthDelimited(bytes, offset);
        payloadType = decoder.decode(len.slice);
        offset = len.nextOffset;
        break;
      }
      case 8: {
        const len = readLengthDelimited(bytes, offset);
        payload = len.slice.slice();
        offset = len.nextOffset;
        break;
      }
      case 9: {
        const len = readLengthDelimited(bytes, offset);
        logIdNew = decoder.decode(len.slice);
        offset = len.nextOffset;
        break;
      }
      default: {
        offset = skipField(bytes, offset, wireType);
        break;
      }
    }
  }

  return {
    seqId,
    logId,
    service,
    method,
    headers,
    ...(payloadEncoding === undefined ? {} : { payloadEncoding }),
    ...(payloadType === undefined ? {} : { payloadType }),
    ...(payload === undefined ? {} : { payload }),
    ...(logIdNew === undefined ? {} : { logIdNew }),
  };
}

function encodeHeader(header: Pbbp2Header): Uint8Array {
  const chunks: Uint8Array[] = [];
  if (header.key.length > 0) {
    pushTag(chunks, 1, 2);
    pushBytes(chunks, encoder.encode(header.key));
  }
  if (header.value.length > 0) {
    pushTag(chunks, 2, 2);
    pushBytes(chunks, encoder.encode(header.value));
  }
  return concatBytes(chunks);
}

function decodeHeader(bytes: Uint8Array): Pbbp2Header {
  let offset = 0;
  let key = "";
  let value = "";
  while (offset < bytes.byteLength) {
    const tag = readVarintBigInt(bytes, offset);
    offset = tag.nextOffset;
    const fieldNumber = Number(tag.value >> 3n);
    const wireType = Number(tag.value & 7n);
    if (fieldNumber === 1 && wireType === 2) {
      const len = readLengthDelimited(bytes, offset);
      key = decoder.decode(len.slice);
      offset = len.nextOffset;
    } else if (fieldNumber === 2 && wireType === 2) {
      const len = readLengthDelimited(bytes, offset);
      value = decoder.decode(len.slice);
      offset = len.nextOffset;
    } else {
      offset = skipField(bytes, offset, wireType);
    }
  }
  return { key, value };
}

function pushTag(chunks: Uint8Array[], fieldNumber: number, wireType: number): void {
  pushVarintBigInt(chunks, BigInt((fieldNumber << 3) | wireType));
}

function pushVarintBigInt(chunks: Uint8Array[], input: bigint): void {
  let value = input < 0n ? BigInt.asUintN(64, input) : input;
  const out: number[] = [];
  while (value >= 0x80n) {
    out.push(Number((value & 0x7fn) | 0x80n));
    value >>= 7n;
  }
  out.push(Number(value));
  chunks.push(new Uint8Array(out));
}

function pushBytes(chunks: Uint8Array[], payload: Uint8Array): void {
  pushVarintBigInt(chunks, BigInt(payload.byteLength));
  chunks.push(payload);
}

function readVarintBigInt(
  bytes: Uint8Array,
  start: number,
): { readonly value: bigint; readonly nextOffset: number } {
  let result = 0n;
  let shift = 0n;
  let offset = start;
  while (offset < bytes.byteLength) {
    const byte = bytes[offset++]!;
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: result, nextOffset: offset };
    }
    shift += 7n;
    if (shift > 70n) {
      throw new Error("Malformed pbbp2 varint.");
    }
  }
  throw new Error("Truncated pbbp2 varint.");
}

function readLengthDelimited(
  bytes: Uint8Array,
  start: number,
): { readonly slice: Uint8Array; readonly nextOffset: number } {
  const len = readVarintBigInt(bytes, start);
  const length = Number(len.value);
  const end = len.nextOffset + length;
  if (length < 0 || end > bytes.byteLength) {
    throw new Error("Truncated pbbp2 length-delimited field.");
  }
  return { slice: bytes.subarray(len.nextOffset, end), nextOffset: end };
}

function skipField(bytes: Uint8Array, offset: number, wireType: number): number {
  switch (wireType) {
    case 0:
      return readVarintBigInt(bytes, offset).nextOffset;
    case 1:
      return offset + 8;
    case 2:
      return readLengthDelimited(bytes, offset).nextOffset;
    case 5:
      return offset + 4;
    default:
      throw new Error(`Unsupported pbbp2 wire type: ${wireType}`);
  }
}

function concatBytes(chunks: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}
