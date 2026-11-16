import type { Site } from '../../shared/types'
import { fetchText, parseLooseJson } from './http'
import { getDetail, searchSite, testSite, listOf, classTreeOf } from './engine'
import type { EngineContext } from './engine'

/**
 * TVBox Web 的抓取后端。部署在 Cloudflare Workers 上。
 *
 * 唯一的职责边界：接收「站点定义 + 设置快照 + 要做什么」，返回结构化结果。
 * 它不保存任何用户数据（订阅、收藏、播放进度全在浏览器 localStorage 里），
 * 所以不需要 KV/D1，也不用为每个用户隔离存储。
 *
 * 之所以必须有这一层：苹果CMS 采集站不发 CORS 头，浏览器直连会被拦；
 * 而且这类接口要靠自定义 UA/Referer 才愿意回数据，只有服务端请求才做得到。
 */

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400'
}

interface Payload {
  site?: Site
  ctx?: EngineContext
  wd?: string
  vodId?: string
  limit?: number
  page?: number
  typeId?: number | string
  url?: string
  /** /api/home 批量取内容位时用 */
  rows?: { key?: string; site: Site; typeId?: number | string }[]
}

const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS }
  })

const DEFAULT_CTX: EngineContext = { timeout: 20 }

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS })
    }

    const url = new URL(request.url)
    const path = url.pathname.replace(/\/+$/, '') || '/'

    if (request.method === 'GET') {
      if (path === '/' || path === '/api/health') {
        return json({
          ok: true,
          service: 'tvbox-web-engine',
          version: '1.0.0',
          endpoints: [
            '/api/config/fetch',
            '/api/search/site',
            '/api/detail',
            '/api/site/test',
            '/api/latest',
            '/api/list',
            '/api/home',
            '/api/class/tree'
          ]
        })
      }
      return json({ ok: false, error: '未知接口' }, 404)
    }

    if (request.method !== 'POST') {
      return json({ ok: false, error: '只支持 GET / POST' }, 405)
    }

    let body: Payload
    try {
      body = (await request.json()) as Payload
    } catch {
      return json({ ok: false, error: '请求体不是合法 JSON' }, 400)
    }

    const ctx: EngineContext = { ...DEFAULT_CTX, ...(body.ctx ?? {}) }

    try {
      switch (path) {
        /**
         * 代取订阅配置。订阅地址同样没有 CORS 头，而且经常是放在别人的域名上，
         * 所以只能由后端拉取后把 JSON 回给前端。
         */
        case '/api/config/fetch': {
          if (!body.url || !/^https?:/i.test(body.url)) {
            return json({ ok: false, error: '需要一个 http(s) 订阅地址' }, 400)
          }
          const text = await fetchText(body.url, { timeout: ctx.timeout })
          const parsed = parseLooseJson(text)
          return json({ ok: true, config: parsed })
        }

        case '/api/search/site': {
          if (!body.site) return json({ ok: false, error: '缺少站点定义' }, 400)
          if (!body.wd) return json({ ok: false, error: '缺少搜索关键词' }, 400)
          const result = await searchSite(ctx, body.site, body.wd, body.limit ?? 30)
          return json(result)
        }

        case '/api/detail': {
          if (!body.site || !body.vodId) {
            return json({ ok: false, error: '缺少站点定义或影片 id' }, 400)
          }
          const detail = await getDetail(ctx, body.site, String(body.vodId))
          return json(detail)
        }

        case '/api/site/test': {
          if (!body.site) return json({ ok: false, error: '缺少站点定义' }, 400)
          return json(await testSite(ctx, body.site))
        }

        case '/api/latest': {
          if (!body.site) return json({ ok: false, error: '缺少站点定义' }, 400)
          const list = await listOf(ctx, body.site, undefined, 1, body.limit ?? 20)
          return json({ ok: true, list })
        }

        /**
         * 一页列表（首页内容位用）。带 typeId 就是「分类推荐」，不带就是「最近更新」。
         * 分类浏览的翻页以后也走这里。
         */
        case '/api/list': {
          if (!body.site) return json({ ok: false, error: '缺少站点定义' }, 400)
          const list = await listOf(
            ctx,
            body.site,
            body.typeId ?? undefined,
            Number(body.page ?? 1) || 1,
            body.limit ?? 20
          )
          return json({ ok: true, list })
        }

        case '/api/class/tree': {
          if (!body.site) return json({ ok: false, error: '缺少站点定义' }, 400)
          const list = await classTreeOf(ctx, body.site)
          return json({ ok: true, list })
        }

        /**
         * 首页内容位批量取数：一次请求拿回多行。
         *
         * 为什么要批：首页原本一行发一个请求，五行就是五次跨洋往返，
         * 首屏要等两三轮 RTT 才填满。合并成一次之后，服务端内部并行拉取，
         * 前端只付一次网络往返。单行失败不影响其它行（每行独立 try/catch）。
         */
        case '/api/home': {
          const rows = body.rows ?? []
          if (!rows.length) return json({ ok: false, error: '缺少要抓取的行' }, 400)

          const limit = body.limit ?? 20
          const results = await Promise.all(
            rows.map(async (row) => {
              const key = row.key ?? `${row.site?.key ?? '?'}::${row.typeId ?? 'latest'}`
              if (!row.site) return { key, ok: false, error: '缺少站点定义' }
              try {
                const list = await listOf(ctx, row.site, row.typeId, 1, limit)
                return { key, ok: true, list }
              } catch (err) {
                return { key, ok: false, error: (err as Error).message || '抓取失败' }
              }
            })
          )

          return json({ ok: true, rows: results })
        }

        default:
          return json({ ok: false, error: '未知接口' }, 404)
      }
    } catch (err) {
      return json({ ok: false, error: (err as Error).message || '服务端处理失败' }, 502)
    }
  }
}
