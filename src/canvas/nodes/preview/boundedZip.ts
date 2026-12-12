import JSZip from "jszip";

const MAX_ENTRIES = 2_048;
export type ZipLimits = {
  maxEntry: number;
  tooLarge: () => Error;
};
const MAX_EXPANDED = 64 * 1024 * 1024;

export function validateZip(bytes: Uint8Array, limits: ZipLimits): void {
  if (bytes.length > 16 * 1024 * 1024) throw limits.tooLarge();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  for (; end >= Math.max(0, bytes.length - 65_557); end--) {
    if (
      view.getUint32(end, true) === 0x06054b50 &&
      end + 22 + view.getUint16(end + 20, true) === bytes.length
    )
      break;
  }
  if (end < Math.max(0, bytes.length - 65_557)) throw new Error("invalid-zip");
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  if (
    view.getUint32(end + 4, true) !== 0 ||
    count === 0 ||
    count > MAX_ENTRIES ||
    view.getUint16(end + 8, true) !== count
  )
    throw new Error("unsupported-zip");
  let total = 0;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50)
      throw new Error("invalid-zip");
    const size = view.getUint32(offset + 24, true);
    total += size;
    if (size > limits.maxEntry || total > MAX_EXPANDED || view.getUint16(offset + 8, true) & 1)
      throw limits.tooLarge();
    offset +=
      46 +
      view.getUint16(offset + 28, true) +
      view.getUint16(offset + 30, true) +
      view.getUint16(offset + 32, true);
  }
  if (offset !== end) throw new Error("unsupported-zip");
}

function readEntry(
  file: JSZip.JSZipObject,
  signal: AbortSignal,
  limits: ZipLimits,
): Promise<Uint8Array<ArrayBuffer>> {
  const stream = (
    file as JSZip.JSZipObject & {
      internalStream(type: "uint8array"): JSZip.JSZipStreamHelper<Uint8Array>;
    }
  ).internalStream("uint8array");
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    const fail = (error: unknown) => {
      stream.pause();
      signal.removeEventListener("abort", abort);
      reject(error);
    };
    const abort = () => fail(new Error("aborted"));
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    stream
      .on("data", (chunk) => {
        size += chunk.length;
        if (size > limits.maxEntry) {
          fail(limits.tooLarge());
          return;
        }
        chunks.push(chunk);
      })
      .on("error", fail)
      .on("end", () => {
        signal.removeEventListener("abort", abort);
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.length;
        }
        resolve(bytes);
      })
      .resume();
  });
}

/** Check the actual output as well as declared ZIP sizes before handing it to a viewer. */
export async function* zipEntries(bytes: Uint8Array, signal: AbortSignal, limits: ZipLimits) {
  validateZip(bytes, limits);
  const zip = await JSZip.loadAsync(bytes);
  let total = 0;
  for (const entry of Object.values(zip.files)) {
    if (signal.aborted) throw new Error("aborted");
    if (entry.dir) continue;
    if (
      entry.unsafeOriginalName !== entry.name ||
      entry.name.startsWith("/") ||
      entry.name.includes("\\")
    )
      throw new Error("invalid-zip-path");
    const data = await readEntry(entry, signal, limits);
    total += data.length;
    if (total > MAX_EXPANDED) throw limits.tooLarge();
    yield { name: entry.name, data };
  }
}
