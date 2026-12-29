import type {
  AiFrame,
  AiSummaryInput,
  AiSummaryResult,
  AppInfo,
  AppSettings,
  CategoryBucket,
  CategoryPage,
  ConfigSource,
  FavoriteItem,
  HistoryGroup,
  HistoryItem,
  HomeSection,
  LibrarySnapshot,
  LiveHealth,
  LiveResolved,
  LiveResult,
  ParseInfo,
  ParseResult,
  ParseTestResult,
  PlayerInfo,
  SearchOptions,
  SearchProgress,
  SearchResponse,
  Site,
  SiteSearchResult,
  SourcePresetInfo,
  TestResult,
  Vod,
  VodDetail
} from '@shared/types'

/**
 * 浏览器端的 `window.api`。
 *
 * 形状与桌面端 `src/preload/index.ts` 里通过 contextBridge 暴露的 api 完全一致，
 * 这样上游那份渲染层代码一行都不用改（页面里全都在调 `window.api.xxx`）。
 * 差别只在实现：桌面端走 IPC 到主进程，网页版走 HTTP 到一个无状态抓取后端，
 * 而本地状态（订阅、收藏、历史、设置）落在浏览器的 localStorage 里。
 */
export interface DesktopApi {
  info: () => Promise<AppInfo>
  openExternal: (url: string) => Promise<void>
  settings: {
    get: () => Promise<AppSettings>
    set: (patch: Partial<AppSettings>) => Promise<AppSettings>
  }
  sources: {
    list: () => Promise<ConfigSource[]>
    add: (input: { name?: string; url: string; kind?: 'url' | 'file' }) => Promise<ConfigSource>
    update: (
      id: string,
      patch: Partial<Pick<ConfigSource, 'name' | 'url' | 'enabled'>>
    ) => Promise<ConfigSource>
    remove: (id: string) => Promise<void>
    sync: (id: string) => Promise<ConfigSource>
    syncAll: () => Promise<ConfigSource[]>
    pickFile: () => Promise<string | null>
    presets: () => Promise<SourcePresetInfo[]>
    addPreset: (id: string) => Promise<ConfigSource>
  }
  sites: {
    list: () => Promise<Site[]>
    setEnabled: (key: string, enabled: boolean) => Promise<void>
    setAllEnabled: (keys: string[], enabled: boolean) => Promise<void>
    test: (key: string) => Promise<TestResult>
  }
  search: {
    run: (wd: string, options?: SearchOptions) => Promise<SearchResponse>
    cancel: () => Promise<void>
    onProgress: (cb: (progress: SearchProgress) => void) => () => void
  }
  detail: {
    get: (siteKey: string, vodId: string) => Promise<VodDetail>
  }
  category: {
    list: () => Promise<CategoryBucket[]>
    browse: (
      bucket: string,
      sub?: string,
      page?: number,
      options?: { onResult?: (result: SiteSearchResult) => void; signal?: AbortSignal }
    ) => Promise<CategoryPage>
  }
  home: {
    sections: (force?: boolean) => Promise<HomeSection[]>
    latest: (siteKey: string) => Promise<Vod[]>
  }
  live: {
    load: (force?: boolean) => Promise<LiveResult>
    resolve: (url: string) => Promise<LiveResolved>
    health: () => Promise<Record<string, LiveHealth>>
    probe: (
      urls: string[],
      options?: { timeout?: number; force?: boolean }
    ) => Promise<Record<string, LiveHealth>>
    clearHealth: () => Promise<Record<string, LiveHealth>>
  }
  library: {
    get: () => Promise<LibrarySnapshot>
    toggleFavorite: (input: Omit<FavoriteItem, 'addedAt'>) => Promise<{ favorited: boolean }>
    removeFavorite: (key: string) => Promise<void>
    clearFavorites: () => Promise<void>
    record: (input: Omit<HistoryItem, 'updatedAt'>) => Promise<void>
    removeHistory: (key: string) => Promise<void>
    clearHistory: () => Promise<void>
  }
  player: {
    detect: () => Promise<PlayerInfo[]>
    open: (url: string, title: string) => Promise<{ player: string; args: string[] }>
  }
  parse: {
    list: () => Promise<ParseInfo[]>
    resolve: (url: string, options?: { flag?: string; prefer?: string }) => Promise<ParseResult>
    test: (url: string, target?: string) => Promise<ParseTestResult>
    add: (input: {
      name?: string
      type?: number
      url: string
      flags?: string[]
    }) => Promise<ParseInfo[]>
    remove: (url: string) => Promise<ParseInfo[]>
    resetStats: () => Promise<ParseInfo[]>
  }
  ai: {
    summarize: (input: AiSummaryInput) => Promise<AiSummaryResult>
    summarizeVisual: (input: AiSummaryInput, frames: AiFrame[]) => Promise<AiSummaryResult>
  }
}
