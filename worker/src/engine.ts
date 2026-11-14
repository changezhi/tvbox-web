import type { Episode, HeaderRule, Line, Site, SiteSearchResult, Vod, VodDetail, TestResult } from '../../shared/types'
import { asArray, buildCmsBrowseUrl, buildCmsUrl, isCmsOk } from '../../shared/cms'
import { fetchText, matchHeaderRules, parseLooseJson, DEFAULT_UA } from './http'

/**
 * 抓取引擎：把桌面端主进程里那套「苹果CMS 采集站」逻辑搬到 Workers 上。
 *
 * 设计上刻意做成**无状态**的：请求体里带着站点定义和设置快照，函数返回结果，
 * 不读文件、不写缓存。这样同一个 Worker 可以服务任意多个用户，
 * 也不用为此引入 KV / D1 之类的存储。
 */

export interface EngineContext {
  /** 单请求超时（秒） */
  timeout: number
  /** 统一 UA */
  userAgent?: string
  /** 所有启用配置源里的 host→header 通配规则 */
  headers?: HeaderRule[]
}

export type Reason = never

/** 合并全局 headers 规则与站点自身请求头 */
function resolveHeader(ctx: EngineContext, site: Site, url: string): Record<string, string> {
  return {
    'User-Agent': ctx.userAgent || DEFAULT_UA,
    ...matchHeaderRules(url, ctx.headers ?? []),
    ...(site.header ?? {})
  }
}

function fail(site: Site, message: string, ms = 0): SiteSearchResult {
  return { siteKey: site.key, siteName: site.name, ok: false, ms, message, list: [] }
}

/** 站点的绝对基地址，用于把相对海报地址补全 */
function siteBase(api: string): string {
  try {
    const u = new URL(api)
    return `${u.protocol}//${u.host}`
  } catch {
    return ''
  }
}

export function absolutize(src: string, api: string): string {
  const s = (src ?? '').trim()
  if (!s) return ''
  if (/^(https?:|data:|blob:)/i.test(s)) return s
  if (s.startsWith('//')) return `https:${s}`
  const base = siteBase(api)
  if (!base) return s
  if (s.startsWith('/')) return `${base}${s}`
  return `${base}/${s}`
}

/** 把苹果CMS 返回的一条记录归一化成 Vod */
export function cmsItemToVod(raw: Record<string, unknown>, site: Site): Vod {
  const s = (v: unknown): string => (v === undefined || v === null ? '' : String(v).trim())
  return {
    vod_id: s(raw.vod_id ?? raw.id),
    vod_name: s(raw.vod_name ?? raw.name),
    vod_pic: absolutize(s(raw.vod_pic ?? raw.pic), site.api),
    vod_remarks: s(raw.vod_remarks ?? raw.remarks),
    vod_year: s(raw.vod_year ?? raw.year),
    vod_area: s(raw.vod_area ?? raw.area),
    vod_actor: s(raw.vod_actor ?? raw.actor),
    vod_director: s(raw.vod_director ?? raw.director),
    type_name: s(raw.type_name ?? raw.class),
    vod_score: s(raw.vod_score ?? raw.score),
    siteKey: site.key,
    siteName: site.name,
    sourceId: site.sourceId
  }
}

/**
 * 把苹果CMS 的 vod_play_from / vod_play_url 拆成线路与剧集。
 * 约定格式：线路之间用 $$$ 分隔，剧集之间用 # 分隔，剧集名与地址用 $ 分隔。
 */
export function parseLines(from: string, url: string, note = ''): Line[] {
  const froms = (from ?? '').split('$$$')
  const groups = (url ?? '').split('$$$')
  const notes = (note ?? '').split('$$$')
  const lines: Line[] = []

  groups.forEach((group, gi) => {
    const name = (froms[gi] || notes[gi] || `线路${gi + 1}`).trim()
    const episodes: Episode[] = []
    for (const segment of group.split('#')) {
      const seg = segment.trim()
      if (!seg) continue
      const split = seg.indexOf('$')
      const epName = split >= 0 ? seg.slice(0, split).trim() : ''
      const epUrl = split >= 0 ? seg.slice(split + 1).trim() : seg
      if (!epUrl) continue
      episodes.push({
        name: epName || `第${episodes.length + 1}集`,
        url: epUrl,
        index: episodes.length
      })
    }
    if (episodes.length) lines.push({ name, episodes })
  })
  return lines
}

const DEFAULT_LIMIT = 30

async function searchCms(ctx: EngineContext, site: Site, wd: string, limit: number): Promise<Vod[]> {
  // 搜索用 ac=detail：MacCMS V10 的 detail 同时支持 wd 关键词，且一次就带回
  // vod_play_url，省掉一次详情请求。只有配置作者在模板里写了 {ac} 时，才按
  // TVBox 惯例填 videolist（部分老版本 CMS 只认这个写法）。
  const ac = /\{ac\}/i.test(site.api) ? 'videolist' : 'detail'
  const url = buildCmsUrl(site, { ac, wd, pg: 1 })
  const header = resolveHeader(ctx, site, url)
  const text = await fetchText(url, { header, timeout: site.timeout ?? ctx.timeout })
  const payload = parseLooseJson<Record<string, unknown>>(text)
  if (!isCmsOk(payload)) {
    throw new Error(`接口返回异常：${String(payload?.msg ?? 'code 非成功')}`)
  }
  return asArray<Record<string, unknown>>(payload.list)
    .slice(0, limit)
    .map((item) => cmsItemToVod(item, site))
    .filter((v) => v.vod_name && v.vod_id)
}

/** 搜索单个站点；任何异常都收敛成一个 ok:false 的结果，不影响其它站点 */
export async function searchSite(
  ctx: EngineContext,
  site: Site,
  wd: string,
  limit = DEFAULT_LIMIT
): Promise<SiteSearchResult> {
  const start = Date.now()
  if (site.unsupported) return fail(site, site.unsupported)
  if (!site.searchable) return fail(site, '该站点已关闭搜索')
  if (!site.api) return fail(site, '站点未配置接口地址')

  try {
    if (site.type !== 3 && site.type !== 4) {
      return fail(site, site.unsupported ?? '该类型暂不支持搜索')
    }
    const list = await searchCms(ctx, site, wd, limit)
    return {
      siteKey: site.key,
      siteName: site.name,
      ok: true,
      ms: Date.now() - start,
      message: list.length ? `找到 ${list.length} 条` : '没有匹配结果',
      list
    }
  } catch (err) {
    return fail(site, (err as Error).message, Date.now() - start)
  }
}

async function detailCms(ctx: EngineContext, site: Site, vodId: string): Promise<VodDetail> {
  const timeout = site.timeout ?? ctx.timeout
  const url = buildCmsUrl(site, { ac: 'detail', ids: vodId })
  const header = resolveHeader(ctx, site, url)
  const text = await fetchText(url, { header, timeout })
  const payload = parseLooseJson<Record<string, unknown>>(text)
  if (!isCmsOk(payload)) {
    throw new Error(`接口返回异常：${String(payload?.msg ?? 'code 非成功')}`)
  }
  const raw = asArray<Record<string, unknown>>(payload.list)[0]
  if (!raw) throw new Error('接口没有返回该影片的详情')

  const base = cmsItemToVod(raw, site)
  const s = (v: unknown): string => (v === undefined || v === null ? '' : String(v))
  return {
    ...base,
    vod_content: s(raw.vod_content ?? raw.vod_blurb ?? '')
      .replace(/<[^>]+>/g, '')
      .trim(),
    lines: parseLines(s(raw.vod_play_from), s(raw.vod_play_url), s(raw.vod_play_note))
  }
}

export async function getDetail(ctx: EngineContext, site: Site, vodId: string): Promise<VodDetail> {
  if (!site) throw new Error('站点不存在或已被禁用')
  if (site.unsupported) throw new Error(site.unsupported)
  if (!vodId) throw new Error('缺少影片 id')
  if (site.type === 3 || site.type === 4) return detailCms(ctx, site, vodId)
  throw new Error(site.unsupported ?? '该类型暂不支持获取详情')
}

/** 连通性测试：发一次最小请求，能解析出结果就算通 */
export async function testSite(ctx: EngineContext, site: Site): Promise<TestResult> {
  if (site.unsupported) return { ok: false, ms: 0, message: site.unsupported }
  if (!site.api) return { ok: false, ms: 0, message: '站点未配置接口地址' }
  if (site.type !== 3 && site.type !== 4) {
    return { ok: false, ms: 0, message: site.unsupported ?? '该类型暂不支持测试' }
  }

  const start = Date.now()
  try {
    const url = buildCmsUrl(site, { ac: 'detail', pg: 1 })
    const header = resolveHeader(ctx, site, url)
    const text = await fetchText(url, { header, timeout: site.timeout ?? ctx.timeout })
    const payload = parseLooseJson<Record<string, unknown>>(text)
    if (!isCmsOk(payload)) {
      return {
        ok: false,
        ms: Date.now() - start,
        message: `接口返回异常：${String(payload.msg ?? 'code 非成功')}`
      }
    }
    const list = asArray<Record<string, unknown>>(payload.list)
    if (!list.length) {
      return { ok: false, ms: Date.now() - start, message: '接口连通但未返回数据' }
    }
    return {
      ok: true,
      ms: Date.now() - start,
      message: `正常，返回 ${list.length} 条`,
      sample: String(list[0]?.vod_name ?? '')
    }
  } catch (err) {
    return { ok: false, ms: Date.now() - start, message: (err as Error).message }
  }
}

/**
 * 一个站点的一页列表。
 *  - 不给 typeId：走「最近更新」（ac=list 不带 t），首页默认那一行用的就是它；
 *  - 给 typeId：走分类浏览，落到具体叶子分类上。
 */
export async function listOf(
  ctx: EngineContext,
  site: Site,
  typeId?: string | number,
  page = 1,
  limit = 20
): Promise<Vod[]> {
  if (site.unsupported || !site.api) throw new Error(site.unsupported ?? '站点未配置接口地址')
  const hasType = typeId !== undefined && typeId !== null && String(typeId) !== ''
  const url = hasType
    ? buildCmsBrowseUrl(site, 'list', [String(typeId)], page)
    : buildCmsUrl(site, { ac: 'list', pg: page })
  const header = resolveHeader(ctx, site, url)
  const text = await fetchText(url, { header, timeout: site.timeout ?? ctx.timeout })
  const payload = parseLooseJson<Record<string, unknown>>(text)
  if (!isCmsOk(payload)) throw new Error(`接口返回异常：${String(payload.msg ?? 'code 非成功')}`)
  return asArray<Record<string, unknown>>(payload.list)
    .slice(0, limit)
    .map((item) => cmsItemToVod(item, site))
    .filter((v) => v.vod_name && v.vod_id)
}

/** 某个站点的分类列表（ac=list 返回里的 class 字段） */
export async function classTreeOf(
  ctx: EngineContext,
  site: Site
): Promise<{ id: string; name: string; pid: string }[]> {
  if (site.unsupported || !site.api) throw new Error(site.unsupported ?? '站点未配置接口地址')
  const url = buildCmsUrl(site, { ac: 'list', pg: 1 })
  const header = resolveHeader(ctx, site, url)
  const text = await fetchText(url, { header, timeout: site.timeout ?? ctx.timeout })
  const payload = parseLooseJson<Record<string, unknown>>(text)
  if (!isCmsOk(payload)) throw new Error(`接口返回异常：${String(payload.msg ?? 'code 非成功')}`)
  return asArray<Record<string, unknown>>(payload.class).map((c) => ({
    id: String(c.type_id ?? c.id ?? ''),
    name: String(c.type_name ?? c.name ?? ''),
    pid: String(c.type_pid ?? c.pid ?? '0')
  }))
}
