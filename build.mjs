import { execFileSync } from 'node:child_process'
import { build } from 'esbuild'

process.chdir(import.meta.dirname)
function run(script, ...args) {
  execFileSync(process.execPath, [script, ...args], { stdio: 'inherit' })
}

run('node_modules/typescript/bin/tsc', '--noEmit')
run('node_modules/@prismshadow/penguin-core/bin/gen-ifaces.mjs',
  '--project', 'tsconfig.json', '--sources', 'src', '--out', 'ifaces.json')

for (const [source, file] of [['main', 'main.js'], ['ema-mcp', 'ema-mcp.mjs'], ['dreaming', 'dreaming.js']]) await build({
  entryPoints: [`src/${source}.ts`],
  outfile: `dist/${file}`,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  keepNames: true,
})
await build({
  entryPoints: ['studio/app.ts', 'studio/style.css'],
  outdir: 'workbenches/ema-studio/ui',
  bundle: true,
  platform: 'browser',
  format: 'esm',
  target: 'es2022',
})
