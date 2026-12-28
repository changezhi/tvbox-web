/*
 * 分类浏览：进页面默认选中第一个大类的第一个子分类。
 *
 * 打包产物里分类页没有默认选中（它等用户点一张大类卡片）。这里等大类卡片
 * 出现后替用户点第一张；原生点卡片会落到该大类的第一个子分类（如动作片），
 * 只查单个子分类、请求少、出片快。
 *
 * 不再额外点子分类栏最左边的「全部」：全部要并发该大类下所有子分类和站点，
 * 首屏转圈太久。想看全部由用户自己手动点。窗口里已经有选中的分类时不动，
 * 免得覆盖用户自己的选择。
 */
(function () {
  var autoPicked = false
  var scheduled = 0

  function onCategoryPage() {
    return /^#\/search/.test(location.hash || '')
  }

  function autoPickFirst() {
    if (autoPicked || !onCategoryPage()) return
    var cards = document.querySelectorAll('.cat-card')
    if (!cards.length) return
    if (document.querySelector('.cat-card.active')) {
      autoPicked = true
      return
    }
    autoPicked = true
    cards[0].click()
  }

  function scheduleAuto() {
    if (autoPicked || scheduled) return
    scheduled = setTimeout(function () {
      scheduled = 0
      autoPickFirst()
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
