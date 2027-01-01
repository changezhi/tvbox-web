import type {
  AppInfo,
  AppSettings,
  CategoryBucket,
  CategoryPage,
  ConfigSource,
  FavoriteItem,
  HistoryGroup,
  HistoryItem,
  HomeSection,
  LibrarySnapshot,
  LiveHealth,
  LiveResolved,
  LiveResult,
  ParseInfo,
  ParseResult,
  ParseTestResult,
  ParsedConfig,
  SearchOptions,
  SearchProgress,
  SearchResponse,
  Site,
  SiteSearchResult,
  TestResult,
  Vod,
  VodDetail
} from '@shared/types'
import { parseConfig } from '@shared/config'
import { normalizeName } from '@/utils/normalize'
import { clearLiveHealth, getLiveHealth, loadLive, probeLive } from './live'
import type { DesktopApi } from './types'

/* ------------------------------------------------------------------ *
 * 存储：网页版没有主进程，订阅 / 收藏 / 历史 / 设置都放 localStorage。
 * 桌面端把这些写在程序同级的 data\ 目录里，语义上等价。
 * ------------------------------------------------------------------ */

const KEY = {
  settings: 'tvboxweb.settings',
  sources: 'tvboxweb.sources',
  overrides: 'tvboxweb.site-overrides',
  library: 'tvboxweb.library',
  parses: 'tvboxweb.parses',
  engine: 'tvboxweb.engine'
} as const

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* 隐私模式 / 配额满：静默降级，功能仍然可用，只是刷新后丢 */
  }
}

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

const DEFAULT_SETTINGS: AppSettings = {
  concurrency: 8,
  timeout: 20,
  userAgent: DEFAULT_UA,
  accent: '#2563EB',
  density: 'comfortable',
  sidebarCollapsed: false,
  filterCommentary: true,
  externalPlayer: {},
  window: { width: 1200, height: 800 },
  theme: 'system',
  ai: { apiKey: '', model: 'deepseek-flash', baseUrl: '' }
}

function readSettings(): AppSettings {
  const stored = readJson<Partial<AppSettings>>(KEY.settings, {})
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    externalPlayer: { ...DEFAULT_SETTINGS.externalPlayer, ...(stored.externalPlayer ?? {}) },
    window: { ...DEFAULT_SETTINGS.window, ...(stored.window ?? {}) },
    ai: { ...DEFAULT_SETTINGS.ai, ...(stored.ai ?? {}) }
  }
}

function writeSettings(patch: Partial<AppSettings>): AppSettings {
  const next = { ...readSettings(), ...patch }
  writeJson(KEY.settings, next)
  return next
}

// 旧版曾自动给访客装过内置源（preset://public-cms）：读到就丢弃，保证老访客打开也是空列表
const readSources = (): ConfigSource[] => {
  const list = readJson<ConfigSource[]>(KEY.sources, [])
  const kept = list.filter((s) => !s.url.startsWith('preset://'))
  if (kept.length !== list.length) writeJson(KEY.sources, kept)
  try {
    localStorage.removeItem('tvboxweb.preset-installed')
  } catch {
    /* 隐私模式：看不到 localStorage 就按空列表处理 */
  }
  return kept
}
const writeSources = (list: ConfigSource[]): void => writeJson(KEY.sources, list)

interface SiteOverride {
  enabled?: boolean
  health?: number
}
type OverrideMap = Record<string, SiteOverride>
const readOverrides = (): OverrideMap => readJson<OverrideMap>(KEY.overrides, {})
const writeOverrides = (map: OverrideMap): void => writeJson(KEY.overrides, map)

/* ------------------------------------------------------------------ *
 * 后端地址
 * ------------------------------------------------------------------ */

function engineUrl(): string {
  const fromQuery = new URLSearchParams(location.search).get('engine')
  if (fromQuery) localStorage.setItem(KEY.engine, fromQuery)

  const stored = localStorage.getItem(KEY.engine)
  const fromEnv = (import.meta.env.VITE_ENGINE_URL as string | undefined) ?? ''
  const fromGlobal = (window as unknown as { __TVBOX_ENGINE__?: string }).__TVBOX_ENGINE__ ?? ''
  return (stored || fromEnv || fromGlobal || '').replace(/\/+$/, '')
}

async function post<T>(
  path: string,
  body: unknown,
  timeoutMs = 60000,
  signal?: AbortSignal
): Promise<T> {
  const base = engineUrl()
  if (!base) {
    throw new Error(
      '后端地址未配置：请用「?engine=你的后端地址」打开一次本站，或在构建时设置 VITE_ENGINE_URL'
    )
  }
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  // 调用方的取消信号（换关键词 / 切分类）要真正传到 fetch 上，否则旧请求还会跑完后端
  const forwardAbort = (): void => controller.abort()
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', forwardAbort, { once: true })
  }
  try {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal
    })
    const text = await res.text()
    let data: unknown
    try {
      data = JSON.parse(text)
    } catch {
      throw new Error(`后端返回了非 JSON 内容（HTTP ${res.status}）`)
    }
    const payload = data as Record<string, unknown>
    if (!res.ok && payload?.ok !== true && !payload?.siteKey) {
      throw new Error(String(payload?.error ?? `后端返回 HTTP ${res.status}`))
    }
    if (payload?.ok === false && payload?.error) throw new Error(String(payload.error))
    return data as T
  } catch (err) {
    const e = err as Error
    if (e.name === 'AbortError') {
      if (timedOut) throw new Error(`后端请求超时（${Math.round(timeoutMs / 1000)}s）`)
      throw new Error('请求已取消')
    }
    throw e
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', forwardAbort)
  }
}

/* ------------------------------------------------------------------ *
 * 订阅解析（带一层内存缓存，避免每次刷新站点列表都重新 parse 一遍）
 * ------------------------------------------------------------------ */

const parsedCache = new Map<string, { stamp: string; parsed: ParsedConfig }>()

function parseSource(source: ConfigSource): ParsedConfig | null {
  if (!source.raw) return null
  const stamp = `${source.id}|${source.name}|${source.lastSync}`
  const hit = parsedCache.get(source.id)
  if (hit && hit.stamp === stamp) return hit.parsed
  try {
    const parsed = parseConfig(source.raw, {
      sourceId: source.id,
      sourceName: source.name,
      defaults: { timeout: readSettings().timeout }
    })
    parsedCache.set(source.id, { stamp, parsed })
    return parsed
  } catch {
    return null
  }
}

function allParsed(): ParsedConfig[] {
  return readSources()
    .filter((s) => s.enabled)
    .map((s) => parseSource(s))
    .filter((p): p is ParsedConfig => p !== null)
}

/** 汇总所有启用源的站点，同名 key 以先出现的为准（与桌面端一致） */
function collectSites(): Site[] {
  const overrides = readOverrides()
  const seen = new Set<string>()
  const out: Site[] = []
  for (const parsed of allParsed()) {
    for (const site of parsed.sites) {
      if (seen.has(site.key)) continue
      seen.add(site.key)
      const merged: Site = { ...site }
      const ov = overrides[site.key]
      if (ov) {
        if (ov.enabled !== undefined) merged.enabled = ov.enabled
        if (ov.health !== undefined) merged.health = ov.health
      }
      out.push(merged)
    }
  }
  out.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
  return out
}

function engineContext(): { timeout: number; userAgent: string; headers: ParsedConfig['headers'] } {
  const settings = readSettings()
  return {
    timeout: settings.timeout,
    userAgent: settings.userAgent,
    headers: allParsed().flatMap((p) => p.headers ?? [])
  }
}

function findSite(key: string): Site {
  const site = collectSites().find((s) => s.key === key)
  if (!site) throw new Error('站点不存在或已被禁用')
  return site
}

/* ------------------------------------------------------------------ *
 * 订阅源增删改查
 * ------------------------------------------------------------------ */

let uidSeq = 0
function newId(): string {
  uidSeq += 1
  return `src_${Date.now().toString(36)}_${uidSeq}`
}

function summarizeSource(source: ConfigSource, parsed: ParsedConfig): ConfigSource {
  return {
    ...source,
    name: source.name || parsed.name,
    siteCount: parsed.sites.length,
    liveCount: parsed.lives.length,
    parseCount: parsed.parses.length,
    notice: parsed.notice,
    error: undefined,
    lastSync: Date.now()
  }
}

async function loadConfigBody(input: { url: string; kind: 'url' | 'file' }): Promise<unknown> {
  if (input.kind === 'file') {
    const pending = PENDING_FILES.get(input.url)
    if (!pending) throw new Error('本地配置文件已失效，请重新选择一次')
    return JSON.parse(pending.replace(/^\uFEFF/, ''))
  }
  const res = await post<{ ok: boolean; config?: unknown; error?: string }>('/api/config/fetch', {
    url: input.url,
    ctx: engineContext()
  })
  if (!res.ok || !res.config) throw new Error(res.error ?? '订阅地址没有返回可用配置')
  return res.config
}

/** 浏览器里选文件：读成文本后挂在一个临时 key 上，由 sources.add 取走 */
const PENDING_FILES = new Map<string, string>()

function pickFile(): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json,application/json'
    input.onchange = () => {
      const file = input.files?.[0]
      if (!file) return resolve(null)
      const reader = new FileReader()
      reader.onload = () => {
        const key = `file_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
        PENDING_FILES.set(key, String(reader.result ?? ''))
        resolve(key)
      }
      reader.onerror = () => resolve(null)
      reader.readAsText(file, 'utf-8')
    }
    input.click()
  })
}

/* ------------------------------------------------------------------ *
 * 搜索：把「一个站点一次请求」拆开发给后端，前端自己做并发池，
 * 这样进度条、单站点失败隔离、取消，都和桌面端行为一致。
 * ------------------------------------------------------------------ */

const progressListeners = new Set<(p: SearchProgress) => void>()
let searchToken = 0
const inFlight = new Set<AbortController>()

function emitProgress(progress: SearchProgress): void {
  for (const listener of progressListeners) {
    try {
      listener(progress)
    } catch {
      /* 某个订阅者出错不影响别人 */
    }
  }
}

/* ------------------------------------------------------------------ *
 * 收藏 / 历史
 * ------------------------------------------------------------------ */

const libraryKey = (siteKey: string, vodId: string): string => `${siteKey}::${vodId}`

interface LibraryStore {
  favorites: FavoriteItem[]
  history: HistoryItem[]
}
const readLibrary = (): LibraryStore => {
  const raw = readJson<Partial<LibraryStore>>(KEY.library, {})
  return {
    favorites: Array.isArray(raw.favorites) ? raw.favorites : [],
    history: Array.isArray(raw.history) ? raw.history : []
  }
}
const writeLibrary = (store: LibraryStore): void => writeJson(KEY.library, store)

/** 按归一化片名把「一部剧多看源」合并成一条，与桌面端 library.ts 的口径一致 */
function groupHistory(items: HistoryItem[]): HistoryGroup[] {
  const groups = new Map<string, HistoryItem[]>()
  for (const item of items) {
    const key = normalizeName(item.name) || item.name
    const bucket = groups.get(key)
    if (bucket) bucket.push(item)
    else groups.set(key, [item])
  }
  const out: HistoryGroup[] = []
  for (const [key, list] of groups) {
    list.sort((a, b) => b.updatedAt - a.updatedAt)
    out.push({
      key,
      name: list[0].name,
      pic: list[0].pic,
      items: list,
      updatedAt: list[0].updatedAt
    })
  }
  out.sort((a, b) => b.updatedAt - a.updatedAt)
  return out
}

/* ------------------------------------------------------------------ *
 * 首页内容位缓存（成功的行缓存 10 分钟；有行失败就只缓存 1 分钟，
 * 让下一次进首页自动重试，而不是让用户顶着错误行干等 10 分钟）
 * ------------------------------------------------------------------ */

let homeCache: { at: number; ttl: number; sections: HomeSection[] } | null = null
const HOME_TTL = 10 * 60 * 1000
const HOME_RETRY_TTL = 60 * 1000

/**
 * 首页每一行的抓取：失败重试 + 硬性时限。
 *
 * 这几个公开采集站本身就抖（实测 20 次里会有 1~2 次连接失败或干脆挂住）。
 * 所以这里做两件事：
 *  1. 失败重试（最多 3 次，间隔递增），把偶发抖动救回来；
 *  2. 整行套一个 18 秒的硬上限——一行慢不该让整个首页一直转圈，
 *     超时的行直接降级成一句提示，用户刷新一次就重试。
 */
const HOME_ROW_DEADLINE = 18000

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`该站点响应太慢（超过 ${Math.round(ms / 1000)} 秒），稍后刷新内容位重试`))
    }, ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      }
    )
  })
}

async function fetchRowWithRetry(
  site: Site,
  typeId: number | string | undefined,
  ctx: ReturnType<typeof engineContext>
): Promise<Vod[]> {
  const attempt = async (): Promise<Vod[]> => {
    const res = await post<{ ok: boolean; list?: Vod[] }>(
      '/api/list',
      { site, typeId, page: 1, limit: 20, ctx },
      (ctx.timeout + 4) * 1000
    )
    return res.list ?? []
  }

  const retrying = async (): Promise<Vod[]> => {
    let lastError: unknown
    for (let i = 0; i < 3; i++) {
      try {
        return await attempt()
      } catch (err) {
        lastError = err
        if (i < 2) await new Promise((r) => setTimeout(r, 400 + i * 600))
      }
    }
    throw lastError
  }

  return withDeadline(retrying(), HOME_ROW_DEADLINE)
}

/**
 * 一次请求把首页所有内容位取回来。
 *
 * 以前是「一行一个请求」，五行就是五次跨洋往返，首屏要等两三秒才填满。
 * 现在合成一个 /api/home，服务端内部并行拉，前端只付一次往返；
 * 批量里某一行失败，再退回单行重试（保留原来那套重试 + 硬时限的兜底）。
 * 老版本后端没有这个接口时（404），也自动退回逐行模式。
 */
interface HomeRowSpec {
  key: string
  site: Site
  typeId?: number | string
}

async function fetchHomeRows(
  rows: HomeRowSpec[],
  ctx: ReturnType<typeof engineContext>
): Promise<Map<string, { list?: Vod[]; error?: string }>> {
  const out = new Map<string, { list?: Vod[]; error?: string }>()

  try {
    const res = await post<{
      ok: boolean
      rows?: { key: string; ok: boolean; list?: Vod[]; error?: string }[]
    }>(
      '/api/home',
      { rows: rows.map(({ key, site, typeId }) => ({ key, site, typeId })), ctx, limit: 20 },
      (ctx.timeout + 6) * 1000
    )
    for (const row of res.rows ?? []) {
      out.set(row.key, row.ok ? { list: row.list ?? [] } : { error: row.error || '抓取失败' })
    }
  } catch {
    // 批量接口不可用（旧后端 / 网络问题）就走下面的逐行兜底
  }

  // 批量没覆盖到、或者标记失败的行，单独重试——站点的抖动不应该整行作废
  await Promise.all(
    rows
      .filter((row) => !out.get(row.key)?.list)
      .map(async (row) => {
        try {
          out.set(row.key, { list: await fetchRowWithRetry(row.site, row.typeId, ctx) })
        } catch (err) {
          out.set(row.key, { error: (err as Error).message })
        }
      })
  )

  return out
}

/* ------------------------------------------------------------------ *
 * 解析接口（网页版只保留「直链放行」，不做服务端换流）
 * ------------------------------------------------------------------ */

function readCustomParses(): ParseInfo[] {
  return readJson<ParseInfo[]>(KEY.parses, [])
}
function writeCustomParses(list: ParseInfo[]): void {
  writeJson(KEY.parses, list)
}

function allParses(): ParseInfo[] {
  const fromConfig: ParseInfo[] = []
  for (const parsed of allParsed()) {
    for (const item of parsed.parses) {
      if (fromConfig.some((x) => x.url === item.url)) continue
      fromConfig.push({ ...item, origin: 'config', flags: [], stat: { ok: 0, fail: 0, lastOk: 0, lastMs: 0 } })
    }
  }
  return [...fromConfig, ...readCustomParses()]
}

const emptyStat = (): ParseInfo['stat'] => ({ ok: 0, fail: 0, lastOk: 0, lastMs: 0 })

/* ------------------------------------------------------------------ *
 * 实施
 * ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ *
 * 分类浏览
 * 后端已经能读站点分类（/api/class/tree）和一页列表（/api/list），
 * 这里把两个接口拼成「大类 → 子分类 → 列表」，并做跨站归并。
 * ------------------------------------------------------------------ */

/**
 * 分类栏最前面的「全部」。
 *
 * 它不是一个真实分类：选中它就等于「不限定分类」，每个站点走「最近更新」
 * （请求不带 typeId），站点只需发一次请求，比逐个分类挨个查便宜得多。
 */
export const ALL_CATEGORY = '全部'

/** 各站叫法归一 */
const CATEGORY_ALIAS: Record<string, string> = {
  韩国剧: '韩剧',
  欧美剧: '美剧',
  日本剧: '日剧',
  香港剧: '港剧',
  台湾剧: '台剧',
  内地综艺: '大陆综艺',
  记录片: '纪录片',
  国产动画: '国产动漫',
  日韩动画: '日韩动漫',
  欧美动画: '欧美动漫'
}

/** 叶子分类名 → 大类；认不出来的就不归到任何大类 */
function bucketOf(name: string): string | null {
  // 解说 / 预告是二创短片，不放进目录
  if (/解说|预告/.test(name)) return null
  // 「喜剧片」「剧情片」里也有「剧」字，所以必须先判电影再判剧
  if (/动漫|动画|番剧|漫剧/.test(name)) return '动漫'
  if (/综艺/.test(name)) return '综艺'
  if (/电影|片/.test(name)) return '电影'
  if (/剧/.test(name)) return '电视剧'
  return null
}

const BUCKET_ORDER = ['电影', '电视剧', '综艺', '动漫']

interface ClassItem {
  id: string
  name: string
  pid: string
}

let categoryCache: { at: number; key: string; buckets: CategoryBucket[] } | null = null

async function fetchClassTree(site: Site): Promise<ClassItem[]> {
  const data = await post<{ list: ClassItem[] }>('/api/class/tree', { site, ctx: engineContext() })
  return (Array.isArray(data?.list) ? data.list : [])
    .map((c) => ({
      id: String(c.id ?? ''),
      name: String(c.name ?? '').trim(),
      pid: String(c.pid ?? '0')
    }))
    .filter((c) => c.id && c.name)
}

function buildBuckets(trees: { site: Site; classes: ClassItem[] }[]): CategoryBucket[] {
  // 大类 → 子分类 → 站点 → 该站点在这个子分类下的分类 id
  const acc = new Map<string, Map<string, Map<string, { siteName: string; ids: string[] }>>>()
  for (const { site, classes } of trees) {
    if (!classes.length) continue
    const parentIds = new Set(classes.map((c) => c.pid).filter((p) => p && p !== '0'))
    const hasChild = classes.some((c) => parentIds.has(c.id))
    // 有层级时只取叶子：父分类很多站点查不到数据
    const leaves = hasChild ? classes.filter((c) => !parentIds.has(c.id)) : classes
    for (const leaf of leaves) {
      const bucket = bucketOf(leaf.name)
      if (!bucket) continue
      const subName = CATEGORY_ALIAS[leaf.name] ?? leaf.name
      let subs = acc.get(bucket)
      if (!subs) {
        subs = new Map()
        acc.set(bucket, subs)
      }
      let bySite = subs.get(subName)
      if (!bySite) {
        bySite = new Map()
        subs.set(subName, bySite)
      }
      const entry = bySite.get(site.key) ?? { siteName: site.name, ids: [] }
      if (!entry.ids.includes(leaf.id)) entry.ids.push(leaf.id)
      bySite.set(site.key, entry)
    }
  }

  const out: CategoryBucket[] = []
  for (const bucket of BUCKET_ORDER) {
    const subs = acc.get(bucket)
    if (!subs?.size) continue
    out.push({
      name: bucket,
      subs: reorderBucketSubs(
        bucket,
        [...subs.entries()].map(([name, bySite]) => ({
          name,
          sites: [...bySite.entries()].map(([siteKey, v]) => ({
            siteKey,
            siteName: v.siteName,
            typeIds: v.ids
          }))
        }))
      )
    })
  }
  return out
}

/** 电影子分类里把伦理片 / 理论片（含常见笔误「理伦片」）挪到战争片后面紧挨着 */
const MOVIE_MOVES = ['伦理片', '理论片', '理伦片']

function reorderBucketSubs(bucket: string, subs: CategoryBucket['subs']): CategoryBucket['subs'] {
  if (bucket !== '电影') return subs
  const moved = subs.filter((s) => MOVIE_MOVES.includes(s.name))
  if (!moved.length) return subs
  moved.sort((a, b) => MOVIE_MOVES.indexOf(a.name) - MOVIE_MOVES.indexOf(b.name))
  const rest = subs.filter((s) => !MOVIE_MOVES.includes(s.name))
  const at = rest.findIndex((s) => s.name === '战争片')
  const to = at >= 0 ? at + 1 : rest.length
  rest.splice(to, 0, ...moved)
  return rest
}

let categoryDiag = { tried: 0, failed: 0, firstError: '' }

async function ensureCategories(force = false): Promise<CategoryBucket[]> {
  const sites = collectSites().filter(
    (s) => s.enabled && !s.unsupported && s.api && (s.type === 3 || s.type === 4)
  )
  // 站点集合变了（换订阅 / 启停站点）缓存立即作废，不能继续拿上一套目录
  const key = sites.map((s) => s.key).join('|')
  if (!force && categoryCache && categoryCache.key === key && Date.now() - categoryCache.at < 10 * 60_000) {
    return categoryCache.buckets
  }
  const errors: string[] = []
  const picked = sites.slice(0, 12)
  const trees = await Promise.all(
    picked.map(async (site) => {
      try {
        return { site, classes: await fetchClassTree(site) }
      } catch (err) {
        errors.push(`${site.name}：${(err as Error).message}`)
        // 单个站点读不出分类不影响整体目录
        return { site, classes: [] as ClassItem[] }
      }
    })
  )
  const buckets = buildBuckets(trees)
  categoryDiag = { tried: picked.length, failed: errors.length, firstError: errors[0] ?? '' }
  // 一个分类都没读到时不要缓存空结果，否则之后 10 分钟内都读不出目录
  if (buckets.length) categoryCache = { at: Date.now(), key, buckets }
  return buckets
}

/** 某站点在某个分类 id 上的一页 */
async function fetchListPage(
  site: Site,
  typeId: string,
  page: number,
  signal?: AbortSignal
): Promise<Vod[]> {
  const data = await post<{ list: Vod[] }>(
    '/api/list',
    {
      site,
      typeId: typeId || undefined,
      page,
      limit: 30,
      ctx: engineContext()
    },
    60000,
    signal
  )
  return (Array.isArray(data?.list) ? data.list : []).map((v) => ({
    ...v,
    siteKey: site.key,
    siteName: site.name
  }))
}

/** 限制同时飞出去的后端请求数：全部子分类一起查时不要一次把上游打满 */
function createLimiter(limit: number): <T>(task: () => Promise<T>) => Promise<T> {
  let active = 0
  const waiting: Array<() => void> = []
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active >= limit) await new Promise<void>((resolve) => waiting.push(resolve))
    active++
    try {
      return await task()
    } finally {
      active--
      const wake = waiting.shift()
      if (wake) wake()
    }
  }
}

const api: DesktopApi = {
  async info(): Promise<AppInfo> {
    return {
      version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.0.0',
      electron: '—',
      chrome: navigator.userAgent,
      node: '—',
      platform: 'web',
      userData: '浏览器 localStorage'
    }
  },

  async openExternal(url: string): Promise<void> {
    window.open(url, '_blank', 'noopener,noreferrer')
  },

  settings: {
    async get() {
      return readSettings()
    },
    async set(patch) {
      const next = writeSettings(patch)
      // 站点超时改了要重新归一化一遍配置，否则 parse 缓存里还是旧超时
      parsedCache.clear()
      return next
    }
  },

  sources: {
    async list() {
      return readSources()
    },

    async add(input) {
      const kind = input.kind ?? 'url'
      const body = await loadConfigBody({ url: input.url, kind })
      const id = newId()
      const parsed = parseConfig(body, {
        sourceId: id,
        sourceName: input.name?.trim() || '',
        defaults: { timeout: readSettings().timeout }
      })
      const source: ConfigSource = {
        id,
        name: input.name?.trim() || parsed.name,
        url: input.url,
        kind,
        enabled: true,
        lastSync: 0,
        siteCount: 0,
        liveCount: 0,
        parseCount: 0,
        raw: body
      }
      const saved = summarizeSource(source, parsed)
      const list = [...readSources().filter((s) => s.url !== input.url), saved]
      writeSources(list)
      homeCache = null
      return saved
    },

    async update(id, patch) {
      const list = readSources()
      const index = list.findIndex((s) => s.id === id)
      if (index < 0) throw new Error('配置源不存在')
      const next = { ...list[index], ...patch }
      list[index] = next
      writeSources(list)
      parsedCache.delete(id)
      // 改名称/地址/启停都换了站点集合，首页内容位缓存必须一起作废
      homeCache = null
      return next
    },

    async remove(id) {
      writeSources(readSources().filter((s) => s.id !== id))
      parsedCache.delete(id)
      homeCache = null
    },

    async sync(id) {
      const list = readSources()
      const index = list.findIndex((s) => s.id === id)
      if (index < 0) throw new Error('配置源不存在')
      const source = list[index]
      try {
        const body = await loadConfigBody({ url: source.url, kind: source.kind })
        const parsed = parseConfig(body, {
          sourceId: source.id,
          sourceName: source.name,
          defaults: { timeout: readSettings().timeout }
        })
        const updated = summarizeSource({ ...source, raw: body }, parsed)
        list[index] = updated
        writeSources(list)
        parsedCache.delete(id)
        homeCache = null
        return updated
      } catch (err) {
        const failed = { ...source, error: (err as Error).message }
        list[index] = failed
        writeSources(list)
        return failed
      }
    },

    async syncAll() {
      const ids = readSources()
        .filter((s) => s.enabled)
        .map((s) => s.id)
      const results: ConfigSource[] = []
      for (const id of ids) {
        results.push(await api.sources.sync(id))
      }
      return results
    },

    async pickFile() {
      return pickFile()
    },

    // 站点不内置任何推荐订阅：每个访客默认看到空列表，订阅只能自己导入
    async presets() {
      return []
    },

    async addPreset() {
      throw new Error('本站不提供内置订阅，请导入自己的订阅地址')
    }
  },

  sites: {
    async list() {
      return collectSites()
    },
    async setEnabled(key, enabled) {
      const map = readOverrides()
      map[key] = { ...(map[key] ?? {}), enabled }
      writeOverrides(map)
      homeCache = null
    },
    async setAllEnabled(keys, enabled) {
      const map = readOverrides()
      for (const key of keys) map[key] = { ...(map[key] ?? {}), enabled }
      writeOverrides(map)
      homeCache = null
    },
    async test(key) {
      const site = findSite(key)
      const res = await post<TestResult>('/api/site/test', { site, ctx: engineContext() })
      const map = readOverrides()
      map[key] = { ...(map[key] ?? {}), health: res.ok ? res.ms : -1 }
      writeOverrides(map)
      return res
    }
  },

  search: {
    async run(wd, options?: SearchOptions): Promise<SearchResponse> {
      const keyword = (wd ?? '').trim()
      const started = Date.now()
      if (!keyword) return { wd: keyword, ms: 0, total: 0, results: [] }

      const token = ++searchToken
      const pool = collectSites().filter((s) => s.enabled && s.searchable && !s.unsupported)
      const targets = options?.sites?.length
        ? pool.filter((s) => options.sites?.includes(s.key))
        : pool
      if (!targets.length) return { wd: keyword, ms: 0, total: 0, results: [] }

      const settings = readSettings()
      const concurrency = Math.max(1, Math.min(16, options?.concurrency ?? settings.concurrency ?? 8))
      const limit = options?.limitPerSite ?? 30
      const ctx = engineContext()

      const results: SiteSearchResult[] = []
      let cursor = 0
      let done = 0

      const worker = async (): Promise<void> => {
        for (;;) {
          if (token !== searchToken) return
          const index = cursor++
          if (index >= targets.length) return
          const site = targets[index]
          const controller = new AbortController()
          inFlight.add(controller)
          let result: SiteSearchResult
          try {
            result = await post<SiteSearchResult>('/api/search/site', {
              site,
              wd: keyword,
              limit,
              ctx
            }, 60000, controller.signal)
          } catch (err) {
            result = {
              siteKey: site.key,
              siteName: site.name,
              ok: false,
              ms: 0,
              message: (err as Error).message,
              list: []
            }
          } finally {
            inFlight.delete(controller)
          }
          if (token !== searchToken) return
          results.push(result)
          done++
          emitProgress({ wd: keyword, done, total: targets.length, result })
        }
      }

      await Promise.all(
        Array.from({ length: Math.min(concurrency, targets.length) }, () => worker())
      )

      return { wd: keyword, ms: Date.now() - started, total: targets.length, results }
    },

    async cancel() {
      searchToken++
      for (const controller of inFlight) controller.abort()
      inFlight.clear()
    },

    onProgress(cb) {
      progressListeners.add(cb)
      return () => {
        progressListeners.delete(cb)
      }
    }
  },

  detail: {
    async get(siteKey, vodId) {
      const site = findSite(siteKey)
      return post<VodDetail>('/api/detail', { site, vodId: String(vodId), ctx: engineContext() })
    }
  },

  category: {
    async list() {
      const buckets = await ensureCategories()
      if (!buckets.length) {
        if (!categoryDiag.tried) {
          throw new Error('没有读到分类目录：请先在「影视源」页启用几个苹果CMS站点并测试通过')
        }
        const detail = categoryDiag.firstError
          ? `；${categoryDiag.failed}/${categoryDiag.tried} 个站点请求失败（${categoryDiag.firstError}）`
          : ''
        throw new Error(`没有读到分类目录：已查询 ${categoryDiag.tried} 个苹果CMS站点，都没有返回可用分类${detail}`)
      }
      return buckets
    },
    async browse(bucket, sub = '', page = 1, options) {
      const buckets = await ensureCategories()
      // 最前面的「全部」不分大类：每个站点只发一次「最近更新」请求
      const everything = bucket === ALL_CATEGORY
      const target = everything ? undefined : buckets.find((b) => b.name === bucket)
      if (!everything && !target) {
        throw new Error(`没有读到「${bucket}」这个分类，先到「影视源」页测一下站点`)
      }
      const picked = everything || !target ? [] : sub ? target.subs.filter((s) => s.name === sub) : target.subs
      if (!everything && target && !picked.length) {
        throw new Error(`「${bucket}」下没有「${sub}」这个子分类`)
      }

      const grouped = new Map<string, { siteName: string; ids: string[] }>()
      if (everything) {
        // 目录里出现过的站点都算进来；ids 留空 → 请求时不带 typeId，即「最近更新」
        for (const b of buckets) {
          for (const s of b.subs) {
            for (const cs of s.sites) {
              if (!grouped.has(cs.siteKey)) grouped.set(cs.siteKey, { siteName: cs.siteName, ids: [] })
            }
          }
        }
      } else {
        // 大类下的「全部子分类」= 每个子分类都查一遍；子分类多时只取前 8 个，避免一次发太多请求
        for (const s of picked.slice(0, 8)) {
          for (const cs of s.sites) {
            const g = grouped.get(cs.siteKey)
            if (!g) grouped.set(cs.siteKey, { siteName: cs.siteName, ids: [...cs.typeIds] })
            else for (const id of cs.typeIds) if (!g.ids.includes(id)) g.ids.push(id)
          }
        }
      }

      // 同一站点在「全部」下可能对应多个子分类 id：并行去查（全局限流 8），
      // 站点一返回就通过 onResult 回调交给页面先渲染，不用等所有站点都回来。
      const limited = createLimiter(8)
      const emit = (result: SiteSearchResult): void => {
        if (!options?.onResult) return
        try {
          options.onResult(result)
        } catch {
          /* 订阅者异常不影响其余站点抓取 */
        }
      }
      const results = await Promise.all(
        [...grouped.entries()].map(async ([siteKey, g]): Promise<SiteSearchResult> => {
          const started = Date.now()
          try {
            const site = findSite(siteKey)
            const ids = g.ids.length ? g.ids : ['']
            const pages = await Promise.all(
              ids.map((id) => limited(() => fetchListPage(site, id, page, options?.signal)))
            )
            const list: Vod[] = []
            const seen = new Set<string>()
            for (const pageList of pages) {
              for (const v of pageList) {
                const key = String(v.vod_id)
                if (seen.has(key)) continue
                seen.add(key)
                list.push(v)
              }
            }
            const result: SiteSearchResult = {
              siteKey,
              siteName: g.siteName,
              ok: true,
              ms: Date.now() - started,
              message: list.length ? `找到 ${list.length} 条` : '这一页没有数据',
              list
            }
            emit(result)
            return result
          } catch (err) {
            const result: SiteSearchResult = {
              siteKey,
              siteName: g.siteName,
              ok: false,
              ms: Date.now() - started,
              message: (err as Error).message,
              list: []
            }
            emit(result)
            return result
          }
        })
      )
      results.sort((a, b) => Number(b.ok) - Number(a.ok) || a.ms - b.ms)

      const total = results.reduce((n, r) => n + r.list.length, 0)
      // 后端不返回总页数，用「这一页还有没有内容」来判断后面还有没有
      return { page, pageCount: total ? page + 5 : page, bucket, sub, results }
    }
  },

  home: {
    /** 单个影视源的最近更新（首页切换显示源用） */
    async latest(siteKey: string) {
      const site = findSite(siteKey)
      const ctx = engineContext()
      const data = await post<{ list?: Vod[] }>(
        '/api/list',
        { site, typeId: undefined, page: 1, limit: 20, ctx },
        (ctx.timeout + 4) * 1000
      )
      return (Array.isArray(data?.list) ? data.list : []).map((v) => ({
        ...v,
        siteKey: site.key,
        siteName: site.name
      }))
    },

    async sections(force = false) {
      if (!force && homeCache && Date.now() - homeCache.at < homeCache.ttl) {
        return homeCache.sections
      }

      const sites = collectSites().filter((s) => s.enabled && !s.unsupported)
      const ctx = engineContext()
      const configured = allParsed().flatMap((p) => p.home?.sections ?? [])

      const resolveSite = (label: string): Site | undefined => {
        const exact = sites.find((s) => s.key === label)
        if (exact) return exact
        const byName = sites.find((s) => s.name === label)
        if (byName) return byName
        const lower = label.toLowerCase()
        return sites.find(
          (s) =>
            s.key.toLowerCase() === lower ||
            s.name.toLowerCase().includes(lower) ||
            s.key.toLowerCase().includes(lower)
        )
      }

      const rows = configured.length
        ? configured.map((section) => ({ section, site: resolveSite(section.site) }))
        : sites.map((site) => ({
            section: { title: `${site.name} · 最近更新`, site: site.key } as {
              title: string
              site: string
              typeId?: number | string
            },
            site
          }))

      const specs: (HomeRowSpec | null)[] = rows.map(({ section, site }) =>
        site
          ? { key: `${section.site}::${section.typeId ?? 'latest'}`, site, typeId: section.typeId }
          : null
      )
      const batched = await fetchHomeRows(
        specs.filter((s): s is HomeRowSpec => Boolean(s)),
        ctx
      )

      const sections = rows.map(({ section, site }, index): HomeSection => {
        const key = `${section.site}::${section.typeId ?? 'latest'}`
        if (!site) {
          return {
            key,
            title: section.title,
            origin: configured.length ? 'config' : 'default',
            siteKey: section.site,
            items: [],
            error: `配置里写的影视源「${section.site}」不在当前已启用的源里`
          }
        }
        const hit = batched.get(specs[index]?.key ?? key)
        if (hit?.list) {
          return {
            key,
            title: section.title,
            origin: configured.length ? 'config' : 'default',
            siteKey: site.key,
            siteName: site.name,
            items: hit.list
          }
        }
        return {
          key,
          title: section.title,
          origin: configured.length ? 'config' : 'default',
          siteKey: site.key,
          siteName: site.name,
          items: [],
          error: hit?.error ?? '该站点没有返回内容'
        }
      })

      const ttl = sections.some((s) => s.error) ? HOME_RETRY_TTL : HOME_TTL
      homeCache = { at: Date.now(), ttl, sections }
      return sections
    }
  },

  live: {
    async load(force?: boolean): Promise<LiveResult> {
      const lives = allParsed().flatMap((p) =>
        p.lives.map((l) => ({ name: l.name || '直播源', url: l.url }))
      )
      return loadLive(lives, force)
    },
    async resolve(url: string): Promise<LiveResolved> {
      return { url, referer: '' }
    },
    async health() {
      return getLiveHealth()
    },
    probe(urls, options) {
      return probeLive(urls, options)
    },
    async clearHealth() {
      return clearLiveHealth()
    }
  },

  library: {
    async get(): Promise<LibrarySnapshot> {
      const store = readLibrary()
      return {
        favorites: [...store.favorites].sort((a, b) => b.addedAt - a.addedAt),
        history: groupHistory(store.history)
      }
    },

    async toggleFavorite(input) {
      const store = readLibrary()
      const key = libraryKey(input.siteKey, input.vodId)
      const exists = store.favorites.findIndex((f) => libraryKey(f.siteKey, f.vodId) === key)
      if (exists >= 0) {
        store.favorites.splice(exists, 1)
        writeLibrary(store)
        return { favorited: false }
      }
      store.favorites.unshift({ ...input, addedAt: Date.now() })
      writeLibrary(store)
      return { favorited: true }
    },

    async removeFavorite(key) {
      const store = readLibrary()
      store.favorites = store.favorites.filter((f) => libraryKey(f.siteKey, f.vodId) !== key)
      writeLibrary(store)
    },

    async clearFavorites() {
      const store = readLibrary()
      store.favorites = []
      writeLibrary(store)
    },

    async record(input) {
      const store = readLibrary()
      const index = store.history.findIndex(
        (h) =>
          h.siteKey === input.siteKey &&
          h.vodId === input.vodId &&
          h.lineIndex === input.lineIndex &&
          h.epIndex === input.epIndex
      )
      // 桌面端踩过的坑：挂载瞬间写进来的是 position 0 / duration 0，
      // 无条件覆盖会把已经看到的进度抹掉。所以只有在这次真的拿到时长时才改写进度。
      if (index >= 0) {
        const prev = store.history[index]
        store.history[index] = {
          ...prev,
          ...input,
          position: input.duration > 0 ? input.position : prev.position,
          duration: input.duration > 0 ? input.duration : prev.duration,
          updatedAt: Date.now()
        }
      } else {
        store.history.unshift({ ...input, updatedAt: Date.now() })
      }
      store.history = store.history
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 200)
      writeLibrary(store)
    },

    async removeHistory(key) {
      const store = readLibrary()
      store.history = store.history.filter((h) => (normalizeName(h.name) || h.name) !== key)
      writeLibrary(store)
    },

    async clearHistory() {
      const store = readLibrary()
      store.history = []
      writeLibrary(store)
    }
  },

  player: {
    async detect() {
      return []
    },
    async open(url: string, title: string) {
      window.open(url, '_blank', 'noopener,noreferrer')
      return { player: `浏览器新标签页（${title}）`, args: [url] }
    }
  },

  parse: {
    async list() {
      return allParses()
    },
    async resolve(url: string): Promise<ParseResult> {
      const started = Date.now()
      // 网页版没有服务端换流能力：直链原样放行，播放页会用 ArtPlayer 直接试播
      return {
        ok: true,
        url,
        direct: true,
        ms: Date.now() - started,
        attempts: []
      }
    },
    async test(url: string, target?: string): Promise<ParseTestResult> {
      const started = Date.now()
      return {
        ok: /^https?:/i.test(url),
        ms: Date.now() - started,
        target: target ?? url,
        error: /^https?:/i.test(url) ? undefined : '需要一个 http(s) 地址'
      }
    },
    async add(input): Promise<ParseInfo[]> {
      const list = readCustomParses()
      if (!list.some((p) => p.url === input.url)) {
        list.push({
          name: input.name || '未命名解析',
          type: input.type ?? 1,
          url: input.url,
          origin: 'custom',
          flags: input.flags ?? [],
          stat: emptyStat()
        })
        writeCustomParses(list)
      }
      return allParses()
    },
    async remove(url: string): Promise<ParseInfo[]> {
      writeCustomParses(readCustomParses().filter((p) => p.url !== url))
      return allParses()
    },
    async resetStats(): Promise<ParseInfo[]> {
      writeCustomParses(readCustomParses().map((p) => ({ ...p, stat: emptyStat() })))
      return allParses()
    }
  },

  ai: {
    async summarize() {
      throw new Error('网页版首版未启用 AI 剧情总结')
    },
    async summarizeVisual() {
      throw new Error('网页版首版未启用 AI 剧情总结')
    }
  }
}

export function installWebApi(): void {
  ;(window as unknown as { api: DesktopApi }).api = api
}

export { engineUrl }
