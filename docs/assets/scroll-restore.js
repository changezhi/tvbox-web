/*
 * 滚动位置恢复补丁（网页版运行时注入）：
 * 单页应用点进详情/播放页再返回时，按路由还原列表页（首页 / 分类浏览 / 搜索 / 收藏）
 * 之前的滚动位置。位置只存在内存里，刷新页面后回到顶部。
 */
(function () {
  var saved = {}

  function currentKey() {
    var h = location.hash.replace(/^#/, '')
    return h || '/'
  }

  function content() {
    return document.querySelector('.app-content')
  }

  function save() {
    var el = content()
    if (el) saved[currentKey()] = el.scrollTop
  }

  function restore() {
    var el = content()
    if (!el) return
    var y = saved[currentKey()]
    if (y == null) {
      el.scrollTop = 0
      return
    }
    var apply = function () {
      el.scrollTop = Math.min(y, el.scrollHeight)
    }
    requestAnimationFrame(apply)
    setTimeout(apply, 150)
  }

  function bind() {
    var el = content()
    if (!el) return
    el.addEventListener('scroll', save, { passive: true })
    window.addEventListener('hashchange', function () {
      save()
      restore()
    })
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind)
  } else {
    bind()
  }
})()
