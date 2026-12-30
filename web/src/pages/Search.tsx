import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ALL_CATEGORY } from '@/api/webApi'
import { EmptyState } from '@/components/EmptyState'
import { VodCard } from '@/components/VodCard'
import { Icon } from '@/components/icons'
import { mergeResults, useApp } from '@/store/useApp'
import { normalizeName } from '@/utils/normalize'
import type { CategoryBucket } from '@shared/types'

/**
 * 「只看某个源」的筛选按关键词记住。Search 每次进出都会重新挂载，
 * 放在组件里就会被重置成「全部」——用户会觉得返回后状态跳了。
 */
const siteFilterMemo = new Map<string, string | null>()

export function Search(): JSX.Element {
  const [params, setParams] = useSearchParams()
  const sites = useApp((s) => s.sites)
  const search = useApp((s) => s.search)
  const runSearch = useApp((s) => s.runSearch)
  const clearSearch = useApp((s) => s.clearSearch)
  const categories = useApp((s) => s.categories)
  const categoriesLoading = useApp((s) => s.categoriesLoading)
  const loadCategories = useApp((s) => s.loadCategories)
  const browse = useApp((s) => s.browse)
  const browseCategory = useApp((s) => s.browseCategory)
  const browseMore = useApp((s) => s.browseMore)
  const clearBrowse = useApp((s) => s.clearBrowse)
  const filterCommentary = useApp((s) => s.settings?.filterCommentary ?? true)
  const updateSettings = useApp((s) => s.updateSettings)

  const wdParam = params.get('wd') ?? ''
  // 「只看某个源」这个筛选也按关键词记下来：从结果点进详情再返回时不该被清掉
  const [siteFilter, setSiteFilterRaw] = useState<string | null>(
    () => siteFilterMemo.get(wdParam) ?? null
  )
  const setSiteFilter = useCallback((next: string | null) => {
    siteFilterMemo.set(wdParam, next)
    setSiteFilterRaw(next)
  }, [wdParam])
  /** 已经发起过的关键词，避免 URL 变化重复触发 */
  const lastRun = useRef('')

  const usable = useMemo(
    () => sites.filter((s) => s.enabled && s.searchable && !s.unsupported),
    [sites]
  )

  // 顶部搜索框进来时自动开搜；没有关键词时进分类目录。
  //
  // 但「从结果页点进详情、再返回」不该重新搜一遍：store 里已经有同一关键词的结果
  // 就直接接着用。以前每次返回都会重跑一遍全站搜索——列表先被清空再重新填满，
  // 滚动位置也跟着丢，看起来就是「自己刷新了」。
  useEffect(() => {
    if (!wdParam || !usable.length) return
    if (lastRun.current === wdParam) return
    lastRun.current = wdParam
    const current = useApp.getState().search
    if (current.wd === wdParam && current.results.length > 0 && !current.running) {
      siteFilterMemo.set(wdParam, siteFilterMemo.get(wdParam) ?? null)
      return
    }
    setSiteFilter(null)
    void runSearch(wdParam)
  }, [wdParam, usable.length, runSearch, setSiteFilter])

  // 目录是懒加载的：第一次进没有关键词的页面时拉一次，之后复用
  // 失败（如网页版未开放分类浏览）只提示一次，避免 categoriesLoading 变化反复触发
  const catTried = useRef(false)
  useEffect(() => {
    if (wdParam || catTried.current) return
    catTried.current = true
    void loadCategories()
  }, [wdParam, loadCategories])

  // 从「搜索结果」切回「分类目录」时把上一次的搜索结果收掉
  const hadWd = useRef('')
  useEffect(() => {
    const previous = hadWd.current
    hadWd.current = wdParam
    if (wdParam || !previous) return
    lastRun.current = ''
    clearSearch()
    setSiteFilter(null)
  }, [wdParam, clearSearch])

  const pickBucket = useCallback(
    (name: string) => {
      // 最前面的「全部」不分大类：各站点按最近更新返回一页，不用选子分类。
      // 「电影」这种多子分类的大类，先默认落在第一个子分类上，想全看再点它下面的「全部」。
      if (name === ALL_CATEGORY) {
        void browseCategory(ALL_CATEGORY, '')
        return
      }
      const bucket = categories.find((c) => c.name === name)
      void browseCategory(name, bucket && bucket.subs.length > 1 ? bucket.subs[0].name : '')
    },
    [categories, browseCategory]
  )

  // 进分类目录时默认选中「全部」，用户再点电影 / 电视剧细化。
  // 只自动选一次：用户点「清空结果」后保持清空状态；带着关键词进搜索结果后回来会重新允许。
  const autoPicked = useRef(false)
  useEffect(() => {
    if (wdParam) {
      autoPicked.current = false
      return
    }
    if (autoPicked.current || categoriesLoading || !categories.length || !usable.length) return
    autoPicked.current = true
    if (browse.bucket) return
    pickBucket(ALL_CATEGORY)
  }, [wdParam, categoriesLoading, categories, usable.length, browse.bucket, pickBucket])

  const isBrowsing = !wdParam
  const source = isBrowsing ? browse.results : search.results

  // 分类浏览翻页时把「已经上屏的顺序」交给合并函数，否则新一页里和前面同名的条目
  // 会让那一组多出一个源、按源数排序时整块跳到最前面，看起来就是「一翻页全部刷新」。
  //
  // 名次表由下面的 effect 维护；键对不上（刚换完分类）就不给提示。
  const orderRef = useRef<{ key: string; map: Map<string, number>; seq: number }>({
    key: '',
    map: new Map(),
    seq: 0
  })
  const orderKey = `${browse.bucket}::${browse.sub}`
  const previousOrder =
    isBrowsing && browse.page > 1 && orderRef.current.key === orderKey
      ? orderRef.current.map
      : undefined

  const { merged, hidden } = useMemo(
    () =>
      mergeResults(source, {
        keyword: isBrowsing ? '' : search.wd,
        filterCommentary,
        previousOrder
      }),
    [source, isBrowsing, search.wd, filterCommentary, previousOrder]
  )

  // 维护名次表。第一页（或换分类）时整个重建 —— 那一轮的排序就是标准排序，拿它当基准；
  // 之后只往里追加新名字，所以名次只增不改。
  //
  // 这里必须「重建」而不是「只追加」：同一个分类再点一次时 orderKey 根本没变，
  // 只看 key 会沿用上一轮留下的名次，翻页时照样按旧名次重排。
  useEffect(() => {
    const order = orderRef.current
    if (order.key !== orderKey || browse.page <= 1) {
      order.key = orderKey
      order.map = new Map()
      order.seq = 0
    }
    for (const v of merged) {
      const k = normalizeName(v.vod_name)
      if (!order.map.has(k)) order.map.set(k, order.seq++)
    }
  }, [merged, orderKey, browse.page])

  const visible = siteFilter ? merged.filter((v) => v.allSiteKeys.includes(siteFilter)) : merged

  const okSites = source.filter((r) => r.ok)
  const failedSites = source.filter((r) => !r.ok)
  const hitCount = okSites.reduce((sum, r) => sum + r.list.length, 0)

  function clearResults(): void {
    lastRun.current = ''
    clearSearch()
    clearBrowse()
    setParams({}, { replace: true })
  }

  const busy = isBrowsing ? browse.running : search.running
  const progressTotal = search.total || usable.length

  // ---------- 向下滚动自动加载 ----------
  // 分类浏览一页只有 30 条，翻页全靠滚到底。用 IntersectionObserver 把「哨兵是否
  // 进入视口下方 500px」记成一个布尔值，再在 effect 里判断要不要真的发请求——
  // 不直接在回调里发请求，是因为「加载完新一页后哨兵可能还在视口里」这种情况
  // 不会产生新的交叉事件，光靠回调会卡住不再继续加载。
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const [atBottom, setAtBottom] = useState(false)
  // 必须和下面哨兵 div 的渲染条件完全一致：哨兵只在「已经选了大类且这一大类
  // 首页加载完了」时才进 DOM。要是这里漏掉 !browse.running，effect 会在首屏还在
  // 请求、div 尚未挂载时就跑一次，拿到空 ref 直接返回；等 running 变 false、div
  // 真的出现时依赖没变、effect 不再重跑，观察器就永远没被挂上——表现为滚动到底
  // 什么都不发生。
  const sentinelVisible = isBrowsing && Boolean(browse.bucket) && !browse.running
  const canLoadMore =
    sentinelVisible && !browse.error && browse.page < browse.pageCount && !busy

  useEffect(() => {
    const el = sentinelRef.current
    if (!el) return
    const io = new IntersectionObserver(
      (entries) => setAtBottom(entries.some((e) => e.isIntersecting)),
      { rootMargin: '500px 0px' }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [sentinelVisible, browse.bucket, browse.sub])

  useEffect(() => {
    if (!atBottom || !canLoadMore || browse.loadingMore) return
    void browseMore()
  }, [atBottom, canLoadMore, browse.loadingMore, browse.page, browseMore])

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="page-title">{isBrowsing ? '分类浏览' : '聚合搜索'}</div>
          <div className="page-sub">
            {isBrowsing ? <BrowseSub /> : (
              `「${search.wd}」· ${okSites.length}/${progressTotal} 个站点有响应 · 命中 ${hitCount} 条 · 合并后 ${merged.length} 部${
                hidden ? ` · 已挡掉 ${hidden} 条解说` : ''
              }`
            )}
          </div>
        </div>
        <div className="page-actions">
          {search.running ? (
            <span className="text-3 fs-13 hstack" style={{ gap: 8 }}>
              <span className="spin" />
              正在搜索 {search.done}/{progressTotal}
            </span>
          ) : null}
          {!isBrowsing || browse.bucket ? (
            <button type="button" className="btn btn-sm" onClick={clearResults}>
              清空结果
            </button>
          ) : null}
          <button
            type="button"
            className={`chip ${filterCommentary ? 'active' : ''}`}
            title="隐藏「XX解说 / 一口气看完」这类和正片同名的二创短片"
            onClick={() => void updateSettings({ filterCommentary: !filterCommentary })}
          >
            <Icon name="filter" size={13} /> 过滤解说
            {hidden ? <span className="chip-count">{hidden}</span> : null}
          </button>
        </div>
      </div>

      {!usable.length ? (
        <EmptyState
          icon={<Icon name="screen-off" size={26} />}
          title="没有可用的影视源"
          desc="先到「影视源」页启用几个苹果CMS或网页规则类型的站点。需要 Spider 的站点在桌面端无法运行，会自动跳过。"
          actions={
            <Link className="btn btn-primary" to="/sites">
              前往影视源
            </Link>
          }
        />
      ) : null}

      {usable.length && isBrowsing ? (
        <CategoryBar
          categories={categories}
          loading={categoriesLoading}
          active={browse.bucket}
          onPick={pickBucket}
          onRetry={() => void loadCategories()}
        />
      ) : null}

      {usable.length && isBrowsing && browse.bucket ? <SubBar /> : null}

      {usable.length && !isBrowsing ? (
        <div className="chips" style={{ marginBottom: 14 }}>
          <button
            type="button"
            className={`chip ${siteFilter === null ? 'active' : ''}`}
            onClick={() => setSiteFilter(null)}
          >
            全部站点
            <span className="chip-count">{merged.length}</span>
          </button>
          {source.map((r) => (
            <button
              key={r.siteKey}
              type="button"
              className={`chip ${siteFilter === r.siteKey ? 'active' : ''}`}
              onClick={() => setSiteFilter(siteFilter === r.siteKey ? null : r.siteKey)}
              title={r.ok ? `用时 ${r.ms}ms` : r.message}
            >
              <span className={`dot ${r.ok && r.list.length ? 'ok' : r.ok ? '' : 'bad'}`} />
              {r.siteName}
              <span className="chip-count">{r.list.length}</span>
            </button>
          ))}
        </div>
      ) : null}

      {usable.length && (busy || source.length) ? (
        visible.length ? (
          <div className="poster-grid">
            {visible.map((vod) => (
              <VodCard key={`${vod.siteKey}-${vod.vod_id}`} vod={vod} />
            ))}
          </div>
        ) : (
          <EmptyState
            title={busy ? '正在加载…' : '这里还没有内容'}
            desc={
              busy
                ? '还有站点在返回数据，结果会陆续出现。'
                : isBrowsing
                  ? '换个分类试试，或者到「影视源」页测试站点是否可用。'
                  : '换个关键词试试，或者检查站点是否可用。'
            }
          />
        )
      ) : null}

      {isBrowsing && browse.bucket && !browse.running ? (
        <div className="load-more" ref={sentinelRef}>
          {browse.error ? (
            <>
              <span className="text-3 fs-13">下一页加载失败：{browse.error}</span>
              <button type="button" className="btn" onClick={() => void browseMore()}>
                <Icon name="refresh" size={13} />
                重试
              </button>
            </>
          ) : browse.loadingMore ? (
            <span className="text-3 fs-13 hstack" style={{ gap: 8 }}>
              <span className="spin" />
              正在加载第 {browse.page + 1} / {browse.pageCount} 页…
            </span>
          ) : browse.page < browse.pageCount ? (
            <span className="text-3 fs-13">向下滚动自动加载 · 第 {browse.page} / {browse.pageCount} 页</span>
          ) : (
            <span className="text-3 fs-13">已经到底了 · 共 {browse.page} 页</span>
          )}
        </div>
      ) : null}

      {!busy && source.length && failedSites.length ? (
        <details className="failed-sites">
          <summary>
            {failedSites.length} 个站点没有返回结果
            <span className="text-3 fs-12">（点开看原因）</span>
          </summary>
          <div className="list">
            {failedSites.map((r) => (
              <div className="list-row" key={r.siteKey}>
                <div className="list-row-main">
                  <div className="list-row-title">{r.siteName}</div>
                  <div className="list-row-sub">{r.message}</div>
                </div>
              </div>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  )
}

/** 目录页的副标题：说明有多少个站点能读出来分类 */
function BrowseSub(): JSX.Element {
  const categories = useApp((s) => s.categories)
  const browse = useApp((s) => s.browse)
  if (browse.bucket === ALL_CATEGORY) {
    const siteCount = browse.results.filter((r) => r.ok).length
    const total = browse.results.reduce((n, r) => n + r.list.length, 0)
    return (
      <>
        「{ALL_CATEGORY}」· 来自 {siteCount} 个站点 · 累计 {total} 条
      </>
    )
  }
  if (browse.bucket) {
    const bucket = categories.find((c) => c.name === browse.bucket)
    const picked = browse.sub
      ? (bucket?.subs.filter((s) => s.name === browse.sub) ?? [])
      : (bucket?.subs ?? [])
    const siteCount = new Set(picked.flatMap((s) => s.sites.map((x) => x.siteKey))).size
    return (
      <>
        「{browse.bucket}
        {browse.sub ? ` · ${browse.sub}` : ''}」· 来自 {siteCount} 个站点 · 累计{' '}
        {browse.results.reduce((n, r) => n + r.list.length, 0)} 条
      </>
    )
  }
  return <>按类型浏览各个影视源的内容，选一个分类开始</>
}

/**
 * 一行按钮的横向拖动。
 *
 * 一行放不下时不做截断、也不折行：鼠标按住可以拖着看后面的，触屏直接横滑
 * （交给系统滚动，所以只在确实溢出时才接管指针）。
 */
function useDragScroll<T extends HTMLElement>() {
  const ref = useRef<T | null>(null)
  const drag = useRef({ down: false, startX: 0, startLeft: 0, moved: 0 })

  function onPointerDown(e: React.PointerEvent<T>): void {
    const el = ref.current
    if (!el || e.button !== 0 || el.scrollWidth <= el.clientWidth + 1) return
    drag.current = { down: true, startX: e.clientX, startLeft: el.scrollLeft, moved: 0 }
  }

  function onPointerMove(e: React.PointerEvent<T>): void {
    const el = ref.current
    const d = drag.current
    if (!el || !d.down) return
    const dx = e.clientX - d.startX
    if (Math.abs(dx) <= 3) return
    d.moved = Math.abs(dx)
    el.scrollLeft = d.startLeft - dx
  }

  function endDrag(): void {
    drag.current.down = false
  }

  const handlers = {
    onPointerDown,
    onPointerMove,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
    onPointerLeave: endDrag,
    // 拖动过就别当成点击，否则松手时会误选一个分类
    onClickCapture: (e: React.MouseEvent<T>): void => {
      if (drag.current.moved > 3) {
        e.preventDefault()
        e.stopPropagation()
        drag.current.moved = 0
      }
    }
  }

  return { ref, handlers }
}

/** 选中大类之后，在它下面再列一排子分类 */
function SubBar(): JSX.Element | null {
  const categories = useApp((s) => s.categories)
  const browse = useApp((s) => s.browse)
  const browseCategory = useApp((s) => s.browseCategory)
  const { ref: barRef, handlers } = useDragScroll<HTMLDivElement>()

  const bucket = categories.find((c) => c.name === browse.bucket)
  if (!bucket || bucket.subs.length < 2) return null

  return (
    <div className="chips sub-bar" ref={barRef} {...handlers}>
      <button
        type="button"
        className={`chip ${browse.sub ? '' : 'active'}`}
        onClick={() => void browseCategory(bucket.name, '')}
      >
        <span className="chip-label">全部</span>
      </button>
      {bucket.subs.map((s) => (
        <button
          key={s.name}
          type="button"
          className={`chip ${browse.sub === s.name ? 'active' : ''}`}
          title={`${s.sites.length} 个站点里有这个子分类`}
          onClick={() => void browseCategory(bucket.name, browse.sub === s.name ? '' : s.name)}
        >
          <span className="chip-label">{s.name}</span>
        </button>
      ))}
    </div>
  )
}

function CategoryBar({
  categories,
  loading,
  active,
  onPick,
  onRetry
}: {
  categories: CategoryBucket[]
  loading: boolean
  active: string
  onPick: (name: string) => void
  onRetry: () => void
}): JSX.Element {
  const { ref: gridRef, handlers } = useDragScroll<HTMLDivElement>()

  if (loading && !categories.length) {
    return (
      <div className="cat-bar">
        <span className="text-3 fs-13 hstack" style={{ gap: 8 }}>
          <span className="spin" /> 正在读取各站点的分类…
        </span>
      </div>
    )
  }
  if (!categories.length) {
    return (
      <div className="cat-bar">
        <div className="hstack" style={{ gap: 10, flexWrap: 'wrap' }}>
          <span className="text-3 fs-13">
            没有读到分类目录。只有苹果CMS类型的站点支持分类浏览，可以先到「影视源」页测试一下站点。
          </span>
          <button type="button" className="btn btn-sm" onClick={onRetry}>
            重新读取
          </button>
        </div>
      </div>
    )
  }
  return (
    <div className="cat-grid" ref={gridRef} {...handlers}>
      <button
        type="button"
        className={`cat-card ${active === ALL_CATEGORY ? 'active' : ''}`}
        title="不限分类，各站点按最近更新返回"
        onClick={() => onPick(ALL_CATEGORY)}
      >
        <span className="cat-name">{ALL_CATEGORY}</span>
      </button>
      {categories.map((c) => (
        <button
          key={c.name}
          type="button"
          className={`cat-card ${active === c.name ? 'active' : ''}`}
          onClick={() => onPick(c.name)}
        >
          <span className="cat-name">{c.name}</span>
        </button>
      ))}
    </div>
  )
}
