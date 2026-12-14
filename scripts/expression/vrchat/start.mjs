import { openBridge } from "./osc.mjs";
if (!process.argv.includes("--local")) {
  console.log("仅本机：node start.mjs --local （不会启动 VRChat）");
  process.exit(0);
}
const bridge = openBridge();
try {
  await bridge.ready;
} catch (err) {
  console.error("无法接收 OSC (127.0.0.1:9001)：" + err.code + "。请检查端口是否被其他程序使用。");
  process.exit(1);
}
console.log("等待 Snow。请在 VRChat 开启 OSC，并在 Snow 的表情菜单切换 EMA。");
const input = process.stdin;
if (input.isTTY) input.setRawMode(true);
async function quit() {
  if (input.isTTY) input.setRawMode(false);
  input.pause();
  await bridge.close();
  process.exit(0);
}
input.on("data", (chunk) => {
  const key = chunk.toString().toLowerCase();
  if (["\u0003", "\u001b", "q"].includes(key)) void quit();
  else if (/^[0123]$/.test(key)) bridge.preview(key);
});
input.once("end", quit);
process.once("SIGINT", quit);
process.once("SIGTERM", quit);
