import { useEffect, useMemo, useState } from 'react'

interface PosterProps {
  src?: string
  name: string
  className?: string
}

/**
 * 海报图。第三方站点的图床经常挂，必须给失败兜底，
 * 否则海报墙会出现一片破图。
 *
 * 注意：列表接口（ac=list）没给封面的站点，这里就保持首字占位，
 * 不要再按卡片去补拉详情——一屏 300 张卡就是 300 次详情请求，
 * 每次还带着完整播放地址，手机端内存和流量都扛不住。
 */
export function Poster({ src, name, className = '' }: PosterProps): JSX.Element {
  const [step, setStep] = useState(0)

  useEffect(() => {
    setStep(0)
  }, [src])

  // https 页面下 http 图会被浏览器拦掉：先试一次 https 版本，不行再退回原地址 / 首字兜底
  const candidates = useMemo(() => {
    const raw = (src ?? '').trim()
    if (!raw) return []
    if (location.protocol === 'https:' && /^http:\/\//i.test(raw)) {
      return [raw.replace(/^http:/i, 'https:'), raw]
    }
    return [raw]
  }, [src])

  const current = candidates[step]

  return (
    <div className={`poster ${className}`}>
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
