/*
 * 分类浏览补丁
 *
 * 为什么单独一个文件：已发布的打包产物（index-*.js）里 category.list / category.browse
 * 还是「首版暂未开放」的占位，而后端 /api/class/tree 与 /api/list 早就通了。
 * 这里在页面加载后把这两个方法换掉，装上真正的分类浏览，不用重新打包整站。
 *
 * 依赖：window.api（主程序 installWebApi 装上）已经就绪。
 */
(function () {
  var ENGINE_FALLBACK = 'https://tvbox-engine.netlify.app'
  var ALIAS = {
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
  var ORDER = ['电影', '电视剧', '综艺', '动漫']

  function engineUrl() {
    try {
      var q = new URLSearchParams(location.search).get('engine')
      if (q) {
        localStorage.setItem('tvboxweb.engine', q)
        return q.replace(/\/+$/, '')
      }
    } catch (e) {}
    return (localStorage.getItem('tvboxweb.engine') || ENGINE_FALLBACK).replace(/\/+$/, '')
  }

  function post(path, body) {
    var ctrl = new AbortController()
    var timer = setTimeout(function () {
      ctrl.abort()
    }, 60000)
    return fetch(engineUrl() + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal
    })
      .then(function (res) {
        return res.text().then(function (text) {
          var data
          try {
            data = JSON.parse(text)
          } catch (e) {
            throw new Error('后端返回了非 JSON 内容（HTTP ' + res.status + '）')
          }
          if (data && data.ok === false && data.error) throw new Error(data.error)
          return data
        })
      })
      .catch(function (err) {
        if (err && err.name === 'AbortError') throw new Error('后端请求超时')
        throw err
      })
      .finally(function () {
        clearTimeout(timer)
      })
  }

  /** 子分类名 → 大类 */
  function bucketOf(name) {
    // 解说 / 预告是二创短片，不放进目录
    if (/解说|预告/.test(name)) return null
    // 「喜剧片」「剧情片」里也有「剧」字，所以必须先判电影再判剧
    if (/动漫|动画|番剧|漫剧/.test(name)) return '动漫'
    if (/综艺/.test(name)) return '综艺'
    if (/电影|片/.test(name)) return '电影'
    if (/剧/.test(name)) return '电视剧'
    return null
  }

  function cmsSites() {
    return window.api.sites.list().then(function (list) {
      return (list || []).filter(function (s) {
        return s && s.enabled && !s.unsupported && s.api && (s.type === 3 || s.type === 4)
      })
    })
  }

  function classTree(site) {
    return post('/api/class/tree', { site: site, ctx: { timeout: 20000 } }).then(function (data) {
      return (data && Array.isArray(data.list) ? data.list : [])
        .map(function (c) {
          return {
            id: String(c.id == null ? '' : c.id),
            name: String(c.name == null ? '' : c.name).trim(),
            pid: String(c.pid == null ? '0' : c.pid)
          }
        })
        .filter(function (c) {
          return c.id && c.name
        })
    })
  }

  function buildBuckets(trees) {
    var acc = {}
    trees.forEach(function (entry) {
      var site = entry.site
      var classes = entry.classes
      if (!classes.length) return
      var parents = {}
      classes.forEach(function (c) {
        if (c.pid && c.pid !== '0') parents[c.pid] = 1
      })
      var hasChild = classes.some(function (c) {
        return parents[c.id]
      })
      // 有层级就只取叶子：父分类很多站点查不到数据
      var leaves = hasChild
        ? classes.filter(function (c) {
            return !parents[c.id]
          })
        : classes
      leaves.forEach(function (leaf) {
        var bucket = bucketOf(leaf.name)
        if (!bucket) return
        var sub = ALIAS[leaf.name] || leaf.name
        var subs = (acc[bucket] = acc[bucket] || {})
        var bySite = (subs[sub] = subs[sub] || {})
        var item = bySite[site.key]
        if (!item) bySite[site.key] = { siteName: site.name, ids: [leaf.id] }
        else if (item.ids.indexOf(leaf.id) < 0) item.ids.push(leaf.id)
      })
    })

    var out = []
    ORDER.forEach(function (bucket) {
      var subs = acc[bucket]
      if (!subs) return
      var names = Object.keys(subs)
      if (!names.length) return
      out.push({
        name: bucket,
        subs: names.map(function (name) {
          var bySite = subs[name]
          return {
            name: name,
            sites: Object.keys(bySite).map(function (key) {
              return { siteKey: key, siteName: bySite[key].siteName, typeIds: bySite[key].ids }
            })
          }
        })
      })
    })
    return out
  }

  var cache = null

  function ensureCategories(force) {
    if (!force && cache && Date.now() - cache.at < 600000) return Promise.resolve(cache.buckets)
    return cmsSites().then(function (sites) {
      var picked = sites.slice(0, 12)
      return Promise.all(
        picked.map(function (site) {
          return classTree(site).then(
            function (classes) {
              return { site: site, classes: classes }
            },
            function () {
              // 单个站点读不出分类不影响整体目录
              return { site: site, classes: [] }
            }
          )
        })
      ).then(function (trees) {
        var buckets = buildBuckets(trees)
        cache = { at: Date.now(), buckets: buckets }
        return buckets
      })
    })
  }

  /** 一个站点在某几个分类 id 上的一页（多个 id 时合并去重） */
  function browseOne(site, typeIds, page) {
    var ids = typeIds && typeIds.length ? typeIds : ['']
    var out = []
    var seen = {}
    return ids.reduce(function (chain, id) {
      return chain.then(function () {
        return post('/api/list', {
          site: site,
          typeId: id || undefined,
          page: page,
          limit: 30,
          ctx: { timeout: 20000 }
        }).then(function (data) {
          var list = data && Array.isArray(data.list) ? data.list : []
          list.forEach(function (v) {
            var key = String(v.vod_id)
            if (seen[key]) return
            seen[key] = 1
            out.push(Object.assign({}, v, { siteKey: site.key, siteName: site.name }))
          })
        })
      })
    }, Promise.resolve()).then(function () {
      return out
    })
  }

  function install() {
    var api = window.api
    if (!api || !api.category) return false
    if (api.category.__patched) return true

    api.category.list = function () {
      return ensureCategories(true).then(function (buckets) {
        if (!buckets.length) {
          throw new Error('没有读到分类目录：请先在「影视源」页启用几个苹果CMS站点并测试通过')
        }
        return buckets
      })
    }

    api.category.browse = function (bucket, sub, page) {
      sub = sub || ''
      page = page || 1
      return ensureCategories(false)
        .then(function (buckets) {
          var target = buckets.filter(function (b) {
            return b.name === bucket
          })[0]
          if (!target) throw new Error('没有读到「' + bucket + '」这个分类，先到「影视源」页测一下站点')
          var picked = sub
            ? target.subs.filter(function (s) {
                return s.name === sub
              })
            : target.subs
          if (!picked.length) throw new Error('「' + bucket + '」下没有「' + sub + '」这个子分类')

          // 「全部」= 该大类下每个子分类都查一遍；子分类多时只取前 8 个，避免一次发太多请求
          var grouped = {}
          picked.slice(0, 8).forEach(function (s) {
            s.sites.forEach(function (cs) {
              var g = grouped[cs.siteKey]
              if (!g) grouped[cs.siteKey] = { siteName: cs.siteName, ids: cs.typeIds.slice() }
              else
                cs.typeIds.forEach(function (id) {
                  if (g.ids.indexOf(id) < 0) g.ids.push(id)
                })
            })
          })

          return window.api.sites.list().then(function (all) {
            var byKey = {}
            ;(all || []).forEach(function (s) {
              byKey[s.key] = s
            })
            return Promise.all(
              Object.keys(grouped).map(function (siteKey) {
                var g = grouped[siteKey]
                var started = Date.now()
                var site = byKey[siteKey]
                if (!site) {
                  return {
                    siteKey: siteKey,
                    siteName: g.siteName,
                    ok: false,
                    ms: 0,
                    message: '站点不存在或已被禁用',
                    list: []
                  }
                }
                return browseOne(site, g.ids, page).then(
                  function (list) {
                    return {
                      siteKey: siteKey,
                      siteName: g.siteName,
                      ok: true,
                      ms: Date.now() - started,
                      message: list.length ? '找到 ' + list.length + ' 条' : '这一页没有数据',
                      list: list
                    }
                  },
                  function (err) {
                    return {
                      siteKey: siteKey,
                      siteName: g.siteName,
                      ok: false,
                      ms: Date.now() - started,
                      message: (err && err.message) || '抓取失败',
                      list: []
                    }
                  }
                )
              })
            )
          })
        })
        .then(function (results) {
          results.sort(function (a, b) {
            return Number(b.ok) - Number(a.ok) || a.ms - b.ms
          })
          var total = results.reduce(function (n, r) {
            return n + r.list.length
          }, 0)
          // 后端不返回总页数，用「这一页还有没有内容」判断后面还有没有
          return {
            page: page,
            pageCount: total ? page + 5 : page,
            bucket: bucket,
            sub: sub,
            results: results
          }
        })
    }

    api.category.__patched = true
    return true
  }

  var tries = 0
  ;(function wait() {
    var api = window.api
    // 主程序装好 api 之后才能换方法；最多等 10 秒
    if (api && api.category) {
      install()
      return
    }
    if (++tries < 100) setTimeout(wait, 100)
  })()
})()
