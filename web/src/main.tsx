import React from 'react'
import ReactDOM from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App'
import { ensureFirstRun, installWebApi } from './api/webApi'
import './styles/tokens.css'
import './styles/global.css'
import './styles/mobile.css'

/**
 * 网页版的入口。
 *
 * 与桌面端唯一的差别是这两行：先把 `window.api` 装上（桌面端由 preload 的
 * contextBridge 提供），再补一次首启内置订阅。之后渲染层的代码和桌面端完全一致。
 * 路由仍然用 HashRouter —— GitHub Pages 没有服务端改写，hash 路由才不会 404。
 */
installWebApi()
ensureFirstRun()

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </React.StrictMode>
)
