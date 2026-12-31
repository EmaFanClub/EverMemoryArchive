// A motion is not a reply: only the final record can settle the outbox.
// Keep self-contained: the host bridge embeds this same reader via toString().
export async function readStudioReply(response,id,onMotion) {
  if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "application/x-ndjson")
    return response.json();
  let rest="";
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines=(rest+chunk).split("\n");
    rest=lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      const frame=JSON.parse(line);
      if (frame?.ok===false || typeof frame?.say==="string" || typeof frame?.state==="string") return frame;
      if (onMotion && frame?.ok===true && frame.id===id && frame.motion && !frame.recovered) {
        onMotion(frame);
        onMotion=undefined;
      }
    }
  }
  // A truncated response takes the normal delivery lookup path.
  return JSON.parse(rest);
}
