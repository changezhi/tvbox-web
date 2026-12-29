import React from 'react'
import ReactDOM from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App'
import { installWebApi } from './api/webApi'
import { installAddressCleanup } from './utils/urlInput'
import { guardLatestRequests, installConfirmDialog, installStorageGuard } from './utils/hardening'
import './styles/tokens.css'
import './styles/global.css'
import './styles/mobile.css'
import './styles/source-list.css'

/**
 * 网页版的入口。
 *
 * 与桌面端唯一的差别是这一行：先把 `window.api` 装上（桌面端由 preload 的
 * contextBridge 提供）。之后渲染层的代码和桌面端完全一致。
 * 路由仍然用 HashRouter —— GitHub Pages 没有服务端改写，hash 路由才不会 404。
 *
 * 站点不内置任何影视源：首次打开影视源列表为空，只有自己导入订阅后才有内容。
 */
installWebApi()
installAddressCleanup()

// 手机浏览器相关的兜底都在 utils/hardening：
// 删除确认改成页面内弹层（不再靠原生 confirm 或连点两次）、
// localStorage 写失败不再静默、首页切换显示源的请求竞态只认最后一次。
installStorageGuard()
guardLatestRequests()
installConfirmDialog()

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </React.StrictMode>
)
