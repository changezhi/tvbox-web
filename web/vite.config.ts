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

export default defineConfig(({ mode }) => ({
  base: './',
  root: here,
  resolve: {
    alias: {
      '@': resolve(here, 'src'),
      '@shared': resolve(here, '../shared')
    }
  },
  plugins: [react()],
  build: {
    outDir: resolve(here, 'dist'),
    emptyOutDir: true,
    sourcemap: mode !== 'production',
    chunkSizeWarningLimit: 1200
  },
  server: {
    port: 5173,
    host: '127.0.0.1'
  }
}))
