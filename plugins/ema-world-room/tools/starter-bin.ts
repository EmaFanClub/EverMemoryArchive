/** The room and partner readers expect a byte count, UTF-8 JSON and a 4-byte aligned payload. */
export function binary(header: object, body: Uint8Array): Uint8Array<ArrayBuffer> {
  const json = new TextEncoder().encode(JSON.stringify(header));
  const offset = 4 + Math.ceil(json.length / 4) * 4;
  const bytes = new Uint8Array(offset + body.length);
  new DataView(bytes.buffer).setUint32(0, json.length, true);
  bytes.set(json, 4);
  bytes.set(body, offset);
  return bytes;
}
