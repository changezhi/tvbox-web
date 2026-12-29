/* GitHub Pages 偶发 503：样式表 / 入口脚本加载失败时自动重试，最多 2 次 */
;(function () {
  var MAX_RETRY = 2
  var counts = new WeakMap()
  document.addEventListener(
    'error',
    function (event) {
      var el = event.target
      if (!el || !el.tagName) return
      var tag = el.tagName
      if (tag !== 'LINK' && tag !== 'SCRIPT') return
      if (tag === 'LINK' && el.rel !== 'stylesheet') return
      var url = tag === 'LINK' ? el.href : el.src
      if (!url || url.indexOf('http') !== 0) return
      var count = counts.get(el) || 0
      if (count >= MAX_RETRY) return
      counts.set(el, count + 1)
      var next =
        url.replace(/([?&])retry=\d+/, '$1').replace(/[?&]$/, '') +
        (url.indexOf('?') >= 0 ? '&' : '?') +
        'retry=' +
        Date.now()
      setTimeout(function () {
        var clone = document.createElement(tag)
        if (tag === 'LINK') {
          clone.rel = 'stylesheet'
          clone.href = next
        } else {
          if (el.type) clone.type = el.type
          if (el.noModule) clone.noModule = true
          clone.src = next
        }
        if (el.crossOrigin) clone.crossOrigin = el.crossOrigin
        counts.set(clone, count + 1)
        if (el.parentNode) el.parentNode.insertBefore(clone, el.nextSibling)
        else (document.head || document.documentElement).appendChild(clone)
      }, 400)
    },
    true
  )
})()
