/**
 * 手机上分享/转发过来的订阅地址，经常带着「至」「地址：」这类前缀，或者被包在
 * 引号、书名号里，末尾还挂着中文逗号句号。这样的字符串不以 http(s):// 开头，
 * 「添加订阅」就会把它当成本地文件 key，最后报出「本地配置文件已失效」，
 * 让人完全看不出是地址写坏了。
 *
 * 这里在输入框粘贴/失焦的时候，把里面真正的那段地址抠出来写回去——只动
 * 明确夹带了 http(s) 地址的输入，其它内容原样保留，不会误伤普通文本框。
 */
const URL_RE = /https?:\/\/[^\s"'“”‘’《》<>（）()【】[\]]+/i

/** 从可能被污染的文字里取出真正的地址；没有 http(s) 地址时原样返回 */
export function cleanAddress(raw: string): string {
  const match = URL_RE.exec(raw)
  if (!match) return raw
  // 正则已经把中文标点和括号排除在地址之外，这里只需再收一下尾部的常见标点
  return match[0].replace(/[。，、；：！？…·]+$/, '')
}

function setInputValue(input: HTMLInputElement, value: string): void {
  // React 受控组件要绕过它自己的 value setter 才能把新值同步回 state
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  if (!setter) return
  setter.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

function normalize(input: HTMLInputElement): void {
  const cleaned = cleanAddress(input.value)
  if (cleaned !== input.value) setInputValue(input, cleaned)
}

export function installAddressCleanup(): void {
  // 失焦时统一清洗一次：用户点「添加」之前，框里已经是干净地址
  document.addEventListener(
    'focusout',
    (event) => {
      if (event.target instanceof HTMLInputElement) normalize(event.target)
    },
    true
  )

  // 粘贴时立刻清洗，视觉上不会先出现一坨脏字符
  document.addEventListener(
    'paste',
    (event) => {
      if (!(event.target instanceof HTMLInputElement)) return
      const text = event.clipboardData?.getData('text') ?? ''
      if (!text.trim()) return
      const cleaned = cleanAddress(text.trim())
      if (cleaned === text.trim()) return
      const target = event.target
      // 只处理「空框粘贴」这一最常见的情况，框里有内容时留给失焦清洗
      if (target.value.trim()) return
      event.preventDefault()
      setInputValue(target, cleaned)
    },
    true
  )
}
