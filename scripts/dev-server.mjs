/**
 * 本地后端服务：把 worker/src/index.ts 直接跑在 Node 上。
 *
 * 用途有两个：
 *  1. 没有 Cloudflare 账号时也能在本地把整站跑起来（前端 ?engine=http://127.0.0.1:8787）；
 *  2. 改完抓取逻辑不用部署就能验证。
 *
 * 它只做一件事：把 HTTP 请求翻译成 Worker 的 `fetch(Request)` 调用。
 * 生产环境用的是真正的 Workers 运行时，这里只是同一份代码的本地载体。
 */
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const outDir = resolve(root, '.tmp')
mkdirSync(outDir, { recursive: true })

const requireFromWeb = createRequire(resolve(root, 'web/package.json'))
const { build } = requireFromWeb('esbuild')

const bundle = resolve(outDir, 'worker.mjs')
await build({
  entryPoints: [resolve(root, 'worker/src/index.ts')],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  outfile: bundle,
  logLevel: 'warning'
})

const worker = (await import(pathToFileURL(bundle).href)).default
const port = Number(process.env.PORT ?? 8787)

const server = createServer(async (req, res) => {
  const url = `http://127.0.0.1:${port}${req.url ?? '/'}`
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const body = chunks.length ? Buffer.concat(chunks).toString('utf-8') : undefined

  let response
  try {
    const request = new Request(url, {
      method: req.method ?? 'GET',
      headers: { 'Content-Type': req.headers['content-type'] ?? 'application/json' },
      body: body && req.method !== 'GET' && req.method !== 'HEAD' ? body : undefined
    })
    response = await worker.fetch(request)
  } catch (err) {
    response = new Response(JSON.stringify({ ok: false, error: err.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    })
  }

  res.statusCode = response.status
  response.headers.forEach((v, k) => res.setHeader(k, v))
  const text = await response.text()
  res.end(text)

  console.log(`${req.method} ${req.url} → ${response.status}`)
})

server.listen(port, '127.0.0.1', () => {
  console.log(`TVBox 抓取后端已启动：http://127.0.0.1:${port}`)
  console.log(`健康检查：http://127.0.0.1:${port}/api/health`)
})
