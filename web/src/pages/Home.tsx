import { useEffect, useMemo } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { SITE_TYPE_LABEL } from '@shared/siteLabels'
import { Poster } from '@/components/Poster'
import { VodCard } from '@/components/VodCard'
import { useApp } from '@/store/useApp'
import { relativeTime, watchPercent } from '@/utils/format'
import { Icon } from '@/components/icons'

export function Home(): JSX.Element {
  const sources = useApp((s) => s.sources)
  const sites = useApp((s) => s.sites)
  const history = useApp((s) => s.history)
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

  // 内容位要等站点列表就绪，所以不放进 init() 跟首屏一起等：
  // 先把统计和「继续观看」画出来，内容位在后台拉，回来了再补上。
  useEffect(() => {
    if (!homeLoaded && !homeLoading) void loadHome()
  }, [homeLoaded, homeLoading, loadHome])

  // 选中单个影视源时，拉这个源的最近更新
  useEffect(() => {
    if (homeSiteKey) void loadHomeSource(homeSiteKey)
  }, [homeSiteKey, loadHomeSource])

  const stats = useMemo(() => {
    const usable = sites.filter((s) => s.enabled && !s.unsupported)
    const searchable = usable.filter((s) => s.searchable)
    const tested = sites.filter((s) => typeof s.health === 'number' && s.health >= 0)
    const avg = tested.length
      ? Math.round(tested.reduce((sum, s) => sum + (s.health ?? 0), 0) / tested.length)
      : 0
    return { usable: usable.length, searchable: searchable.length, avg, tested: tested.length }
  }, [sites])

  const lastSync = sources.reduce((max, s) => Math.max(max, s.lastSync), 0)
  const busy = Object.keys(syncing).length > 0
  const usableSites = sites.filter((s) => s.enabled && !s.unsupported)
  const homeSource = usableSites.find((s) => s.key === homeSiteKey)

  return (
    <div className="page">
      <div className="hero">
        <h1 className="hero-title">TVBox Desktop</h1>
        <div className="hero-actions">
          <NavLink to="/settings" className="btn btn-primary">
            管理配置源
          </NavLink>
          <NavLink to="/sites" className="btn">
            管理影视源（{stats.usable}）
          </NavLink>
          <button type="button" className="btn" disabled={busy} onClick={() => void syncAll()}>
            {busy ? <span className="spin" /> : <Icon name="refresh" size={15} />} 同步全部配置
          </button>
          <button
            type="button"
            className="btn"
            disabled={homeLoading || homeSourceLoading}
            onClick={() => (homeSiteKey ? void loadHomeSource(homeSiteKey) : void loadHome(true))}
          >
            {homeLoading || homeSourceLoading ? <span className="spin" /> : <Icon name="refresh" size={15} />} 刷新内容位
          </button>
        </div>
      </div>

      <div className="stat-grid">
        <div className="stat">
          <div className="stat-label">配置源</div>
          <div className="stat-value">
            {sources.length}
            <small>个 / 启用 {sources.filter((s) => s.enabled).length}</small>
          </div>
        </div>
        <div className="stat">
          <div className="stat-label">影视源总数</div>
          <div className="stat-value">
            {sites.length}
            <small>个</small>
          </div>
        </div>
        <div className="stat">
          <div className="stat-label">可用影视源</div>
          <div className="stat-value">
            {stats.usable}
            <small>其中可搜索 {stats.searchable}</small>
          </div>
        </div>
        <div className="stat">
          <div className="stat-label">平均响应</div>
          <div className="stat-value" style={{ color: stats.avg ? 'var(--success)' : undefined }}>
            {stats.avg || '—'}
            <small>{stats.avg ? 'ms' : `已测 ${stats.tested} 个`}</small>
          </div>
        </div>
      </div>

      {history.length ? (
        <div className="section">
          <div className="section-head">
            <div className="section-title">继续观看</div>
            <div className="section-more">
              <NavLink to="/library">全部记录 →</NavLink>
            </div>
          </div>
          <div className="continue-row">
            {history.slice(0, 6).map((group) => {
              const item = group.items[0]
              const pct = watchPercent(item)
              const to = `/play/${encodeURIComponent(item.siteKey)}/${encodeURIComponent(item.vodId)}/${item.lineIndex}/${item.epIndex}`
              return (
                <Link className="continue-card" key={group.key} to={to}>
                  <div className="continue-poster">
                    <Poster src={item.pic ?? group.pic} name={group.name} />
                    <span className="continue-play">
                      <Icon name="play" size={16} />
                    </span>
                  </div>
                  <div className="continue-body">
                    <div className="continue-title truncate" title={group.name}>
                      {group.name}
                    </div>
                    <div className="continue-sub truncate">
                      {item.epName || `第 ${item.epIndex + 1} 集`} · {relativeTime(item.updatedAt)}
                      {group.items.length > 1 ? ` · ${group.items.length} 个源` : ''}
                    </div>
                    {pct !== null ? (
                      <div className="continue-bar" title={`已看 ${pct}%`}>
                        <span style={{ width: `${pct}%` }} />
                      </div>
                    ) : null}
                  </div>
                </Link>
              )
            })}
          </div>
        </div>
      ) : null}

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
            {usableSites.map((site) => (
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
      ) : home.length
        ? home.map((section) => (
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

      {!homeSiteKey && homeLoading && !home.length ? (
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
          <div className="list">
            {sources.map((source) => (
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
        </div>
      </div>

      <div className="section">
        <div className="section-head">
          <div className="section-title">影视源概览（按类型）</div>
          <div className="section-more">
            <NavLink to="/sites">全部影视源 →</NavLink>
          </div>
        </div>
        <div className="stat-grid">
          {([3, 1, 4, 0, 2] as const).map((type) => {
            const group = sites.filter((s) => s.type === type)
            if (!group.length) return null
            return (
              <div className="stat" key={type}>
                <div className="stat-label">{SITE_TYPE_LABEL[type]}</div>
                <div className="stat-value">
                  {group.length}
                  <small>启用 {group.filter((s) => s.enabled).length}</small>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
