/**
 * React 19 的 @types/react 不再向全局注入 JSX 命名空间，
 * 而本项目的组件沿用了 `JSX.Element` 这种写法，这里把它补回来，
 * 避免每个文件都要 import type { JSX } from 'react'。
 */
import type { JSX as ReactJSX } from 'react'
import type { DesktopApi } from './api/types'

declare global {
  namespace JSX {
    type Element = ReactJSX.Element
    type ElementType = ReactJSX.ElementType
    interface ElementClass extends ReactJSX.ElementClass {}
    interface ElementAttributesProperty extends ReactJSX.ElementAttributesProperty {}
    interface ElementChildrenAttribute extends ReactJSX.ElementChildrenAttribute {}
    interface IntrinsicAttributes extends ReactJSX.IntrinsicAttributes {}
    interface IntrinsicClassAttributes<T> extends ReactJSX.IntrinsicClassAttributes<T> {}
    interface IntrinsicElements extends ReactJSX.IntrinsicElements {}
  }

  interface Window {
    /** 桌面端由 preload 的 contextBridge 注入，网页版由 api/webApi.ts 挂上 */
    api: DesktopApi
    /** 允许在 index.html 里预置后端地址，方便不改构建产物就切换环境 */
    __TVBOX_ENGINE__?: string
  }

  /** 由 vite.config.ts 的 define 注入 */
  const __APP_VERSION__: string

  interface ImportMetaEnv {
    readonly VITE_ENGINE_URL?: string
  }

  interface ImportMeta {
    readonly env: ImportMetaEnv
  }
}

export {}
