import { MODEL_BYTE_LIMIT, MODEL_VERTEX_LIMIT, ModelError } from "./modelSource.ts";

const WIDTHS: Record<string, number> = {
  C: 1,
  Y: 2,
  I: 4,
  F: 4,
  D: 8,
  L: 8,
  b: 1,
  c: 1,
  i: 4,
  f: 4,
  d: 8,
  l: 8,
};

// FBXLoader expands zlib arrays synchronously. Count their real size before allowing it
// to allocate the full result, even when the declared element count is incorrect.
async function checkArray(data: Uint8Array<ArrayBuffer>, size: number, signal: AbortSignal) {
  const reader = new Blob([data])
    .stream()
    .pipeThrough(new DecompressionStream("deflate"), { signal })
    .getReader();
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > size) throw new ModelError("modelTooLarge");
    }
    if (total !== size) throw new ModelError("modelFailed");
  } finally {
    await reader.cancel();
  }
}

export async function inspectFbx(bytes: Uint8Array<ArrayBuffer>, signal: AbortSignal) {
  const decoder = new TextDecoder();
  if (decoder.decode(bytes.subarray(0, 21)) !== "Kaydara FBX Binary  \0") {
    const text = decoder.decode(bytes);
    if (!/\bFBXVersion:\s*\d+/.test(text)) throw new ModelError("modelFailed");
    for (const match of text.matchAll(/\b(Vertices|PolygonVertexIndex):\s*\*(\d+)/g)) {
      const max = match[1] === "Vertices" ? MODEL_VERTEX_LIMIT * 3 : MODEL_VERTEX_LIMIT;
      if (Number(match[2]) > max) throw new ModelError("modelTooLarge");
    }
    return;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const wide = view.getUint32(23, true) >= 7500;
  let offset = 27;
  let allocated = 0;
  let nodes = 0;
  const size = () => {
    const value = wide ? Number(view.getBigUint64(offset, true)) : view.getUint32(offset, true);
    offset += wide ? 8 : 4;
    return value;
  };
  // The records are stored in depth-first order. After the properties comes either
  // another record or a zero terminator. Version 7500 introduced 64-bit headers.
  const ends: number[] = [];
  while (ends.length || offset + 176 < bytes.length) {
    signal.throwIfAborted();
    const end = size();
    const count = size();
    const propertyBytes = size();
    const nameLength = view.getUint8(offset++);
    const name = decoder.decode(bytes.subarray(offset, offset + nameLength));
    offset += nameLength;
    const limit = ends.at(-1) ?? bytes.length;
    const propertiesEnd = offset + propertyBytes;
    if (end === 0) {
      if (nameLength || count || propertyBytes) throw new ModelError("modelFailed");
      if (!ends.length) break;
    } else if (end < propertiesEnd || end > limit) throw new ModelError("modelFailed");
    if (++nodes > 100_000 || ends.length > 128 || count > MODEL_VERTEX_LIMIT)
      throw new ModelError("modelTooLarge");
    for (let i = 0; i < count; i++) {
      const type = String.fromCharCode(view.getUint8(offset++));
      if (type === "S" || type === "R") {
        offset += 4 + view.getUint32(offset, true);
        continue;
      }
      const width = WIDTHS[type];
      if (!width) throw new ModelError("modelFailed");
      if (type === type.toUpperCase()) {
        offset += width;
        continue;
      }
      const length = view.getUint32(offset, true);
      const encoding = view.getUint32(offset + 4, true);
      const stored = view.getUint32(offset + 8, true);
      offset += 12;
      const expanded = length * width;
      allocated += length * Math.max(width, 8);
      if (
        allocated > MODEL_BYTE_LIMIT * 8 ||
        (name === "PolygonVertexIndex" && length > MODEL_VERTEX_LIMIT) ||
        (name === "Vertices" && length > MODEL_VERTEX_LIMIT * 3)
      )
        throw new ModelError("modelTooLarge");
      if (
        offset + stored > propertiesEnd ||
        encoding > 1 ||
        (encoding === 0 && stored !== expanded)
      )
        throw new ModelError("modelFailed");
      if (encoding === 1)
        await checkArray(bytes.subarray(offset, offset + stored), expanded, signal);
      offset += stored;
    }
    if (offset !== propertiesEnd || offset > limit) throw new ModelError("modelFailed");
    if (end > offset) ends.push(end);
    while (ends.at(-1) === offset) ends.pop();
  }
}
