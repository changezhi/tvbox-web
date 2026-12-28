import { useEffect, useState } from 'react'
import { NavLink, Route, Routes } from 'react-router-dom'
import { Sidebar } from '@/components/Sidebar'
import { TopBar } from '@/components/TopBar'
import { Toasts } from '@/components/Toasts'
import { Icon } from '@/components/icons'
import { useApp } from '@/store/useApp'
import { Home } from '@/pages/Home'
import { Search } from '@/pages/Search'
import { Detail } from '@/pages/Detail'
import { Player } from '@/pages/Player'
import { Live } from '@/pages/Live'
import { Library } from '@/pages/Library'
import { Sites } from '@/pages/Sites'
import { Settings } from '@/pages/Settings'
import '@/styles/pages.css'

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

  const noSources = sources.length === 0

  return (
    <div className="app-shell">
      <Sidebar />
      <div className="app-main">
        <TopBar />
        <main className="app-content">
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
        </main>
      </div>
      <Toasts />
    </div>
  )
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
