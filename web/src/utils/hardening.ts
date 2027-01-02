/**
 * 运行时加固：几件「框架之外、但必须兜住」的事，集中在这里，入口只调一次。
 *
 * 1. 删除确认：手机浏览器普遍屏蔽原生 confirm，之前临时改成「点两次删除」，
 *    可连点两下太容易误触发。这里改成页面内弹层：点「删除」只弹确认框，
 *    点「确认删除」才真的删，点「取消」或点遮罩都安全退出。
 * 2. 剪贴板：navigator.clipboard 在非 https、老内核、部分定制浏览器里不存在，
 *    退回 textarea + execCommand('copy')。
 * 3. localStorage 写失败（隐私模式、配额满）以前是静默的——用户以为收藏上了、
 *    其实没存。这里拦一次并给一条可见提示。
 * 4. 首页切换「显示源」时两条请求会同时在飞，回来晚的那条会把新选的覆盖掉。
 *    这里给同一类请求编号，只认最后一次。
 */

/** 会被拦截确认的危险按钮文案 */
const DANGER_LABELS = ['删除', '移除', '清空', '恢复默认']

let mask: HTMLDivElement | null = null

function closeConfirm(): void {
  mask?.remove()
  mask = null
}

function openConfirm(message: string, onOk: () => void): void {
  closeConfirm()
  const layer = document.createElement('div')
  // 打上自己的标记：弹层里的「确认删除」按钮本身也含「删除」两个字，
  // 以前的全局拦截器连它一起拦，于是点「确认删除」只会再弹一次「确定要「确认删除」吗？」
  // 永远删不掉。拦截器见到这个标记直接放行。
  layer.setAttribute('data-tw-dialog', '')
  layer.setAttribute('role', 'dialog')
  layer.setAttribute('aria-modal', 'true')
  layer.style.cssText = [
    'position:fixed',
    'inset:0',
    'z-index:9999',
    'display:flex',
    'align-items:center',
    'justify-content:center',
    'padding:20px',
    'background:rgba(15,23,42,.45)'
  ].join(';')

  const box = document.createElement('div')
  box.style.cssText = [
    'width:min(92vw,340px)',
    'background:var(--surface,#fff)',
    'color:var(--text,#0f172a)',
    'border-radius:14px',
    'padding:18px 16px 14px',
    'box-shadow:0 24px 60px rgba(15,23,42,.28)',
    'font-size:14px'
  ].join(';')

  const text = document.createElement('div')
  text.textContent = message
  text.style.cssText = 'line-height:1.65;margin-bottom:16px;word-break:break-all'

  const row = document.createElement('div')
  row.style.cssText = 'display:flex;gap:10px'

  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = '取消'
  cancel.style.cssText =
    'flex:1;min-height:44px;border-radius:10px;border:1px solid var(--border,#e2e8f0);background:var(--surface,#fff);color:var(--text-2,#334155);font-size:14px'

  const ok = document.createElement('button')
  ok.type = 'button'
  ok.textContent = '确认删除'
  ok.style.cssText =
    'flex:1;min-height:44px;border-radius:10px;border:none;background:#dc2626;color:#fff;font-size:14px'

  cancel.addEventListener('click', closeConfirm)
  ok.addEventListener('click', () => {
    closeConfirm()
    onOk()
  })
  layer.addEventListener('click', (event) => {
    if (event.target === layer) closeConfirm()
  })

  row.append(cancel, ok)
  box.append(text, row)
  layer.append(box)
  document.body.append(layer)
  mask = layer
}

/**
 * 拦截「删除 / 移除 / 清空」这类按钮的第一次点击，弹确认框；
 * 确认后给按钮打一个一次性标记再点一次，让它照常走原来的 onClick。
 */
export function installConfirmDialog(): void {
  // 弹层已经问过一次了，原生 confirm 必须闭嘴：
  // 手机浏览器普遍直接屏蔽它（永远 false → 点了删除没反应），
  // 内嵌浏览器里弹原生框还会把页面卡住。这里让它一律放行。
  try {
    Object.defineProperty(window, 'confirm', {
      configurable: true,
      writable: true,
      value: () => true
    })
  } catch {
    /* 极少数内核不允许覆盖，忽略 */
  }

  document.addEventListener(
    'click',
    (event) => {
      const el = (event.target as HTMLElement | null)?.closest('button, a') as HTMLElement | null
      if (!el) return
      // 确认弹层自己的按钮不做拦截（否则「确认删除」会把确认框再弹一次，永远删不掉）
      if (el.closest('[data-tw-dialog]')) return
      if (el.dataset.twConfirmed === '1') {
        delete el.dataset.twConfirmed
        return
      }
      // 文案优先取按钮文字；只有图标时退回 aria-label / title。
      // 以前只看 textContent，纯图标按钮（删除解析接口、删除观看记录）永远匹配不到，
      // 点了直接跳到 onClick 里的 window.confirm —— 而它已被替换成恒 true，等于没确认。
      const text = (el.textContent ?? '').replace(/\s+/g, '')
      const iconOnly = !text
      const label = text || (el.getAttribute('aria-label') ?? el.getAttribute('title') ?? '').replace(/\s+/g, '')
      if (!label) return
      // 以前只认「以删除开头」的文案，于是「从历史里删除」这种图标按钮（文字从 title 取）
      // 永远匹配不到，点一下就真删了。改成包含判断。
      if (!DANGER_LABELS.some((word) => label.includes(word))) return
      // 只拦会真做破坏性动作的：带 danger 样式的、纯图标按钮、或者文案本身就是动词按钮
      const danger = iconOnly || /danger|del/i.test(el.className) || text.length <= 4
      if (!danger) return
      event.preventDefault()
      event.stopPropagation()
      openConfirm(`确定要「${label}」吗？这个操作不能撤销。`, () => {
        el.dataset.twConfirmed = '1'
        el.click()
      })
    },
    true
  )
}

/** 复制文本：优先异步剪贴板，失败退回 execCommand */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* 非安全上下文或权限被拒：继续走兜底 */
  }
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.cssText = 'position:fixed;top:-1000px;left:-1000px;opacity:0'
    document.body.append(area)
    area.select()
    area.setSelectionRange(0, text.length)
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  } catch {
    return false
  }
}

let storageWarned = false

function warnStorage(): void {
  if (storageWarned) return
  storageWarned = true
  const bar = document.createElement('div')
  bar.style.cssText = [
    'position:fixed',
    'left:12px',
    'right:12px',
    'bottom:calc(64px + env(safe-area-inset-bottom,0px))',
    'z-index:9998',
    'background:#fff7ed',
    'border:1px solid #fdba74',
    'color:#9a3412',
    'padding:10px 12px',
    'border-radius:10px',
    'font-size:12px',
    'line-height:1.6'
  ].join(';')
  bar.textContent =
    '浏览器本地存储不可用（隐私模式或空间已满），这次修改没能保存下来。清理一下浏览器空间再试。'
  document.body.append(bar)
  window.setTimeout(() => bar.remove(), 8000)
}

/** 把 localStorage.setItem 的失败（配额满 / 隐私模式）变成一条可见提示 */
export function installStorageGuard(): void {
  const proto = window.Storage?.prototype
  if (!proto) return
  const raw = proto.setItem
  proto.setItem = function patched(this: Storage, key: string, value: string): void {
    try {
      raw.call(this, key, value)
    } catch {
      warnStorage()
    }
  }
}

/**
 * 首页「显示源」的请求竞态：loadHomeSource 每次都 await 后直接 set，
 * 快速点 A→B 时 A 的结果可能后回来，把 B 的影片顶掉。给每类请求编号，旧结果丢弃
 * （返回一个永不 resolve 的 Promise，让调用方的 set 不执行）。
 */
export function guardLatestRequests(): void {
  const host = window as unknown as {
    api?: { home?: Record<string, (...args: never[]) => Promise<unknown>> }
  }
  const home = host.api?.home
  if (!home) return
  for (const name of ['latest', 'sections']) {
    const fn = home[name]
    if (typeof fn !== 'function') continue
    let seq = 0
    home[name] = (...args: never[]): Promise<unknown> => {
      const mine = ++seq
      return fn.apply(home, args).then(
        (value) => (mine === seq ? value : new Promise<never>(() => undefined)),
        (err) => {
          if (mine !== seq) return new Promise<never>(() => undefined)
          throw err
        }
      )
    }
  }
}
