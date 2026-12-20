// Deployed Life carries a pinned copy of this EMA source file. In a source
// checkout use the package directly. No SDK, network, credentials or model.
import {existsSync,readFileSync} from "node:fs";
const file=new URL("./world-attention.ts",import.meta.url);
const core=existsSync(file)?file:new URL("../../src/cognition/world-attention.ts",import.meta.url);
const {evaluateWorldAttention}=await import(core.href);
const sample=JSON.parse(readFileSync(0,"utf8"));
process.stdout.write(JSON.stringify(evaluateWorldAttention(sample)));
