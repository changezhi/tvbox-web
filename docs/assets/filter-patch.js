/*
 * 分类浏览补丁：类型关键词文本框 + 年份筛选。
 *
 * 为什么单独一个文件：当前线上打包产物里还没有这两个筛选项，而 vm 环境没有
 * git 凭据、1.1MB 的 bundle 也没法经 GitHub 连接器逐文件上传，所以先按既有
 * 补丁模式把筛选逻辑挂到运行时；等下次在有凭据的机器上重新构建 bundle 后，
 * 本文件连同 index.html 里的 script 引用一起摘掉。
 *
 * 实现口径（和源码版 Search.tsx 保持一致）：
 *  - 类型：匹配影片 type_name（子分类名），归一化后做包含匹配；
 *  - 年份：从 vod_year 取四位年份，下拉选项只列当前已加载结果里出现过的年份；
 *  - 只在已加载出来的结果里过滤，未加载到的类型/年份不在选项中。
 * 数据从 React fiber 的 props.vod 里读（卡片 DOM 本身不渲染年份/类型），
 * 再用归一化片名和 .vod-card-title 文本对上。
 */
(function () {
  var genre = ''
  var year = ''
  var bar = null
  var inputEl = null
  var selectEl = null
  var lastKey = ''
  var timer = 0

  function onSearchPage() {
    return /^#\/search/.test(location.hash || '')
  }

  function norm(s) {
    return (s || '')
      .toLowerCase()
      .replace(/[\s·・:：;；\-—_~～.,，。!！?？'"“”‘’`^&*+=<>《》()（）[\]【】{}｛｝/\\|@#$%]/g, '')
  }

  function fourYear(s) {
    var m = /\d{4}/.exec(s || '')
    return m ? m[0] : ''
  }

  function collectMap() {
    var root = document.querySelector('#root')
    var map = new Map()
    if (!root) return map
    var key = Object.keys(root).find(function (k) {
      return k.indexOf('__reactContainer') === 0
    })
    if (!key) return map
    var stack = [root[key]]
    var visited = 0
    while (stack.length && visited < 30000) {
      var f = stack.pop()
      if (!f) continue
      visited++
      var vod = f.memoizedProps && f.memoizedProps.vod
      if (vod && vod.vod_name) {
        var k = norm(vod.vod_name)
        if (!map.has(k)) map.set(k, { year: fourYear(vod.vod_year), type: vod.type_name || '' })
      }
      if (f.child) stack.push(f.child)
      if (f.sibling) stack.push(f.sibling)
    }
    return map
  }

  function injectStyle() {
    if (document.getElementById('tvb-filter-style')) return
    var style = document.createElement('style')
    style.id = 'tvb-filter-style'
    style.textContent =
      '.tvb-filters{margin-bottom:14px;gap:8px;flex-wrap:wrap}' +
      '.tvb-year{flex:0 0 auto;width:auto;min-width:96px}'
    document.head.appendChild(style)
  }

  function ensureBar() {
    if (bar) return
    injectStyle()
    bar = document.createElement('div')
    bar.className = 'hstack tvb-filters'

    inputEl = document.createElement('input')
    inputEl.className = 'input grow'
    inputEl.placeholder = '类型，如：动作、喜剧、爱情'
    inputEl.addEventListener('input', function () {
      genre = inputEl.value
      apply()
    })

    selectEl = document.createElement('select')
    selectEl.className = 'input tvb-year'
    selectEl.addEventListener('change', function () {
      year = selectEl.value
      apply()
    })

    bar.appendChild(inputEl)
    bar.appendChild(selectEl)
  }

  function placeBar() {
    if (!bar) return
    var anchor =
      document.querySelector('.sub-bar') ||
      document.querySelector('.poster-grid') ||
      document.querySelector('.page')
    if (anchor && anchor.parentNode && bar.parentNode !== anchor.parentNode) {
      anchor.parentNode.insertBefore(bar, anchor)
    }
  }

  function syncYearOptions(years) {
    var current = selectEl.value
    selectEl.innerHTML = '<option value="">全部年份</option>'
    years.forEach(function (y) {
      var opt = document.createElement('option')
      opt.value = y
      opt.textContent = y
      selectEl.appendChild(opt)
    })
    selectEl.value = years.indexOf(current) >= 0 ? current : ''
    year = selectEl.value
  }

  function resetFilters() {
    genre = ''
    year = ''
    if (inputEl) inputEl.value = ''
    if (selectEl) selectEl.value = ''
  }

  function apply() {
    if (!onSearchPage()) {
      if (bar) bar.style.display = 'none'
      return
    }
    ensureBar()
    bar.style.display = ''
    placeBar()

    var map = collectMap()
    var years = Array.from(
      new Set(
        Array.from(map.values())
          .map(function (v) { return v.year })
          .filter(Boolean)
      )
    ).sort(function (a, b) { return b.localeCompare(a) })
    syncYearOptions(years)

    var kw = norm(genre)
    var cards = document.querySelectorAll('.poster-grid .vod-card')
    cards.forEach(function (c) {
      var t = c.querySelector('.vod-card-title')
      var v = map.get(norm(t && t.textContent))
      var show = true
      if (v) {
        if (kw && !norm(v.type).includes(kw)) show = false
        if (show && year && v.year !== year) show = false
      }
      c.style.display = show ? '' : 'none'
    })
  }

  function schedule() {
    clearTimeout(timer)
    timer = setTimeout(function () {
      var activeCat = document.querySelector('.cat-card.active')
      var bucket = activeCat ? activeCat.textContent.trim() : ''
      var activeSub = document.querySelector('.sub-bar .chip.active')
      var sub = activeSub ? activeSub.textContent.trim() : ''
      var key = bucket + '::' + sub
      if (key !== lastKey) {
        lastKey = key
        resetFilters()
      }
      apply()
    }, 150)
  }

  window.addEventListener('hashchange', function () {
    if (!onSearchPage()) lastKey = ''
    schedule()
  })
  new MutationObserver(schedule).observe(document.documentElement, {
    childList: true,
    subtree: true
  })
  schedule()
})()
