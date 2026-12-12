export function sourceBytes(source: string): Uint8Array<ArrayBuffer> {
  const encoded = source.slice(source.indexOf(",") + 1);
  // Avoid materializing an array of individual strings for multi-megabyte models.
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
