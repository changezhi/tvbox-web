/**
 * 构建前端并把产物同步到 docs/（GitHub Pages 就是从 main 分支的 docs/ 发布）。
 *
 *   node scripts/build-docs.mjs                      # 默认编入线上后端地址
 *   node scripts/build-docs.mjs --engine https://x   # 换成指定的后端地址
 *   node scripts/build-docs.mjs --no-engine          # 明确不带后端地址
 *
 * 为什么不用 GitHub Actions 构建：仓库属于个人账号，Actions 需要额外授权才能
 * 写工作流文件；docs/ 发布这条路更短，构建在本地做，产物直接进仓库，
 * Pages 一 push 就重新发布，少一层依赖。想改回 Actions 版见 README。
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const DEFAULT_ENGINE = 'https://tvbox-engine.netlify.app'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')

const argv = process.argv.slice(2)
const engineIndex = argv.indexOf('--engine')
const noEngine = argv.includes('--no-engine')
const engine = noEngine
  ? ''
  : engineIndex >= 0
    ? (argv[engineIndex + 1] ?? '')
    : (process.env.VITE_ENGINE_URL || DEFAULT_ENGINE)

console.log(`构建前端${engine ? `（后端地址 = ${engine}）` : '（未指定后端地址）'}`)
// Windows 上直接 spawn npm.cmd 会 EINVAL（Node 22 不允许无 shell 启动 .cmd），所以走 shell
execFileSync('npm', ['run', 'build'], {
  cwd: resolve(root, 'web'),
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, ...(engine ? { VITE_ENGINE_URL: engine } : {}) }
})

const dist = resolve(root, 'web/dist')
const docs = resolve(root, 'docs')
if (existsSync(docs)) rmSync(docs, { recursive: true, force: true })
mkdirSync(docs, { recursive: true })

function copyDir(from, to) {
  mkdirSync(to, { recursive: true })
  for (const name of readdirSync(from)) {
    const src = join(from, name)
    const dst = join(to, name)
    if (statSync(src).isDirectory()) copyDir(src, dst)
    else copyFileSync(src, dst)
  }
}
copyDir(dist, docs)

// 上线守卫：入口页不能再引用任何运行时补丁脚本，否则说明源码又漂移了
const html = readFileSync(join(docs, 'index.html'), 'utf8')
const stalePatch = /(?:category-patch|live-patch|category-order|category-default|category-meta-hide|hide-live-tab|scroll-restore)\.js/.exec(html)
if (stalePatch) {
  throw new Error(`docs/index.html 仍引用了运行时补丁 ${stalePatch[0]}，请把补丁逻辑迁回源码后再发布`)
}

// 后端地址守卫：明明指定了后端地址，产物里却找不到，说明构建没有注入成功
if (engine) {
  const assetDir = join(docs, 'assets')
  const found = readdirSync(assetDir)
    .filter((name) => name.endsWith('.js'))
    .some((name) => readFileSync(join(assetDir, name), 'utf8').includes(engine))
  if (!found) {
    throw new Error(`产物中没有找到后端地址 ${engine}，请检查 VITE_ENGINE_URL 是否注入成功`)
  }
}

// 额外产物：把 tvbox.org 官方配置转成网页版能吃的形式（拉不到就跳过，不影响构建）
await import('./build-official-config.mjs')

console.log(`产物已同步到 docs/（${readdirSync(docs).join(', ')}）`)
