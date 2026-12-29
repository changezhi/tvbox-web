import { useEffect, useMemo, useRef, useState } from 'react'

interface PosterProps {
  src?: string
  name: string
  className?: string
  /**
   * 首页/分类列表走的是苹果CMS 的 `ac=list`，很多采集站这个接口只回基础字段，
   * 不带 `vod_pic`（速播、金鹰、闪电等都是这样），于是海报墙全变成首字兜底。
   * 带上站点和片 id，卡片进入视口后再补拉一次详情把封面取回来。
   */
  siteKey?: string
  vodId?: string
}

/** 补图结果按「站点/片id」缓存，滚回去不会重复请求 */
const picCache = new Map<string, string>()
const MAX_CONCURRENT = 3
let running = 0
const waiting: Array<() => void> = []

function schedule(task: () => Promise<void>): void {
  const start = (): void => {
    running += 1
    void task().finally(() => {
      running -= 1
      waiting.shift()?.()
    })
  }
  if (running < MAX_CONCURRENT) start()
  else waiting.push(start)
}

/**
 * 海报图。第三方站点的图床经常挂，必须给失败兜底，
 * 否则海报墙会出现一片破图。
 */
export function Poster({ src, name, className = '', siteKey, vodId }: PosterProps): JSX.Element {
  const [step, setStep] = useState(0)
  const [fetched, setFetched] = useState('')
  const boxRef = useRef<HTMLDivElement | null>(null)

  const cacheKey = siteKey && vodId ? `${siteKey}/${vodId}` : ''

  useEffect(() => {
    setStep(0)
    setFetched('')
  }, [src])

  useEffect(() => {
    if (!cacheKey) return
    const cached = picCache.get(cacheKey)
    if (cached) setFetched(cached)
  }, [cacheKey])

  const missing = !(src ?? '').trim() && !fetched && !!cacheKey

  // 只有真的滚到眼前才去补图：一屏海报墙不会一上来就打几十个详情请求
  useEffect(() => {
    if (!missing) return
    const el = boxRef.current
    if (!el) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        schedule(async () => {
          try {
            const detail = await window.api.detail.get(siteKey as string, vodId as string)
            const pic = (detail?.vod_pic ?? '').trim()
            if (!pic) return
            picCache.set(cacheKey, pic)
            setFetched(pic)
          } catch {
            /* 补不到图就保持首字兜底，不打扰用户 */
          }
        })
      },
      { rootMargin: '200px' }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [missing, cacheKey, siteKey, vodId])

  const effective = (src ?? '').trim() || fetched

  // https 页面下 http 图会被浏览器拦掉：先试一次 https 版本，不行再退回原地址 / 首字兜底
  const candidates = useMemo(() => {
    const raw = effective.trim()
    if (!raw) return []
    if (location.protocol === 'https:' && /^http:\/\//i.test(raw)) {
      return [raw.replace(/^http:/i, 'https:'), raw]
    }
    return [raw]
  }, [effective])

  const current = candidates[step]

  return (
    <div className={`poster ${className}`} ref={boxRef}>
      {current ? (
        <img
          key={current}
          src={current}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setStep((s) => s + 1)}
        />
      ) : (
        <span className="poster-fallback">{(name || '?').trim().slice(0, 1)}</span>
      )}
    </div>
  )
}
