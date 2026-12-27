/*
 * 分类浏览：调整子分类标签的排列。
 *
 * 「伦理片」在各站点的分类表里都排在很前面，一做归并就跟到了「全部」右边第一个。
 * 这里把它固定挪到第 6 个位置（0 起算 index 5），跟其它类型拉开。
 * 固定落位而不是「往后挑 N 位」，重复执行也不会越挑越后。
 */
(function () {
  var TARGET = { 伦理片: 5 }

  function reorder(buckets) {
    if (!Array.isArray(buckets)) return buckets
    buckets.forEach(function (bucket) {
      var subs = bucket && bucket.subs
      if (!Array.isArray(subs)) return
      Object.keys(TARGET).forEach(function (name) {
        var at = -1
        for (var i = 0; i < subs.length; i++) {
          if (subs[i] && subs[i].name === name) {
            at = i
            break
          }
        }
        var to = Math.min(TARGET[name], subs.length - 1)
        if (at < 0 || at === to) return
        var moved = subs.splice(at, 1)[0]
        subs.splice(to, 0, moved)
      })
    })
    return buckets
  }

  var tries = 0
  ;(function wait() {
    var api = window.api
    // 等分类补丁把 list 换成真实现之后再包一层
    if (api && api.category && api.category.__patched) {
      var origin = api.category.list
      api.category.list = function () {
        return Promise.resolve(origin.apply(api.category, arguments)).then(reorder)
      }
      return
    }
    if (++tries < 100) setTimeout(wait, 100)
  })()
})()
