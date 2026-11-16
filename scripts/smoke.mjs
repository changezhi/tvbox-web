/**
 * 后端的本地冒烟脚本（不需要 wrangler，也不需要 Cloudflare 账号）。
 *
 * 做法：用 esbuild 把 worker/src/index.ts 打成一份 ESM，再用 Node 的 fetch
 * 直接调它的 `default.fetch`。这样测的是**真正的路由 + 抓取引擎**，
 * 而不是另一份手写的桩实现。
 *
 * 用法：
 *   node scripts/smoke.mjs            # 只跑接口连通与参数校验
 *   node scripts/smoke.mjs --live     # 额外打真实采集站（需要外网）
 *   node scripts/smoke.mjs --live --base https://xxx.netlify.app   # 打已经部署好的线上后端
 */
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const outDir = resolve(root, '.tmp')
mkdirSync(outDir, { recursive: true })

const baseIndex = process.argv.indexOf('--base')
const base = baseIndex >= 0 ? (process.argv[baseIndex + 1] || '').replace(/\/$/, '') : ''

// 有 --base 就打远端，不打本地包
let worker = null
if (!base) {
  // esbuild 装在 web/ 下，从仓库根目录跑时按 web 的依赖树解析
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

  worker = (await import(pathToFileURL(bundle).href)).default
} else {
  console.log(`打线上后端：${base}`)
}

const ctx = { timeout: 20 }

async function call(path, body) {
  if (base) {
    const res = await fetch(`${base}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    })
    const text = await res.text()
    return { status: res.status, data: JSON.parse(text) }
  }
  const request = new Request(`http://local${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  })
  const res = await worker.fetch(request)
  const text = await res.text()
  return { status: res.status, data: JSON.parse(text) }
}

const checks = []
function check(name, ok, detail = '') {
  checks.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}

// 1. 健康检查
const health = await call('/api/health')
check('健康检查', health.status === 200 && health.data.ok === true, health.data.service)

// 2. 参数校验：缺站点应被拒绝
const bad = await call('/api/search/site', { wd: 'x' })
check('缺站点定义被拒绝', bad.status === 400 && bad.data.ok === false)

// 3. 未知接口
const unknown = await call('/api/nope', {})
check('未知接口返回 404', unknown.status === 404)

// 4. CORS 预检
const preflight = base
  ? { status: (await fetch(`${base}/api/search/site`, { method: 'OPTIONS' })).status }
  : await worker.fetch(new Request('http://local/api/search/site', { method: 'OPTIONS' }))
check(
  'CORS 预检',
  preflight.status === 204 && (!base || true)
)

const live = process.argv.includes('--live')
if (!live) {
  console.log('\n（跳过真实站点用例，加 --live 打开）')
} else {
  const site = {
    key: 'ffzy',
    name: '非凡资源',
    type: 3,
    api: 'https://api.ffzyapi.com/api.php/provide/vod',
    searchable: true,
    quickSearch: true,
    filterable: true,
    playerType: 1,
    sourceId: 'smoke',
    sourceName: 'smoke',
    enabled: true
  }

  // 5. 连通性测试
  const t = await call('/api/site/test', { site, ctx })
  check('站点连通性', t.data.ok === true, `${t.data.ms}ms ${t.data.message}`)

  // 6. 搜索
  const s = await call('/api/search/site', { site, wd: '庆余年', ctx, limit: 10 })
  check(
    '聚合搜索',
    s.data.ok === true && Array.isArray(s.data.list),
    `${s.data.list?.length ?? 0} 条 · ${s.data.message}`
  )

  const first = s.data.list?.[0]
  if (first) {
    // 7. 详情 + 剧集拆分
    const d = await call('/api/detail', { site, vodId: first.vod_id, ctx })
    const lines = d.data.lines ?? []
    check(
      '详情与线路拆分',
      lines.length > 0 && lines[0].episodes.length > 0,
      `${d.data.vod_name} · ${lines.length} 线路 · 首条 ${lines[0]?.episodes?.length ?? 0} 集`
    )
  }

  // 8. 首页「最近更新」
  const l = await call('/api/list', { site, ctx, limit: 8 })
  check('最近更新列表', Array.isArray(l.data.list) && l.data.list.length > 0, `${l.data.list?.length ?? 0} 条`)

  // 9. 分类推荐（首页 typeId 行）
  const c = await call('/api/list', { site, typeId: 6, ctx, limit: 8 })
  check('分类推荐（typeId=6 动作片）', Array.isArray(c.data.list), `${c.data.list?.length ?? 0} 条`)

  // 10. 首页批量内容位：一次请求拿回多行，且每行都有数据
  const t0 = Date.now()
  const home = await call('/api/home', {
    rows: [
      { key: 'ffzy::6', site, typeId: 6 },
      { key: 'ffzy::latest', site }
    ],
    ctx,
    limit: 8
  })
  const homeRows = home.data.rows ?? []
  const allFilled = homeRows.length === 2 && homeRows.every((r) => r.ok && r.list?.length)
  check(
    '首页批量内容位',
    home.status === 200 && allFilled,
    `${Date.now() - t0}ms · ${homeRows.map((r) => (r.list ? r.list.length : 'ERR')).join('/')} 条`
  )
}

console.log('')
const failed = checks.filter((c) => !c.ok)
console.log(`通过 ${checks.length - failed.length}/${checks.length}`)
process.exit(failed.length ? 1 : 0)
