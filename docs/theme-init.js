/* 首屏渲染前先按已保存的设置定主题，避免深色模式闪白（独立文件，生产环境 CSP 无需放开内联脚本） */
;(function () {
  try {
    var s = JSON.parse(localStorage.getItem('tvboxweb.settings') || '{}')
    var mode = s.theme || 'system'
    var dark =
      mode === 'dark' ||
      (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  } catch (e) {
    document.documentElement.dataset.theme = 'light'
  }
})()
