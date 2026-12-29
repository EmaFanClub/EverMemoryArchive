export const FRAME_BYTES = 60 * 1024;
export const projectionBytes = (monitor: boolean) => monitor ? 2048 : 768;
export const encounterGreeting = "encounter-v1";

// Objects are events in both directions. Only the transport can write a
// terminal string; it cannot collide with a field in a visitor's event.
export const replaced = '"replaced"';

function object(value: unknown): object {
  if (!value || typeof value !== "object" || Array.isArray(value) || !Object.keys(value).length)
    throw Error("invalid frame");
  return value;
}

function encode(value: unknown, limit: number): string {
  const text = JSON.stringify(object(value));
  if (text?.[0] !== "{" || text === "{}") throw Error("invalid frame");
  if (Buffer.byteLength(text) > limit) throw Error("bad length");
  return text + "\n";
}

export const roomFrame = (value: unknown) => encode(value, FRAME_BYTES);
export const projectionFrame = (value: unknown, monitor: boolean) => encode(value, projectionBytes(monitor));
export const readFrame = (text: string) => object(JSON.parse(text));

// Split before decoding: the limits are byte counts, not character counts.
export async function frames(stream: AsyncIterable<Buffer>, limit: number, onFrame: (text: string) => void) {
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  const tail = Buffer.allocUnsafe(limit);
  let length = 0;
  for await (const bytes of stream) {
    let start = 0;
    for (let end = bytes.indexOf(10); end !== -1; end = bytes.indexOf(10, start)) {
      if (length + end - start > limit) throw Error("bad length");
      if (length) bytes.copy(tail, length, start, end);
      onFrame(utf8.decode(length ? tail.subarray(0, length + end - start) : bytes.subarray(start, end)));
      length = 0;
      start = end + 1;
    }
    if (length + bytes.length - start > limit) throw Error("bad length");
    length += bytes.copy(tail, length, start);
  }
  if (length) throw Error("incomplete frame");
}
