/*
 * 分类浏览：隐藏卡片小字与子分类计数。
 *
 * 线上打包产物里这两块还在渲染，vm 环境没有 git 凭据、整包无法重打包上传，
 * 所以按既有补丁模式注入一段 CSS 把它们隐藏；下次在有凭据的机器上重新构建
 * bundle 后，本文件连同 index.html 里的 script 引用一起摘掉。
 *
 * 只藏两处：
 *  - 大类卡片下方的「N 个源 · N 个子分类」(.cat-meta)；
 *  - 子分类标签后面的数字 (.sub-bar 里的 .chip-count)。
 * 站点筛选 chips 的计数不在范围内，不动。
 */
(function () {
  var style = document.createElement('style')
  style.id = 'tvb-category-meta-hide'
  style.textContent =
    '.cat-meta{display:none!important}' +
    '.sub-bar .chip-count{display:none!important}'
  document.head.appendChild(style)
})()
