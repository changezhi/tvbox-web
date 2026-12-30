import { Component, lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import { NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { Sidebar } from '@/components/Sidebar'
import { TopBar } from '@/components/TopBar'
import { Toasts } from '@/components/Toasts'
import { Icon } from '@/components/icons'
import { useApp } from '@/store/useApp'
import '@/styles/pages.css'

// 路由全部按需加载：打开首页时不再把播放器（artplayer / hls.js）、直播、设置一起下载
const Home = lazy(() => import('@/pages/Home').then((m) => ({ default: m.Home })))
const Search = lazy(() => import('@/pages/Search').then((m) => ({ default: m.Search })))
const Detail = lazy(() => import('@/pages/Detail').then((m) => ({ default: m.Detail })))
const Player = lazy(() => import('@/pages/Player').then((m) => ({ default: m.Player })))
const Live = lazy(() => import('@/pages/Live').then((m) => ({ default: m.Live })))
const Library = lazy(() => import('@/pages/Library').then((m) => ({ default: m.Library })))
const Sites = lazy(() => import('@/pages/Sites').then((m) => ({ default: m.Sites })))
const Settings = lazy(() => import('@/pages/Settings').then((m) => ({ default: m.Settings })))

export default function App(): JSX.Element {
  const ready = useApp((s) => s.ready)
  const init = useApp((s) => s.init)
  const sources = useApp((s) => s.sources)

  useEffect(() => {
    void init()
  }, [init])

  if (!ready) {
    return (
      <div className="boot">
        <div className="boot-logo">T</div>
        <div className="boot-text">正在加载本地配置…</div>
      </div>
    )
  }

  return <AppShell noSources={sources.length === 0} />
}

function AppShell({ noSources }: { noSources: boolean }): JSX.Element {
  const contentRef = useRef<HTMLElement>(null)
  useScrollRestore(contentRef)

  return (
    <div className="app-shell">
      <Sidebar />
      <div className="app-main">
        <TopBar />
        <main className="app-content" ref={contentRef}>
          <RouteErrorBoundary>
            <Suspense
              fallback={
                <div className="page">
                  <div className="text-3 fs-13 hstack" style={{ gap: 8 }}>
                    <span className="spin" />
                    正在加载…
                  </div>
                </div>
              }
            >
              <Routes>
                <Route path="/" element={noSources ? <FirstRun /> : <Home />} />
                <Route path="/search" element={<Search />} />
                <Route path="/detail/:siteKey/:vodId" element={<Detail />} />
                <Route path="/play/:siteKey/:vodId/:lineIndex/:epIndex" element={<Player />} />
                <Route path="/live" element={<Live />} />
                <Route path="/library" element={<Library />} />
                <Route path="/sites" element={<Sites />} />
                <Route path="/settings" element={<Settings />} />
                <Route path="*" element={noSources ? <FirstRun /> : <Home />} />
              </Routes>
            </Suspense>
          </RouteErrorBoundary>
        </main>
      </div>
      <Toasts />
    </div>
  )
}

/** 懒加载分块失败的特征：发版后旧 chunk 文件名变了，或者网络断了 */
function isChunkLoadError(error: Error): boolean {
  const text = `${error?.name ?? ''} ${error?.message ?? ''}`
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk|Failed to fetch/i.test(
    text
  )
}

const CHUNK_RELOAD_KEY = 'tvboxweb.chunk-reload-at'

/** 路由级错误边界：分块加载失败时自动刷新一次，其它渲染错误给出手动刷新入口 */
class RouteErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  componentDidCatch(error: Error, _info: ErrorInfo): void {
    if (!isChunkLoadError(error)) return
    try {
      const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) ?? 0)
      // 30 秒内只自动刷新一次，避免新版本真的坏了时陷入刷新循环
      if (Date.now() - last > 30_000) {
        sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()))
        location.reload()
      }
    } catch {
      /* 隐私模式写不了 sessionStorage，退回手动刷新 */
    }
  }

  render(): ReactNode {
    const error = this.state.error
    if (!error) return this.props.children
    const chunkFailed = isChunkLoadError(error)
    return (
      <div className="page">
        <div className="banner banner-danger">
          {chunkFailed
            ? '页面资源加载失败，可能站点刚刚发布新版本，请刷新页面重试。'
            : `页面出错了：${error.message || '未知错误'}`}
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            try {
              sessionStorage.removeItem(CHUNK_RELOAD_KEY)
            } catch {
              /* ignore */
            }
            location.reload()
          }}
        >
          刷新页面
        </button>
      </div>
    )
  }
}

/**
 * 滚动位置恢复：单页应用点进详情/播放页再返回时，按路由还原列表页（首页 /
 * 分类浏览 / 搜索 / 收藏）之前的滚动位置。位置只存在内存里，刷新页面后回到顶部。
 */
function useScrollRestore(ref: React.RefObject<HTMLElement | null>): void {
  const location = useLocation()
  const key = `${location.pathname}${location.search}`
  const positions = useRef(new Map<string, number>())
  const activeKey = useRef(key)
  /** 正在还原位置时，页面自己滚出来的事件不算「用户的位置」 */
  const restoring = useRef(false)
  /** 用户最后一次自己滚动的时刻（用来判断 scrollTop=0 是不是真的在顶部） */
  const lastInput = useRef(0)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const save = (): void => {
      if (restoring.current) return
      // 页面切走时内容被卸载、可滚动高度会瞬间塌成 0，浏览器顺手把 scrollTop 也归零。
      // 那不是「用户滚到顶部」，别记成位置，否则返回时会回到最上面。
      if (el.scrollHeight <= el.clientHeight + 1) return
      const top = el.scrollTop
      // 还有一路：切路由的那一下也会冒出一个 scrollTop=0 的事件（内容还在，位置被重置）。
      // 只有用户自己动过滚轮/触屏/键盘/滚动条之后的 0 才算「真的滚到顶部」。
      if (top === 0 && Date.now() - lastInput.current > 1200) return
      positions.current.set(activeKey.current, top)
    }
    const markInput = (): void => {
      lastInput.current = Date.now()
    }
    el.addEventListener('scroll', save, { passive: true })
    for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const) {
      el.addEventListener(type, markInput, { passive: true })
    }
    return () => {
      el.removeEventListener('scroll', save)
      for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const) {
        el.removeEventListener(type, markInput)
      }
    }
  }, [ref])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    activeKey.current = key
    const saved = positions.current.get(key)
    if (saved == null) {
      el.scrollTop = 0
      return
    }
    // 刚返回时列表可能还没铺满（搜索结果的卡片、首页封面都在陆续上屏），这一刻设
    // scrollTop 会被浏览器夹到当下能滚动的最大值，也就是看起来「回到了顶部」。
    // 所以在两秒内一帧一帧地补设，直到真的落到位；用户自己一动滚轮/触屏就立刻放手。
    restoring.current = true
    let cancelled = false
    const stop = (): void => {
      cancelled = true
    }
    const finish = (): void => {
      restoring.current = false
    }
    el.addEventListener('wheel', stop, { passive: true, once: true })
    el.addEventListener('touchstart', stop, { passive: true, once: true })
    el.addEventListener('keydown', stop, { once: true })
    const started = performance.now()
    const tick = (): void => {
      if (cancelled || !el.isConnected) {
        finish()
        return
      }
      el.scrollTop = saved
      if (Math.abs(el.scrollTop - saved) <= 1) {
        finish()
        return
      }
      if (performance.now() - started > 2000) {
        finish()
        return
      }
      requestAnimationFrame(tick)
    }
    tick()
    return () => {
      cancelled = true
      restoring.current = false
      el.removeEventListener('wheel', stop)
      el.removeEventListener('touchstart', stop)
      el.removeEventListener('keydown', stop)
    }
  }, [key, ref])
}

/** 首次启动：还没有任何配置源。站点不内置任何影视源，这里只提供「导入自己的订阅」入口 */
function FirstRun(): JSX.Element {
  const notify = useApp((s) => s.notify)
  const refreshAll = useApp((s) => s.refreshAll)
  const syncSource = useApp((s) => s.syncSource)
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)

  async function importSubscription(): Promise<void> {
    const value = url.trim()
    if (!value) {
      notify('请先粘贴订阅地址', 'warn')
      return
    }
    setBusy(true)
    try {
      const created = await window.api.sources.add({ url: value, kind: 'url' })
      setUrl('')
      await refreshAll()
      notify(`已导入「${created.name}」，正在拉取配置…`, 'success')
      await syncSource(created.id)
    } catch (err) {
      notify((err as Error).message, 'danger')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="page">
      <div className="first-run">
        <div className="first-run-logo">T</div>
        <h1 className="first-run-title">欢迎使用 TVBox Desktop</h1>
        <p className="first-run-desc">
          本站只是一个影视聚合页面，本身不内置任何影视源，所以陌生人打开时影视源列表是空的。
          只有填入你自己的私有订阅地址后，才会加载影片并可以搜索、多线路选集播放；订阅只保存在本机浏览器，不会上传。
        </p>
        <div className="first-run-actions">
          <NavLink to="/settings" className="btn btn-primary">
            前往添加配置源
          </NavLink>
          <NavLink to="/sites" className="btn">
            查看影视源
          </NavLink>
        </div>

        <div className="first-run-presets">
          <div className="first-run-presets-title">导入私有订阅（仅保存在本机浏览器，别人看不到）</div>
          <div className="hstack">
            <input
              className="input grow"
              placeholder="粘贴你的订阅地址 https://…/tvbox.json"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void importSubscription()
              }}
            />
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !url.trim()}
              onClick={() => void importSubscription()}
            >
              {busy ? <span className="spin" /> : <Icon name="plus" size={13} />}
              导入
            </button>
          </div>
        </div>

        <div className="first-run-steps">
          <div className="first-run-step">
            <span className="first-run-num">1</span>
            <div>
              <b>添加配置源</b>
              <div className="text-3 fs-12">填入订阅 URL，或选择一个本地 .json 配置文件</div>
            </div>
          </div>
          <div className="first-run-step">
            <span className="first-run-num">2</span>
            <div>
              <b>启用影视源</b>
              <div className="text-3 fs-12">在「影视源」页测试连通性，关掉速度慢或失效的站点</div>
            </div>
          </div>
          <div className="first-run-step">
            <span className="first-run-num">3</span>
            <div>
              <b>搜索并播放</b>
              <div className="text-3 fs-12">顶部搜索框回车即可同时查询全部站点</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
