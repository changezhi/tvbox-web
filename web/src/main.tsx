import React from 'react'
import ReactDOM from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App'
import { installWebApi } from './api/webApi'
import { installAddressCleanup } from './utils/urlInput'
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
/**
 * 手机浏览器（VIA、微信内置等）经常直接把原生 confirm 屏蔽掉，返回值永远是 false，
 * 于是设置页「删除」点了像没反应。这里接管 window.confirm：
 * 第一次拦住并提示「再点一次」，4 秒内对同一条提示再点一次就放行。
 */
function installConfirmShim(): void {
  const pending = new Map<string, number>()
  let tip: HTMLDivElement | null = null
  let tipTimer = 0

  const showTip = (text: string): void => {
    if (!tip) {
      tip = document.createElement('div')
      tip.className = 'tw-confirm-tip'
      document.body.appendChild(tip)
    }
    tip.textContent = text
    tip.classList.add('is-show')
    window.clearTimeout(tipTimer)
    tipTimer = window.setTimeout(() => {
      tip?.classList.remove('is-show')
    }, 3200)
  }

  const shimmed = (message?: string): boolean => {
    const key = String(message ?? '')
    const now = Date.now()
    const at = pending.get(key)
    if (at !== undefined && now - at < 4000) {
      pending.delete(key)
      return true
    }
    for (const [k, t] of pending) if (now - t >= 4000) pending.delete(k)
    pending.set(key, now)
    showTip('再点一次「删除」即可确认')
    return false
  }

  // 直接给 window.confirm 赋值在很多内核上不生效（原生方法挂在原型上），必须自己 define
  try {
    Object.defineProperty(window, 'confirm', {
      value: shimmed,
      configurable: true,
      writable: true
    })
  } catch {
    /* 实在改不了就算了，页面还有别的删除入口 */
  }
}

installWebApi()
installAddressCleanup()
installConfirmShim()

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </React.StrictMode>
)
