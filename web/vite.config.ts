import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 网页版的构建配置。
 *
 * 与桌面端那份（electron.vite.config.ts）最大的差别：
 *  - 只有一个渲染目标，没有 main / preload 两个进程；
 *  - `base` 用相对路径，同一个 dist 既能跑在 GitHub Pages 的 `/<仓库名>/`
 *    子路径下，也能直接丢到任意静态服务器根目录。
 *
 * 后端地址在构建时通过 VITE_ENGINE_URL 注入；没注入时前端还可以用
 * 「?engine=后端地址」打开一次来设置（存在 localStorage，见 api/webApi.ts）。
 */
const here = fileURLToPath(new URL('.', import.meta.url))

/**
 * 生产构建把 CSP 的 script-src 收紧到 `'self'`：入口页已没有内联脚本
 * （主题初始化与资源重试都在 public/ 下的独立文件里）。开发模式保留
 * unsafe-inline，否则 Vite 注入的 HMR 预置脚本会被拦掉。
 */
const strictCsp = () => ({
  name: 'strict-csp',
  apply: 'build' as const,
  transformIndexHtml(html: string): string {
    const out = html.replace("script-src 'self' 'unsafe-inline' 'unsafe-eval'", "script-src 'self'")
    // 替换是靠字符串匹配的，源文件那行一旦改过就会静默失效，这里直接拦住
    const directive = /script-src[^;"]*/.exec(out)?.[0] ?? ''
    if (!/script-src 'self'/.test(directive) || /unsafe-inline|unsafe-eval/.test(directive)) {
      throw new Error(
        `生产 CSP 收紧失败：script-src 为「${directive}」，请检查 web/index.html 里的 CSP 配置`
      )
    }
    return out
  }
})

export default defineConfig(({ mode }) => ({
  // 版本号从 web/package.json 读出来注入，页面上的 v1.0.0 才不是写死的常量
  define: {
    __APP_VERSION__: JSON.stringify(
      JSON.parse(readFileSync(resolve(here, 'package.json'), 'utf8')).version
    )
  },
  base: './',
  root: here,
  resolve: {
    alias: {
      '@': resolve(here, 'src'),
      '@shared': resolve(here, '../shared')
    }
  },
  plugins: [react(), strictCsp()],
  build: {
    outDir: resolve(here, 'dist'),
    emptyOutDir: true,
    sourcemap: mode !== 'production',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          const normalized = id.replace(/\\/g, '/')
          // hls.js 不放进任何共享块：它在 playM3u8 里按需动态 import，
          // 这里返回 undefined 让 Rollup 单独切出异步 chunk，只有播 m3u8 时才下载
          if (normalized.includes('/hls.js/')) return undefined
          if (normalized.includes('/artplayer/')) return 'player-libs'
          return 'vendor'
        }
      }
    }
  },
  server: {
    port: 5173,
    host: '127.0.0.1'
  }
}))
