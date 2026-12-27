/**
 * 直播转流代理（Cloudflare Worker）
 *
 * 为什么需要：网页版是 https 站点，浏览器不允许它去请求 http 的直播流（混合内容），
 * 而且很多直播服务器不返回跳域许可。这两条任何一条都会让 m3u8 放不出来。
 * 这个 Worker 替浏览器去取，再把播放列表里的每个地址也改写成走自己，
 * 于是 http 的分片也变成 https 回来，浏览器就能放了。
 *
 * 用法：https://<你的worker域名>/p?u=<encodeURIComponent(播放地址)>
 * 只给自己用，别公开传播。
 */
export default {
  async fetch(request) {
    const url = new URL(request.url)
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'GET,HEAD,OPTIONS'
    }
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })

    const target = url.searchParams.get('u')
    if (!target) return new Response('用法：/p?u=<播放地址>', { status: 400, headers: cors })
    if (!/^https?:\/\//i.test(target)) return new Response('只支持 http(s) 地址', { status: 400, headers: cors })

    let res
    try {
      res = await fetch(target, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122 Mobile Safari/537.36',
          Referer: new URL(target).origin + '/'
        },
        redirect: 'follow',
        cf: { cacheTtl: 0 }
      })
    } catch (e) {
      return new Response('上游取不到：' + (e && e.message ? e.message : e), { status: 502, headers: cors })
    }

    const type = res.headers.get('content-type') || ''
    const isPlaylist = /mpegurl/i.test(type) || /\.m3u8(\?|#|$)/i.test(target)

    if (!isPlaylist) {
      // 分片、密钥之类的原始内容，直接转发
      const h = new Headers(res.headers)
      Object.keys(cors).forEach((k) => h.set(k, cors[k]))
      return new Response(res.body, { status: res.status, headers: h })
    }

    const text = await res.text()
    const base = res.url || target
    const body = text
      .split(/\r?\n/)
      .map((line) => {
        const t = line.trim()
        if (!t) return line
        if (t.charAt(0) === '#') {
          // EXT-X-KEY / EXT-X-MAP 这类标签里的 URI 也要改写
          return t.replace(/URI="([^"]+)"/g, (_m, u) => 'URI="' + wrap(u, base) + '"')
        }
        return wrap(t, base)
      })
      .join('\n')

    const headers = new Headers({
      'Content-Type': 'application/vnd.apple.mpegurl',
      'Cache-Control': 'no-store'
    })
    Object.keys(cors).forEach((k) => headers.set(k, cors[k]))
    return new Response(body, { status: 200, headers })
  }
}

/** 把播放列表里的一条地址换成走代理的绕对路径 */
function wrap(ref, base) {
  let abs
  try {
    abs = new URL(ref, base).toString()
  } catch (e) {
    return ref
  }
  return '/p?u=' + encodeURIComponent(abs)
}
