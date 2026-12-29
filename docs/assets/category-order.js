/*
 * 分类浏览：调整子分类标签的排列。
 *
 * 用户在「电影」里要求：把「伦理片 / 理论片」挪到「战争片」后面紧挨着。
 * （站点分类里两个名字都可能出现，有人也会打成「理伦片」，一并处理。）
 * 做法：先把它们从原位置摘掉，再插到「战争片」后面；重复执行结果不变。
 */
(function () {
  var BUCKET = '电影'
  var AFTER = '战争片'
  var MOVES = ['伦理片', '理论片', '理伦片']

  function reorderMovie(subs) {
    var moved = []
    for (var i = subs.length - 1; i >= 0; i--) {
      var name = subs[i] && subs[i].name
      if (MOVES.indexOf(name) >= 0) moved.push(subs.splice(i, 1)[0])
    }
    if (!moved.length) return subs
    moved.sort(function (a, b) {
      return MOVES.indexOf(a.name) - MOVES.indexOf(b.name)
    })
    var at = -1
    for (var j = 0; j < subs.length; j++) {
      if (subs[j] && subs[j].name === AFTER) {
        at = j
        break
      }
    }
    var to = at >= 0 ? at + 1 : subs.length
    for (var k = 0; k < moved.length; k++) subs.splice(to + k, 0, moved[k])
    return subs
  }

  function reorder(buckets) {
    if (!Array.isArray(buckets)) return buckets
    buckets.forEach(function (bucket) {
      if (!bucket || bucket.name !== BUCKET) return
      if (Array.isArray(bucket.subs)) reorderMovie(bucket.subs)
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
