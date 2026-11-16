/**
 * 把 worker 源码打成自包含的 Netlify Edge Function（netlify/edge-functions/engine.js）。
 *
 * 用法：node scripts/build-edge-fn.mjs
 *
 * 打包目标 platform=neutral，运行时只需要标准 fetch / TextDecoder，
 * 所以 Deno 原生的 Edge 环境直接能跑。
 */
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const requireFromWeb = createRequire(resolve(root, 'web/package.json'))
const { build } = requireFromWeb('esbuild')

const outDir = resolve(root, 'netlify/edge-functions')
mkdirSync(outDir, { recursive: true })

const result = await build({
  entryPoints: [resolve(outDir, 'entry.ts')],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  outfile: resolve(outDir, 'engine.js'),
  logLevel: 'warning',
  metafile: true,
  // Edge Function 的路由声明，由 Netlify 读取
  footer: { js: "export const config = { path: '/api/*' }" }
})

const bytes = Object.values(result.metafile.outputs).reduce((n, o) => n + o.bytes, 0)
console.log(`已生成 netlify/edge-functions/engine.js（${(bytes / 1024).toFixed(1)} KB）`)
