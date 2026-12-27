/*
 * 分类浏览：进页面默认显示「第一个大类 · 全部」。
 *
 * 打包产物里的分类页没有默认选中（它等你点一张大类卡片），而且点卡片默认落到
 * 该大类的第一个子分类。这里等分类卡片出现后替用户点第一张，再点一下
 * 子分类栏最左边的「全部」，落到「全部类型」。窗口里已经有选中的分类时不动，
 * 免得覆盖用户自己的选择。
 */
(function () {
  var autoPicked = false
  var scheduled = 0

  function onCategoryPage() {
    return /^#\/search/.test(location.hash || '')
  }

  function clickAllChip() {
    var chip = document.querySelector('.sub-bar .chip')
    if (!chip) return false
    if (!chip.classList.contains('active')) chip.click()
    return true
  }

  function autoPickAll() {
    if (autoPicked || !onCategoryPage()) return
    var cards = document.querySelectorAll('.cat-card')
    if (!cards.length) return
    if (document.querySelector('.cat-card.active')) {
      autoPicked = true
      return
    }
    autoPicked = true
    cards[0].click()
    // 子分类栏是点完卡片才渲染的，等它出来再点「全部」
    var left = 60
    ;(function waitAll() {
      if (clickAllChip() || --left <= 0) return
      setTimeout(waitAll, 100)
    })()
  }

  function scheduleAuto() {
    if (autoPicked || scheduled) return
    scheduled = setTimeout(function () {
      scheduled = 0
      autoPickAll()
    }, 120)
  }

  window.addEventListener('hashchange', function () {
    if (!onCategoryPage()) autoPicked = false
    scheduleAuto()
  })
  new MutationObserver(scheduleAuto).observe(document.documentElement, {
    childList: true,
    subtree: true
  })
  scheduleAuto()
})()
