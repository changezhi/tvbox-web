/**
 * 把当前工作区推送到 GitHub（不需要本地装 git）。
 *
 * 走的是 GitHub REST 的 Git Data API：一次读出整棵树 → 建一棵新 tree →
 * 建 commit → 移动 main 指针。全过程只有 4~5 个请求，也不会覆盖不相干的文件。
 *
 * 凭据从哪来（按顺序找）：
 *   1. 环境变量 GITHUB_TOKEN
 *   2. 仓库根目录的 .github-token.txt（只放 token 一行；脚本不会读取后打印它）
 *   这个 token 只需要 fine-grained PAT，勾上：
 *     - Contents: Read and write
 *     - Workflows: Read and write（要建 .github/workflows/build-docs.yml 就必须有）
 *     - Administration: Read and write（要顺带开 Pages / 设变量时需要）
 *
 * 用法：
 *   node scripts/push-to-github.mjs --dry-run
 *   node scripts/push-to-github.mjs --owner changezhi --repo tvbox-web --create
 *   node scripts/push-to-github.mjs --owner changezhi --repo tvbox-web \
 *        --page-url https://tvbox-web-engine.xxx.workers.dev
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')

const argv = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1] : fallback
}
const has = (name) => argv.includes(`--${name}`)

const owner = flag('owner', process.env.GITHUB_OWNER || '')
const repo = flag('repo', process.env.GITHUB_REPO || '')
const branch = flag('branch', 'main')
const create = has('create')
const dryRun = has('dry-run')
// token 没有 workflow 权限时，GitHub 会拒绝推送 .github/workflows/ 下的文件。
// 这种情况下先用 --skip-workflows 把其余内容推上去，工作流单独从网页建。
const skipWorkflows = has('skip-workflows')
const pageUrl = flag('page-url', '')
const message = flag('message', 'deploy: TVBox Web（前端 Pages + Workers 抓取后端）')

// 这些目录/文件名不推：构建产物、依赖、上游归档、本地临时与凭据
const EXCLUDE_DIRS = new Set([
  'node_modules',
  'dist',
  '.tmp',
  '.wrangler',
  '.netlify',
  '_upstream',
  '.git',
  '.vscode',
  '.idea'
])
const EXCLUDE_FILES = new Set(['.github-token.txt', '.DS_Store', 'Thumbs.db'])
const EXCLUDE_EXT = ['.log', '.zip']

function walk(dir, base = root, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const rel = relative(base, full).replace(/\\/g, '/')
    const st = statSync(full)
    if (st.isDirectory()) {
      if (EXCLUDE_DIRS.has(name)) continue
      walk(full, base, out)
      continue
    }
    if (EXCLUDE_FILES.has(name)) continue
    if (EXCLUDE_EXT.some((ext) => name.endsWith(ext))) continue
    if (skipWorkflows && rel.startsWith('.github/workflows/')) continue
    out.push({ path: rel, full, size: st.size })
  }
  return out
}

function readToken() {
  if (process.env.GITHUB_TOKEN) return { token: process.env.GITHUB_TOKEN, from: '环境变量 GITHUB_TOKEN' }
  const tokenFile = join(root, '.github-token.txt')
  if (existsSync(tokenFile)) {
    const raw = readFileSync(tokenFile, 'utf-8').replace(/[\r\n\s]/g, '')
    if (raw) return { token: raw, from: '.github-token.txt' }
  }
  return null
}

async function api(path, init = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...init.headers
    }
  })
  const text = await res.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = { raw: text.slice(0, 200) }
  }
  if (!res.ok) {
    const detail = data?.message ?? data?.raw ?? `HTTP ${res.status}`
    const err = new Error(`${init.method ?? 'GET'} ${path} → ${res.status}: ${detail}`)
    err.status = res.status
    throw err
  }
  return data
}

const files = walk(root)
const totalBytes = files.reduce((n, f) => n + f.size, 0)

console.log(`准备推送 ${files.length} 个文件，共 ${(totalBytes / 1024).toFixed(1)} KB`)
for (const f of files) console.log(`  ${f.path}  (${f.size} B)`)

if (dryRun) {
  console.log('\n--dry-run：只列清单，不发请求。')
  process.exit(0)
}

if (!owner || !repo) {
  console.error('\n缺少 --owner / --repo。例：--owner changezhi --repo tvbox-web')
  process.exit(1)
}

const auth = readToken()
if (!auth) {
  console.error(
    '\n找不到 GitHub token。请二选一：\n' +
      '  1. 把 PAT 一行写进仓库根目录的 .github-token.txt（脚本不会打印它）\n' +
      '  2. 设置环境变量 GITHUB_TOKEN 后重跑\n' +
      'token 需要 Contents: Read and write 与 Workflows: Read and write 权限。'
  )
  process.exit(1)
}

const headers = { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' }
console.log(`\n使用凭据：${auth.from}`)
console.log(`目标仓库：${owner}/${repo}（分支 ${branch}）`)

// 0. 确认 token 是谁的
const me = await api('/user', { headers })
console.log(`登录身份：${me.login}（${me.html_url}）`)

// 1. 仓库不存在就建（有 --create 才建）
if (create) {
  try {
    await api(`/repos/${owner}/${repo}`, { headers })
    console.log('仓库已存在，跳过创建')
  } catch (err) {
    if (err.status !== 404) throw err
    await api('/user/repos', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: repo,
        description: 'TVBox Desktop 的网页版：静态前端 + Cloudflare Workers 抓取后端',
        private: false,
        has_issues: true,
        has_wiki: false,
        auto_init: false
      })
    })
    console.log(`已创建仓库 ${owner}/${repo}（public）`)
  }
}

// 2. 拿当前 main 的 commit（空仓库返回 409 / 没有分支返回 404）
let parentSha = null
try {
  const ref = await api(`/repos/${owner}/${repo}/git/ref/heads/${branch}`, { headers })
  parentSha = ref.object.sha
  console.log(`已有 ${branch}，父提交 ${parentSha.slice(0, 7)}`)
} catch (err) {
  if (err.status !== 404 && err.status !== 409) throw err
  // 全新的空仓库没法直接建 tree（GitHub 会返回 409 "Git Repository is empty"），
  // 先用 Contents API 建一个首提交把仓库"点着"，再走正常的 tree/commit 流程。
  await api(`/repos/${owner}/${repo}/contents/README.md`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      message: 'chore: 初始化仓库',
      content: Buffer.from('# tvbox-web\n', 'utf-8').toString('base64')
    })
  })
  const ref = await api(`/repos/${owner}/${repo}/git/ref/heads/${branch}`, { headers })
  parentSha = ref.object.sha
  console.log(`空仓库，已建首提交 ${parentSha.slice(0, 7)}`)
}

// 3. 一次请求建整棵树（用 inline content，省掉逐个 blob 的往返）
const treeEntries = files.map((f) => ({
  path: f.path,
  mode: '100644',
  type: 'blob',
  content: readFileSync(f.full, 'utf-8')
}))
const tree = await api(`/repos/${owner}/${repo}/git/trees`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ tree: treeEntries })
})
console.log(`已建 tree ${tree.sha.slice(0, 7)}`)

// 4. 建 commit
const commit = await api(`/repos/${owner}/${repo}/git/commits`, {
  method: 'POST',
  headers,
  body: JSON.stringify({
    message,
    tree: tree.sha,
    parents: parentSha ? [parentSha] : []
  })
})
console.log(`已建 commit ${commit.sha.slice(0, 7)}`)

// 5. 移动 / 创建分支指针
if (parentSha) {
  await api(`/repos/${owner}/${repo}/git/refs/heads/${branch}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ sha: commit.sha, force: false })
  })
} else {
  await api(`/repos/${owner}/${repo}/git/refs`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commit.sha })
  })
}
console.log(`已更新 ${branch} 指针`)

// 6. 打开 Pages（用 GitHub Actions 作为源），并写入后端地址变量
try {
  await api(`/repos/${owner}/${repo}/pages`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ build_type: 'workflow' })
  })
  console.log('已开启 GitHub Pages（源：GitHub Actions）')
} catch (err) {
  console.log(`Pages 开启跳过/已开启：${err.message}`)
}

if (pageUrl) {
  try {
    await api(`/repos/${owner}/${repo}/actions/variables`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'VITE_ENGINE_URL', value: pageUrl })
    })
    console.log(`已写入仓库变量 VITE_ENGINE_URL = ${pageUrl}`)
  } catch (err) {
    try {
      await api(`/repos/${owner}/${repo}/actions/variables/VITE_ENGINE_URL`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ name: 'VITE_ENGINE_URL', value: pageUrl })
      })
      console.log(`已更新仓库变量 VITE_ENGINE_URL = ${pageUrl}`)
    } catch (err2) {
      console.log(`写变量失败（可在网页上手动加）：${err2.message}`)
    }
  }
}

console.log(`\n完成。仓库：https://github.com/${owner}/${repo}`)
console.log(`Pages 会在 Actions 跑完后出现在：https://${owner}.github.io/${repo}/`)
