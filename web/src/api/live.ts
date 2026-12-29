import type { LiveChannelEntry, LiveHealth, LiveResult, LiveSourceStat } from '@shared/types'

/**
 * 网页版电视直播：拉取直播源文本（txt / m3u）、解析分组与频道，并做线路体检。
 *
 * 桌面端这些逻辑在主进程里（main/live.ts），网页版没有主进程，按同样的口径
 * 在浏览器里实现：直播源是跨域的纯文本，需要对方允许 CORS 或者走转流代理；
 * m3u8 的「拉得到播放列表」也等价于浏览器里能不能播，所以体检直接用 fetch。
 */

const CACHE_MS = 5 * 60_000
const HEALTH_TTL = 10 * 60_000
const FETCH_TIMEOUT = 20_000
const PROBE_TIMEOUT = 8_000

export interface LiveInput {
  name: string
  url: string
}

interface LiveEntry {
  group: string
  name: string
  url: string
  source?: string
}

interface RawLiveSource {
  name: string
  url: string
  entries: LiveEntry[]
  error?: string
}

/** 一条都没配时退回内置的公开源：网页版没有桌面端的「配置里必须有 lives」这一层 */
export const DEFAULT_LIVES: LiveInput[] = [
  { name: '内置公开直播源（IPv4 · txt）', url: 'https://live.zbds.top/tv/iptv4.txt' }
]

const JUNK_GROUP = /^(更新时间|公告|通知|声明|免责)\b/
const JUNK_CHANNEL = /^(www\.|https?:|支持作者$)|^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/i

const onHttps = (): boolean => location.protocol === 'https:'

/**
 * 转流代理地址。地址栏带 ?proxy=https://xxx 打开一次就会记到本地，之后自动用；
 * 没配代理时返回空串，走原来的「http 换 https」兜底。
 */
function proxyBase(): string {
  try {
    const fromQuery = new URLSearchParams(location.search).get('proxy')
    if (fromQuery) {
      localStorage.setItem('tvboxweb.proxy', fromQuery)
      return fromQuery.replace(/\/+$/, '')
    }
    const saved = localStorage.getItem('tvboxweb.proxy')
    if (saved) return saved.replace(/\/+$/, '')
  } catch {
    /* 隐私模式：当没配代理处理 */
  }
  return ''
}

function viaProxy(url: string): string {
  return `${proxyBase()}/p?u=${encodeURIComponent(url)}`
}

/** 这条线路在浏览器里能不能放：http 线路在 https 页面会被混合内容拦掉 */
function usable(item: LiveEntry): boolean {
  if (onHttps() && /^http:\/\//i.test(item.url)) {
    item.url = proxyBase() ? viaProxy(item.url) : item.url.replace(/^http:/i, 'https:')
  }
  if (JUNK_GROUP.test(item.group)) return false
  if (JUNK_CHANNEL.test(item.name)) return false
  return true
}

/** txt 格式：`分组名,#genre#` 起一段，下面每行 `频道名,线路1#线路2` */
function parseTxt(text: string): LiveEntry[] {
  const out: LiveEntry[] = []
  let group = '未分组'
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const at = line.indexOf('#genre#')
    if (at >= 0) {
      group = line.slice(0, at).replace(/,$/, '').trim() || '未分组'
      continue
    }
    const comma = line.indexOf(',')
    if (comma < 0) continue
    const name = line.slice(0, comma).trim()
    const urls = line
      .slice(comma + 1)
      .split('#')
      .map((u) => u.trim())
      .filter((u) => /^https?:\/\//i.test(u))
    if (!name || !urls.length) continue
    for (const url of urls) out.push({ group, name, url })
  }
  return out
}

/** m3u 格式：#EXTINF 行带 group-title，下一行是地址 */
function parseM3u(text: string): LiveEntry[] {
  const out: LiveEntry[] = []
  let pending: { group: string; name: string } | null = null
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (/^#EXTINF/i.test(line)) {
      const group = (line.match(/group-title="([^"]*)"/i) || [])[1] || '未分组'
      const tail = line.slice(line.lastIndexOf(',') + 1).trim()
      const tvg = (line.match(/tvg-name="([^"]*)"/i) || [])[1] || ''
      pending = { group: group.trim() || '未分组', name: tail || tvg.trim() }
      continue
    }
    if (line.charAt(0) === '#') continue
    if (!pending) continue
    if (/^https?:\/\//i.test(line) && pending.name) {
      out.push({ group: pending.group, name: pending.name, url: line })
    }
    pending = null
  }
  return out
}

function parseAny(text: string): LiveEntry[] {
  return /#EXTM3U|#EXTINF/i.test(text) ? parseM3u(text) : parseTxt(text)
}

/** 把各直播源的频道按「分组 + 频道名」合并，同名多条线路并到一个频道里 */
function groupChannels(entries: LiveEntry[]): LiveResult['groups'] {
  const order: string[] = []
  const groups = new Map<string, { name: string; channels: LiveChannelEntry[]; index: Map<string, LiveChannelEntry> }>()
  for (const item of entries) {
    let g = groups.get(item.group)
    if (!g) {
      g = { name: item.group, channels: [], index: new Map() }
      groups.set(item.group, g)
      order.push(item.group)
    }
    const key = item.name.toLowerCase()
    let ch = g.index.get(key)
    if (!ch) {
      ch = { name: item.name, group: item.group, urls: [] }
      g.index.set(key, ch)
      g.channels.push(ch)
    }
    if (!ch.urls.some((u) => u.url === item.url)) {
      ch.urls.push({ url: item.url, source: item.source ?? '' })
    }
  }
  return order.map((name) => ({ name, channels: groups.get(name)!.channels }))
}

async function fetchText(url: string): Promise<string> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT)
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store', credentials: 'omit' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.text()
  } catch (err) {
    const e = err as Error
    throw new Error(e.name === 'AbortError' ? '拉取超时' : e.message)
  } finally {
    clearTimeout(timer)
  }
}

let liveCache: { at: number; signature: string; value: LiveResult } | null = null

function dedupeLives(lives: LiveInput[]): LiveInput[] {
  const seen = new Set<string>()
  const out: LiveInput[] = []
  for (const live of lives) {
    if (!live?.url || seen.has(live.url)) continue
    seen.add(live.url)
    out.push({ name: live.name || '直播源', url: live.url })
  }
  return out
}

export async function loadLive(lives: LiveInput[], force = false): Promise<LiveResult> {
  const list = dedupeLives(lives)
  const effective = list.length ? list : DEFAULT_LIVES
  const signature = effective.map((l) => l.url).join('|')
  if (!force && liveCache && liveCache.signature === signature && Date.now() - liveCache.at < CACHE_MS) {
    return liveCache.value
  }

  const results = await Promise.all(
    effective.map(async (src): Promise<RawLiveSource> => {
      try {
        const text = await fetchText(src.url)
        const entries = parseAny(text)
          .filter(usable)
          .map((e) => ({ ...e, source: src.name }))
        return { name: src.name, url: src.url, entries }
      } catch (err) {
        return { name: src.name, url: src.url, entries: [], error: (err as Error).message || '拉取失败' }
      }
    })
  )

  const entries: LiveEntry[] = []
  const sources: LiveSourceStat[] = results.map((r) => {
    entries.push(...r.entries)
    return { name: r.name, url: r.url, channels: r.entries.length, error: r.error }
  })
  const groups = groupChannels(entries)
  const value: LiveResult = {
    groups,
    sources,
    total: groups.reduce((n, g) => n + g.channels.length, 0)
  }
  liveCache = { at: Date.now(), signature, value }
  return value
}

/* ------------------------------ 线路体检 ------------------------------ */

interface HealthCacheEntry {
  at: number
  value: LiveHealth
}

const healthCache = new Map<string, HealthCacheEntry>()

async function probeOne(url: string, timeout = PROBE_TIMEOUT): Promise<LiveHealth> {
  const hit = healthCache.get(url)
  if (hit && Date.now() - hit.at < HEALTH_TTL) return hit.value

  const started = Date.now()
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeout)
  let value: LiveHealth
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store', credentials: 'omit' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const text = await res.text()
    if (!/#EXTM3U|#EXTINF|\.ts|\.m4s|<html/i.test(text)) throw new Error('不是播放列表')
    value = { ok: true, ms: Date.now() - started, at: Date.now() }
  } catch (err) {
    const e = err as Error
    value = {
      ok: false,
      ms: Date.now() - started,
      at: Date.now(),
      error: e.name === 'AbortError' ? '超时' : e.message || '取不到'
    }
  } finally {
    clearTimeout(timer)
  }
  healthCache.set(url, { at: Date.now(), value })
  return value
}

/** 并发 6 个地探，别把手机网络一次打满 */
export async function probeLive(
  urls: string[],
  options?: { timeout?: number; force?: boolean }
): Promise<Record<string, LiveHealth>> {
  const list = Array.isArray(urls)
    ? urls.filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u))
    : []
  if (options?.force) for (const url of list) healthCache.delete(url)

  const out: Record<string, LiveHealth> = {}
  let cursor = 0
  const workers = Array.from({ length: Math.min(6, list.length) }, async () => {
    while (cursor < list.length) {
      const url = list[cursor++]
      out[url] = await probeOne(url, options?.timeout)
    }
  })
  await Promise.all(workers)
  return out
}

export function getLiveHealth(): Record<string, LiveHealth> {
  const now = Date.now()
  const out: Record<string, LiveHealth> = {}
  for (const [url, entry] of healthCache) {
    if (now - entry.at < HEALTH_TTL) out[url] = entry.value
  }
  return out
}

export function clearLiveHealth(): Record<string, LiveHealth> {
  healthCache.clear()
  return {}
}
