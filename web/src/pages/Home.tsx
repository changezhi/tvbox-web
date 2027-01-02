import { useEffect, useMemo, useState } from 'react'
import { NavLink } from 'react-router-dom'
import type { HomeSection } from '@shared/types'
import { VodCard } from '@/components/VodCard'
import { useApp } from '@/store/useApp'
import { relativeTime } from '@/utils/format'
import { Icon } from '@/components/icons'

export function Home(): JSX.Element {
  const sources = useApp((s) => s.sources)
  const sites = useApp((s) => s.sites)
  const home = useApp((s) => s.home)
  const homeLoading = useApp((s) => s.homeLoading)
  const homeLoaded = useApp((s) => s.homeLoaded)
  const loadHome = useApp((s) => s.loadHome)
  const homeSiteKey = useApp((s) => s.homeSiteKey)
  const homeSourceItems = useApp((s) => s.homeSourceItems)
  const homeSourceLoading = useApp((s) => s.homeSourceLoading)
  const homeSourceError = useApp((s) => s.homeSourceError)
  const loadHomeSource = useApp((s) => s.loadHomeSource)
  const syncAll = useApp((s) => s.syncAll)
  const syncing = useApp((s) => s.syncing)
  // 配置源列表默认只露一条，点一下再展开／收起
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const sourcesCollapsible = sources.length > 1

  // 内容位要等站点列表就绪，所以不放进 init() 跟首屏一起等：
  // 先把顶部按钮和「配置源状态」画出来，内容位在后台拉，回来了再补上。
  useEffect(() => {
    if (!homeLoaded && !homeLoading) void loadHome()
  }, [homeLoaded, homeLoading, loadHome])

  // 选中单个影视源时，拉这个源的最近更新
  useEffect(() => {
    if (homeSiteKey) void loadHomeSource(homeSiteKey)
  }, [homeSiteKey, loadHomeSource])

  const lastSync = sources.reduce((max, s) => Math.max(max, s.lastSync), 0)
  const busy = Object.keys(syncing).length > 0
  const usableSites = sites.filter((s) => s.enabled && !s.unsupported)
  const homeSource = usableSites.find((s) => s.key === homeSiteKey)

  /**
   * 首页板块的先后：把有封面的影视源排在最前面。
   * 板块是按配置顺序来的，很多采集站不返回封面，首页就剩一片首字占位。
   * 这里按「前 12 条里有多少条带图」给每个板块打分，分数高的排前面；
   * 没内容或者抓取失败的板块（分数 -1）一律沉到最后，同分保持原来的先后。
   */
  const homeSections: HomeSection[] = useMemo(() => {
    const score = (section: HomeSection): number => {
      const items = section.items.slice(0, 12)
      if (!items.length) return -1
      return items.filter((vod) => /^https?:\/\//i.test(vod.vod_pic ?? '')).length
    }
    return [...home].sort((a, b) => score(b) - score(a))
  }, [home])

  /** 「显示源」的 chip 跟着板块一起排：能出封面的源（暴风、量子这类）放前面 */
  const siteOrder = ((): typeof usableSites => {
    const rank = new Map<string, number>()
    for (const section of homeSections) {
      if (!section.siteKey) continue
      rank.set(section.siteKey, section.items.slice(0, 12).filter((v) => /^https?:\/\//i.test(v.vod_pic ?? '')).length)
    }
    return [...usableSites].sort((a, b) => (rank.get(b.key) ?? 0) - (rank.get(a.key) ?? 0))
  })()

  return (
    <div className="page">
      <div className="hero">
        <h1 className="hero-title">TVBox 网页版</h1>
        <div className="hero-actions">
          <NavLink to="/settings" className="btn btn-primary" title="配置源：已添加 / 已启用">
            配置源
            <span className="btn-count">{sources.length}</span>
          </NavLink>
          <NavLink to="/sites" className="btn" title="影视源：总数 / 已启用">
            影视源
            <span className="btn-count">{sites.length}</span>
          </NavLink>
          <button type="button" className="btn" disabled={busy} onClick={() => void syncAll()}>
            {busy ? <span className="spin" /> : <Icon name="refresh" size={15} />} 同步配置
          </button>
          <button
            type="button"
            className="btn"
            disabled={homeLoading || homeSourceLoading}
            onClick={() => (homeSiteKey ? void loadHomeSource(homeSiteKey) : void loadHome(true))}
          >
            {homeLoading || homeSourceLoading ? <span className="spin" /> : <Icon name="refresh" size={15} />} 刷新内容
          </button>
        </div>
      </div>

      {usableSites.length > 1 ? (
        <div className="section">
          <div className="section-head">
            <div className="section-title">显示源</div>
            <div className="section-more">切换首页影片来自哪个影视源</div>
          </div>
          <div className="chips">
            <button
              type="button"
              className={`chip ${!homeSiteKey ? 'active' : ''}`}
              onClick={() => void loadHomeSource('')}
            >
              全部
            </button>
            {siteOrder.map((site) => (
              <button
                key={site.key}
                type="button"
                className={`chip ${homeSiteKey === site.key ? 'active' : ''}`}
                onClick={() => void loadHomeSource(site.key)}
              >
                {site.name}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {homeSiteKey ? (
        <div className="section">
          <div className="section-head">
            <div className="section-title">{homeSource?.name ?? ''} · 最近更新</div>
            <div className="section-more">
              {homeSourceError ? (
                <span className="text-3" title={homeSourceError}>
                  {homeSourceError}
                </span>
              ) : (
                <span className="text-3">{homeSourceItems.length} 条</span>
              )}
            </div>
          </div>
          {homeSourceLoading ? (
            <div className="home-row">
              {Array.from({ length: 6 }, (_, i) => (
                <div className="vod-card" key={i}>
                  <span className="skeleton sk-poster" />
                  <div className="vod-card-body">
                    <span className="skeleton sk-line" />
                    <span className="skeleton sk-line-short" />
                  </div>
                </div>
              ))}
            </div>
          ) : homeSourceItems.length ? (
            <div className="home-row">
              {homeSourceItems.map((vod) => (
                <VodCard key={`${vod.siteKey}-${vod.vod_id}`} vod={vod} />
              ))}
            </div>
          ) : null}
        </div>
      ) : homeSections.length
        ? homeSections.map((section) => (
            <div className="section" key={section.key}>
              <div className="section-head">
                <div className="section-title">
                  {section.title}
                  {section.origin === 'default' ? (
                    <span className="tag tag-outline" style={{ marginLeft: 8 }}>
                      自动
                    </span>
                  ) : null}
                </div>
                <div className="section-more">
                  {section.error ? (
                    <span className="text-3" title={section.error}>
                      {section.error}
                    </span>
                  ) : (
                    <>
                      <span className="text-3">{section.items.length} 条</span>
                      <NavLink to="/search" style={{ marginLeft: 8 }}>
                        去分类浏览 →
                      </NavLink>
                    </>
                  )}
                </div>
              </div>
              {section.items.length ? (
                <div className="home-row">
                  {section.items.map((vod) => (
                    <VodCard key={`${vod.siteKey}-${vod.vod_id}`} vod={vod} />
                  ))}
                </div>
              ) : null}
            </div>
          ))
        : null}

      {!homeSiteKey && homeLoading && !homeSections.length ? (
        <div className="section">
          <div className="section-head">
            <div className="section-title">正在读取各站点的最近更新…</div>
            <div className="section-more">
              <span className="text-3">第一次会慢一点</span>
            </div>
          </div>
          <div className="home-row">
            {Array.from({ length: 6 }, (_, i) => (
              <div className="vod-card" key={i}>
                <span className="skeleton sk-poster" />
                <div className="vod-card-body">
                  <span className="skeleton sk-line" />
                  <span className="skeleton sk-line-short" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className="section">
        <div className="section-head">
          <div className="section-title">配置源状态</div>
          <div className="section-more">
            最近同步：{relativeTime(lastSync)}
            <NavLink to="/settings" style={{ marginLeft: 8 }}>
              管理 →
            </NavLink>
          </div>
        </div>
        <div className="panel">
          {sources.length ? (
            <>
              <div
                className={`list source-list ${sourcesOpen ? 'is-open' : 'is-collapsed'}`}
                onClick={!sourcesCollapsible || sourcesOpen ? undefined : () => setSourcesOpen(true)}
                onKeyDown={
                  !sourcesCollapsible || sourcesOpen
                    ? undefined
                    : (event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          setSourcesOpen(true)
                        }
                      }
                }
                role={!sourcesCollapsible || sourcesOpen ? undefined : 'button'}
                tabIndex={!sourcesCollapsible || sourcesOpen ? undefined : 0}
                aria-expanded={sourcesCollapsible ? sourcesOpen : undefined}
                title={!sourcesCollapsible || sourcesOpen ? undefined : '点击展开全部配置源'}
              >
                {(sourcesOpen ? sources : sources.slice(0, 1)).map((source) => (
                  <div className="list-row" key={source.id}>
                    <span className={`dot ${source.error ? 'bad' : source.lastSync ? 'ok' : ''}`} />
                    <div className="list-row-main">
                      <div className="list-row-title">{source.name}</div>
                      <div className="list-row-sub">
                        {source.kind === 'url' ? source.url : `本地文件 · ${source.url}`}
                      </div>
                    </div>
                    {source.error ? (
                      <span className="tag tag-danger" title={source.error}>
                        同步失败
                      </span>
                    ) : null}
                    <span className="tag tag-outline">{source.siteCount} 站</span>
                    <span className="tag tag-outline">{source.liveCount} 直播</span>
                    <span className="tag tag-outline">{source.parseCount} 解析</span>
                    <span className="fs-12 text-3 nowrap">{relativeTime(source.lastSync)}</span>
                  </div>
                ))}
              </div>
              {sourcesCollapsible ? (
                <button
                  type="button"
                  className="list-toggle"
                  aria-expanded={sourcesOpen}
                  onClick={() => setSourcesOpen((open) => !open)}
                >
                  <span>{sourcesOpen ? '收起' : `展开全部 ${sources.length} 个配置源`}</span>
                  <span className="list-toggle-caret" />
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </div>
  )
}
