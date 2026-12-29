/*
 * 隐藏导航里的「电视直播」入口（当前线上打包产物还没有该项的开关）。
 * 只把导航按钮藏掉，不影响其它 tab，也不拦截直接访问 #/live。
 */
(function () {
  var style = document.createElement('style')
  style.id = 'tvb-hide-live-tab'
  style.textContent =
    '.sidebar-nav a.nav-item[href="#/live"],' +
    '.sidebar-nav a.nav-item[title="电视直播"]{display:none!important}'
  document.head.appendChild(style)
})()
