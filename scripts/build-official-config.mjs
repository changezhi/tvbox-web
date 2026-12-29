/**
 * 把 tvbox.org 的官方配置转换成网页版能吃的格式。
 *
 * 官方那份 160 个站点几乎全是 csp_*.js / *.py / drpy 蜘蛛，必须靠 TVBox 的
 * spider.jar 才能跑，浏览器里不可能执行；所以这里只捞它能用的部分——
 * 「解析接口」和「直播源」，站点沿用本仓库实测可用的苹果CMS清单。
 *
 * 被 build-docs.mjs 以 `await import('./build-official-config.mjs')` 调用。
 * 拉取失败时只打警告并退出，不影响整站构建。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const OFFICIAL = 'https://www.tvbox.org/cfg/official.json'
const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const docs = join(root, 'docs')
const isHttp = (v) => /^https?:\/\//i.test(String(v ?? '').trim())

const extra = JSON.parse(readFileSync(join(docs, 'tvbox-web-sources-extra.json'), 'utf8'))

let off = null
try {
  const res = await fetch(OFFICIAL, { signal: AbortSignal.timeout(20000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  off = await res.json()
} catch (err) {
  console.warn(`[官方配置] 拉取失败，跳过转换：${err?.message ?? err}`)
}
if (off) {
  const parses = (Array.isArray(off.parses) ? off.parses : [])
    .filter((p) => p && isHttp(p.url))
    .map((p) => {
      const item = { name: String(p.name || '解析'), type: Number(p.type) || 1, url: String(p.url).trim() }
      if (p.ext && typeof p.ext === 'object') item.ext = p.ext
      return item
    })
  const lives = (Array.isArray(off.lives) ? off.lives : [])
    .filter((l) => l && isHttp(l.url))
    .map((l) => {
      const item = { name: String(l.name || '直播源'), type: l.type ?? 0, url: String(l.url).trim() }
      for (const k of ['ua', 'epg', 'playerType']) {
        if (l[k] !== undefined && l[k] !== '') item[k] = l[k]
      }
      return item
    })

  const out = {
    name: `tvbox.org 官方配置 · 网页版可用部分（解析 ${parses.length} + 直播 ${lives.length} + 苹果CMS ${extra.sites.length} 站）`,
    notice:
      '原配置的站点全是 Spider（csp_*.js / *.py）类型，需要 TVBox 的 spider.jar，浏览器跑不了，已剔除。这里保留官方里能用的解析接口和直播源，并接上实测可用的苹果CMS采集站。',
    sites: extra.sites,
    parses,
    lives,
    home: extra.home
  }
  writeFileSync(join(docs, 'tvbox-web-sources-official.json'), `${JSON.stringify(out, null, 2)}\n`)
  console.log(
    `[官方配置] 已生成 docs/tvbox-web-sources-official.json（解析 ${parses.length} · 直播 ${lives.length} · 站点 ${extra.sites.length}）`
  )
}
