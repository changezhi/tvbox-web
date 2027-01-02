import Artplayer from 'artplayer'
import type Hls from 'hls.js'
import { isHls } from '@/utils/media'

/**
 * Artplayer 的构造被播放页（点播）和直播页共用，所以抽到这里。
 * 最容易踩的坑写在下面 createArt 里。
 */

/**
 * 网络能力粗判：手机流量、省流模式、2G/3G 时不追高画质。
 * 之前无论什么网络都直接顶到最高档，地铁上经常一卡一卡、缓冲圈转不停。
 */
function networkTier(): { slow: boolean; capHeight: number; estimate: number } {
  const conn = (navigator as unknown as {
    connection?: { saveData?: boolean; effectiveType?: string; downlink?: number }
  }).connection
  const type = conn?.effectiveType ?? ''
  const slow = conn?.saveData === true || /(^|-)2g$|(^|-)3g$/.test(type) || (conn?.downlink ?? 10) < 2
  return slow
    ? { slow: true, capHeight: 480, estimate: 800_000 }
    : { slow: false, capHeight: 720, estimate: 2_500_000 }
}

/** 给 hls.js 的分片请求带上 Referer：不少 CDN 会校验来源 */
function makeM3u8Loader(referer?: string) {
  return function playM3u8(video: HTMLVideoElement, url: string, art: Artplayer): void {
    const host = art as Artplayer & { hls?: Hls }
    if (host.hls) {
      host.hls.destroy()
      host.hls = undefined
    }
    // hls.js 体积很大（占 player-libs 的大头），只有真的播 m3u8 时才加载
    let dead = false
    art.on('destroy', () => {
      dead = true
      host.hls?.destroy()
      host.hls = undefined
    })
    void (async () => {
      let Hls: typeof import('hls.js').default
      try {
        Hls = (await import('hls.js')).default
      } catch {
        if (!dead) art.notice.show = '播放器组件加载失败，请刷新页面重试'
        return
      }
      if (dead) return
      if (Hls.isSupported()) {
        const tier = networkTier()
        const hls = new Hls({
          maxBufferLength: tier.slow ? 20 : 30,
          manifestLoadingTimeOut: 15000,
          // 起播码率估计：之前固定给到 4Mbps，手机流量上一上来就顶高清，卡成 PPT。
          // 现在按网络分级给，普通网络 2.5Mbps、弱网 800kbps，之后照样交给 ABR 自适应。
          abrEwmaDefaultEstimate: tier.estimate,
          // 不让 ABR 挑超出播放器尺寸太多的档位（手机竖屏没必要 4K）
          capLevelToPlayerSize: true,
          // 直播断流大多是短暂丢包，多给几次重试
          manifestLoadingMaxRetry: 3,
          levelLoadingMaxRetry: 4,
          fragLoadingMaxRetry: 4,
          xhrSetup: referer
            ? (xhr): void => {
                try {
                  xhr.setRequestHeader('Referer', referer)
                } catch {
                  /* 某些环境不允许设置，忽略 */
                }
              }
            : undefined
        })
        hls.loadSource(url)
        hls.attachMedia(video)
        host.hls = hls

        hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
          if (data.levels.length < 2) return
          // 起播不再直接顶最高档：按网络能力选一档「够清晰但不至于卡」的，
          // 弱网 480p 附近、普通网络 720p 附近；之后仍交给 ABR 自己往上/往下走。
          const cap = tier.capHeight
          let pick = 0
          let bestDiff = Number.POSITIVE_INFINITY
          data.levels.forEach((level, index) => {
            const height = level.height ?? 0
            // 明显高出目标太多的档位直接不考虑（4K/1080p 在手机上性价比很低）
            if (height && height > cap * 1.4) return
            const diff = Math.abs((height || cap) - cap)
            if (diff < bestDiff) {
              bestDiff = diff
              pick = index
            }
          })
          // 用 nextLevel 而不是 currentLevel：currentLevel 会把 ABR 钉死在这一档，
          // nextLevel 只影响下一片，网速跟不上时 ABR 还能自己降回来。
          hls.nextLevel = pick
        })

        let recovered = 0
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal) return
          // 直播流断线是常态，先自己救两次，救不回来才告诉用户
          if (recovered < 2) {
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
              recovered++
              hls.startLoad()
              return
            }
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
              recovered++
              hls.recoverMediaError()
              return
            }
          }
          art.notice.show = `播放出错：${data.details}`
        })
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = url
      } else {
        art.notice.show = '当前环境不支持 HLS 播放'
      }
    })()
  }
}

export interface ArtOptions {
  url: string
  referer?: string
  accent?: string
  poster?: string
  /** 直播源通常没有时长/倍速的意义 */
  live?: boolean
}

/**
 * 全屏收尾。
 *
 * Artplayer 的「网页全屏」(fullscreenWeb) 会把播放器节点从容器搬到 document.body，
 * 并给它加上 `position: fixed; inset: 0` 的铺满样式。如果这时用户按手机的返回键离开
 * 播放页，我们原先只调了 `destroy(false)` —— 它只给节点加个 class，不做清理，于是这块
 * 全屏黑底就留在 body 里盖住整个页面：表现就是「按返回键后黑屏、卡在页面回不去」。
 *
 * 所以这里统一兜住两件事：
 * 1. 销毁前一定先把全屏退掉（节点搬回容器），再连容器一起清空，绝不留黑底；
 * 2. 网页全屏时压一条同地址的历史记录，让手机的返回键先「退出全屏」，再按一次才离开页面。
 */
function guardFullscreen(art: Artplayer): void {
  const state = { sentinel: false }
  const exitFullscreen = (): void => {
    try {
      if (art.fullscreenWeb) art.fullscreenWeb = false
    } catch {
      /* 播放器已经销毁，忽略 */
    }
    // 原生全屏（部分手机浏览器是 video.webkitEnterFullscreen）直接走浏览器接口退出。
    // 不用 art.fullscreen = false：它的 setter 是异步的，拒绝时没人接，会留下未处理的 rejection。
    try {
      const doc = document as Document & { webkitExitFullscreen?: () => void }
      if (document.fullscreenElement) {
        const task = document.exitFullscreen?.()
        if (task && typeof task.catch === 'function') task.catch(() => undefined)
      }
      doc.webkitExitFullscreen?.()
    } catch {
      /* 少数内核在非手势场景直接拒绝退出全屏 */
    }
  }

  const onFullscreenWeb = (value: boolean): void => {
    if (value) {
      if (state.sentinel) return
      state.sentinel = true
      try {
        window.history.pushState({ tvboxFullscreenWeb: true }, '')
      } catch {
        state.sentinel = false
      }
      return
    }
    if (!state.sentinel) return
    // 用户自己点了退出全屏：把刚才那条历史记录吃掉，返回键恢复原样
    state.sentinel = false
    try {
      window.history.back()
    } catch {
      /* ignore */
    }
  }

  const onPopState = (): void => {
    if (!state.sentinel) return
    state.sentinel = false
    exitFullscreen()
  }

  art.on('fullscreenWeb', onFullscreenWeb)
  window.addEventListener('popstate', onPopState)

  const originalDestroy = art.destroy.bind(art)
  art.destroy = (_removeHtml?: boolean): void => {
    window.removeEventListener('popstate', onPopState)
    art.off('fullscreenWeb', onFullscreenWeb)
    // 正在离开页面，退出全屏时不要再翻译成一次 history.back()
    state.sentinel = false
    exitFullscreen()
    try {
      art.video.pause()
    } catch {
      /* ignore */
    }
    // 退全屏后节点已经搬回容器，这里直接清空，连播放器带黑底一起抹掉
    originalDestroy(true)
  }
}

export function createArt(el: HTMLDivElement, opts: ArtOptions): Artplayer {
  const hls = isHls(opts.url)
  const art = new Artplayer({
    container: el,
    url: opts.url,
    // type / customType / poster 都只在有值时才传。
    // Artplayer 的 option 校验器（artplayer.mjs 的 scheme 表）要求这几项必须是字符串，
    // 显式传 undefined 会直接抛 `'option.type' require 'string' type, but got 'undefined'`
    // 或 `'option.poster' ...`，而 React 没有错误边界时会把整棵组件树卸载 —— 整页白屏。
    ...(opts.poster ? { poster: opts.poster } : {}),
    ...(hls ? { type: 'm3u8' as const, customType: { m3u8: makeM3u8Loader(opts.referer) } } : {}),
    autoplay: true,
    volume: 0.8,
    pip: true,
    fullscreen: true,
    fullscreenWeb: true,
    setting: true,
    hotkey: true,
    playbackRate: !opts.live,
    aspectRatio: true,
    miniProgressBar: true,
    airplay: true,
    theme: opts.accent ?? '#2563EB',
    lang: 'zh-CN',
    moreVideoAttr: opts.referer ? { crossOrigin: 'anonymous' } : {}
  })
  guardFullscreen(art)
  return art
}
