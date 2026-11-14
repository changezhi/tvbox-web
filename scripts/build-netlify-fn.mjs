/**
 * 把 worker 的源码打成一个自包含的 Netlify Function（netlify/functions/api.mjs）。
 *
 * 为什么要预打包：Netlify 自己也会打包，但这里涉及跨目录的 ../../shared 与 ../../worker，
 * 交给它猜不如本地打成单文件，结果确定、体积可控，也省掉一次线上构建的不确定性。
 *
 * 用法：node scripts/build-netlify-fn.mjs
 */
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const requireFromWeb = createRequire(resolve(root, 'web/package.json'))
const { build } = requireFromWeb('esbuild')

const outDir = resolve(root, 'netlify/functions')
mkdirSync(outDir, { recursive: true })

const result = await build({
  entryPoints: [resolve(root, 'netlify/functions/entry.ts')],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  outfile: resolve(outDir, 'api.mjs'),
  logLevel: 'warning',
  metafile: true
})

const bytes = Object.values(result.metafile.outputs).reduce((n, o) => n + o.bytes, 0)
console.log(`已生成 netlify/functions/api.mjs（${(bytes / 1024).toFixed(1)} KB）`)
