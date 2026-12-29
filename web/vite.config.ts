import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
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
    return html.replace("script-src 'self' 'unsafe-inline' 'unsafe-eval'", "script-src 'self'")
  }
})

export default defineConfig(({ mode }) => ({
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
          if (normalized.includes('/artplayer/') || normalized.includes('/hls.js/')) return 'player-libs'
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
