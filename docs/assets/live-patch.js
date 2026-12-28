/*
 * 电视直播补丁
 *
 * 已发布的打包产物里 api.live.load 还是「首版暂未开放」的占位，但直播页的分组、
 * 搜索、多线路切换、内置播放器都是齐的，只缺把直播源的文本拉下来解析成频道。
 * 这里补上这一段：拉 txt（分组用 `,#genre#` 标记）和 m3u，解析成
 * { sources, groups, total } 交给页面。
 *
 * 依赖：window.api 已由主程序装好。同时补上 live.health / live.clearHealth：
 * 浏览器里没有 CORS 的 m3u8 本来也放不出来，所以「取不到播放列表」就等于
 * 不能播，用来把整条线路都失效的频道藏掉。
 */
(function () {
  var CACHE_MS = 300000
  var cache = null

  function fetchText(url) {
    var ctrl = new AbortController()
    var timer = setTimeout(function () {
      ctrl.abort()
    }, 20000)
    return fetch(url, { signal: ctrl.signal, cache: 'no-store', credentials: 'omit' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status)
        return res.text()
      })
      .catch(function (err) {
        if (err && err.name === 'AbortError') throw new Error('拉取超时')
        throw err
      })
      .finally(function () {
        clearTimeout(timer)
      })
  }

  /** txt 格式：`分组名,#genre#` 起一段，下面每行 `频道名,线路1#线路2` */
  function parseTxt(text) {
    var out = []
    var group = '未分组'
    text.split(/\r?\n/).forEach(function (raw) {
      var line = raw.trim()
      if (!line || line.charAt(0) === '#') return
      var at = line.indexOf('#genre#')
      if (at >= 0) {
        group = line.slice(0, at).replace(/,$/, '').trim() || '未分组'
        return
      }
      var comma = line.indexOf(',')
      if (comma < 0) return
      var name = line.slice(0, comma).trim()
      var urls = line
        .slice(comma + 1)
        .split('#')
        .map(function (u) {
          return u.trim()
        })
        .filter(function (u) {
          return /^https?:\/\//i.test(u)
        })
      if (!name || !urls.length) return
      urls.forEach(function (url) {
        out.push({ group: group, name: name, url: url })
      })
    })
    return out
  }

  /** m3u 格式：#EXTINF 行带 group-title，下一行是地址 */
  function parseM3u(text) {
    var out = []
    var lines = text.split(/\r?\n/)
    var pending = null
    lines.forEach(function (raw) {
      var line = raw.trim()
      if (!line) return
      if (/^#EXTINF/i.test(line)) {
        var group = (line.match(/group-title="([^"]*)"/i) || [])[1] || '未分组'
        var tail = line.slice(line.lastIndexOf(',') + 1).trim()
        var tvg = (line.match(/tvg-name="([^"]*)"/i) || [])[1] || ''
        pending = { group: group.trim() || '未分组', name: tail || tvg.trim() }
        return
      }
      if (line.charAt(0) === '#') return
      if (!pending) return
      if (/^https?:\/\//i.test(line) && pending.name) {
        out.push({ group: pending.group, name: pending.name, url: line })
      }
      pending = null
    })
    return out
  }

  function parseAny(text) {
    return /#EXTM3U|#EXTINF/i.test(text) ? parseM3u(text) : parseTxt(text)
  }

  var HTTPS_PAGE = location.protocol === 'https:'
  var JUNK_GROUP = /^(更新时间|公告|通知|声明|免责)\b/
  var JUNK_CHANNEL = /^(www\.|https?:|支持作者$)|^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/i

  /**
   * 转流代理地址。
   *
   * 地址栏带 ?proxy=https://xxx.workers.dev 打开一次就会记到本地，之后自动用。
   * 没配代理时返回空串，走原来的「http 换 https」兜底。
   */
  var PROXY_DEFAULT = ''

  function proxyBase() {
    try {
      var q = new URLSearchParams(location.search).get('proxy')
      if (q) {
        localStorage.setItem('tvboxweb.proxy', q)
        return q.replace(/\/+$/, '')
      }
      var saved = localStorage.getItem('tvboxweb.proxy')
      if (saved) return saved.replace(/\/+$/, '')
    } catch (e) {}
    return PROXY_DEFAULT
  }

  function viaProxy(url) {
    return proxyBase() + '/p?u=' + encodeURIComponent(url)
  }

  /**
   * 这条线路在浏览器里能不能放。
   *
   * 站点是 https，http 的 m3u8 会被浏览器当混合内容拦掉（hls.js 走 fetch），
   * 而且不少直播服务器压根不给跳域许可。配了转流代理就把 http 线路整条交给
   * 代理（播放列表里的分片也会被代理改写，一并变 https）；没配代理时退一步，
   * 把 http 换成 https 再试。换不过去的靠「体检线路」标红隐藏。
   * 水印式的假频道（更新时间、作者推广）也一并滤掉。
   */
  function usable(item) {
    if (HTTPS_PAGE && /^http:\/\//i.test(item.url)) {
      item.url = proxyBase() ? viaProxy(item.url) : item.url.replace(/^http:/i, 'https:')
    }
    if (JUNK_GROUP.test(item.group)) return false
    if (JUNK_CHANNEL.test(item.name)) return false
    return true
  }

  /** 把各直播源的频道按「分组 + 频道名」合并，同名的多条线路并到一个频道里 */
  function groupChannels(entries) {
    var order = []
    var groups = {}
    entries.forEach(function (item) {
      var g = groups[item.group]
      if (!g) {
        g = groups[item.group] = { name: item.group, channels: [], index: {} }
        order.push(item.group)
      }
      var key = item.name.toLowerCase()
      var ch = g.index[key]
      if (!ch) {
        ch = g.index[key] = { name: item.name, group: item.group, urls: [] }
        g.channels.push(ch)
      }
      var dup = ch.urls.some(function (u) {
        return u.url === item.url
      })
      if (!dup) ch.urls.push({ url: item.url, source: item.source })
    })
    return order.map(function (name) {
      return { name: name, channels: groups[name].channels }
    })
  }

  /**
   * 配置里的直播源。
   *
   * 一条都没配时退回内置的公开源：网页版没有桌面端的「配置里必须有 lives」
   * 这一层，先用着能看的，省得用户为了一个页签去改订阅。
   */
  var DEFAULT_LIVES = [{ name: '内置公开直播源（IPv4 · txt）', url: 'https://live.zbds.top/tv/iptv4.txt' }]

  function liveSources(sources) {
    var out = []
    ;(sources || []).forEach(function (s) {
      ;(s && Array.isArray(s.lives) ? s.lives : []).forEach(function (l) {
        if (l && l.url) out.push({ name: l.name || '直播源', url: l.url })
      })
    })
    return out.length ? out : DEFAULT_LIVES.slice()
  }

  function load(force) {
    if (!force && cache && Date.now() - cache.at < CACHE_MS) return Promise.resolve(cache.value)
    return window.api.sources.list().then(function (sources) {
      var list = liveSources(sources)
      return Promise.all(
        list.map(function (src) {
          return fetchText(src.url).then(
            function (text) {
              return {
                name: src.name,
                entries: parseAny(text)
                  .filter(usable)
                  .map(function (e) {
                    e.source = src.name
                    return e
                  })
              }
            },
            function (err) {
              return { name: src.name, entries: [], error: (err && err.message) || '拉取失败' }
            }
          )
        })
      ).then(function (results) {
        var entries = []
        var stat = results.map(function (r) {
          entries = entries.concat(r.entries)
          return { name: r.name, count: r.entries.length, error: r.error }
        })
        var groups = groupChannels(entries)
        var value = {
          at: Date.now(),
          sources: stat,
          groups: groups,
          total: groups.reduce(function (n, g) {
            return n + g.channels.length
          }, 0)
        }
        cache = { at: Date.now(), value: value }
        return value
      })
    })
  }

  /**
   * 线路体检。
   *
   * 只把「真的能取到播放列表」的线路标成 ok；取不到的标成失败，页面就会把
   * 整条线路都是失败的频道藏起来。浏览器里没有 CORS 的 m3u8 本来也放不了，
   * 所以失败判定和能不能播是一致的。
   */
  var healthCache = {}
  var HEALTH_TTL = 600000

  function probeOne(url) {
    var hit = healthCache[url]
    if (hit && Date.now() - hit.at < HEALTH_TTL) return Promise.resolve(hit.value)
    var started = Date.now()
    var ctrl = new AbortController()
    var timer = setTimeout(function () {
      ctrl.abort()
    }, 8000)
    return fetch(url, { signal: ctrl.signal, cache: 'no-store', credentials: 'omit' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status)
        return res.text().then(function (text) {
          if (!/#EXTM3U|#EXTINF|\.ts|\.m4s|<html/i.test(text)) throw new Error('不是播放列表')
          return { ok: true, ms: Date.now() - started }
        })
      })
      .catch(function (err) {
        return {
          ok: false,
          ms: Date.now() - started,
          error: err && err.name === 'AbortError' ? '超时' : (err && err.message) || '取不到'
        }
      })
      .finally(function () {
        clearTimeout(timer)
      })
      .then(function (value) {
        healthCache[url] = { at: Date.now(), value: value }
        return value
      })
  }

  /** 并发 6 个地探，别把手机网络一次打满 */
  function health(urls) {
    var list = Array.isArray(urls) ? urls.filter(function (u) {
      return typeof u === 'string' && /^https?:\/\//i.test(u)
    }) : []
    var out = {}
    var i = 0
    function worker() {
      if (i >= list.length) return Promise.resolve()
      var url = list[i++]
      return probeOne(url).then(function (v) {
        out[url] = v
        return worker()
      })
    }
    return Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]).then(function () {
      return out
    })
  }

  function install() {
    var api = window.api
    if (!api || !api.live) return false
    if (api.live.__patched) return true
    api.live.load = load
    api.live.health = health
    // 页面「体检线路 / 点频道挑线路」走的是 probe（不是 health）：之前没补，落回主程序的空实现，
    // 结果每条线路都探不到、点频道还提示「都没拉起来」
    api.live.probe = function (urls, options) {
      if (options && options.force && Array.isArray(urls)) {
        urls.forEach(function (u) {
          delete healthCache[u]
        })
      }
      return health(urls)
    }
    api.live.clearHealth = function () {
      healthCache = {}
      return Promise.resolve()
    }
    api.live.__patched = true
    return true
  }

  var tries = 0
  ;(function wait() {
    var api = window.api
    // 主程序装好 api 之后才能换方法；最多等 10 秒
    if (api && api.live) {
      install()
      return
    }
    if (++tries < 100) setTimeout(wait, 100)
  })()
})()
