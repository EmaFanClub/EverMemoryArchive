export const ROOM_BYTES = 512; // One command, excluding the newline.
export const ROOM_REPLY_BYTES = 2048;
export const ROOM_PENDING = 8;

// Split before decoding: the limits are byte counts, not character counts.
export async function frames(stream: AsyncIterable<Buffer>, limit: number, onFrame: (text: string) => void) {
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  let tail: Buffer | null = null;
  for await (const bytes of stream) {
    const chunk: Buffer = tail ? Buffer.concat([tail, bytes]) : bytes;
    let start = 0;
    for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
      if (end - start > limit) throw Error("bad length");
      onFrame(utf8.decode(chunk.subarray(start, end)));
      start = end + 1;
    }
    if (chunk.length - start > limit) throw Error("bad length");
    tail = start < chunk.length ? chunk.subarray(start) : null;
  }
  if (tail) throw Error("incomplete frame");
}
