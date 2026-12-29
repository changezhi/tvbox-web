# TVBox Web

[TVBox Desktop](https://github.com/hgtuj5688/tvbox-desktop) 的**网页版**：纯白极简的影视聚合界面，原样搬到浏览器里跑。

前端是静态站点（托管在 GitHub Pages），抓取逻辑跑在服务端做代理与解析。
没有桌面客户端，没有安装包，打开一个网址就能用。

**当前线上**

| | 地址 |
|---|---|
| 前端 | https://twm228111.github.io/tvbox-web/ |
| 后端（抓取引擎） | https://tvbox-engine.netlify.app/api/health |

后端地址已编进前端产物（`VITE_ENGINE_URL`），打开站点无需带任何参数。

---

## 为什么要一个后端

这不是"多此一举"。上游是 Electron 应用，渲染层的每一个功能都是通过
`window.api` → `ipcRenderer.invoke` 打到主进程去执行的：

- `src/preload/index.ts` 用 `contextBridge` 把 api 挂到 window 上；
- 22 个业务模块（http / cms / config / search / detail / category / live / parse / library / store …）全在主进程；
- 苹果CMS 采集站**不发** `Access-Control-Allow-Origin`，浏览器直连 `api.php/provide/vod` 会被 CORS 拦死。

所以纯静态托管的结果是白屏，或者一个什么都搜不出来的空壳。这个仓库的做法是：

```
浏览器 (GitHub Pages 静态站点)
      │  window.api 的浏览器实现（形状与桌面端完全一致）
      ▼
服务端抓取引擎（无状态：CORS 代理 + 苹果CMS 解析 + 编码嗅探）
      │
      ▼
各采集站 api.php/provide/vod
```

引擎是一段标准的 `fetch(Request) -> Response` 处理器，可以跑在 Cloudflare Workers，
也可以跑在 Netlify Functions —— 两种 runtime 用的是同一份源码，本仓库两个都留了。

关键点：渲染层代码**几乎没改**。只新增了一个 `window.api` 的浏览器实现，
6 个直接碰 `window.api` 的文件（`store/useApp.ts` 等，共 53 处调用）一行不用动。

## 数据存在哪

Worker 是**完全无状态**的：不读写 KV、不连 D1、不记录任何请求。
订阅源、影视源、收藏、观看历史、设置全部保存在浏览器的 `localStorage` 里，
换设备不会同步，清站点数据就会丢——和"本地应用"的语义一致。

## 已实现

| 功能 | 状态 |
|---|---|
| 配置源增删改、同步、内置订阅 | ✅ |
| 影视源列表、启停、连通性测试 | ✅ |
| 多站点并发聚合搜索（逐站回报、单站失败隔离、可取消） | ✅ |
| 同名影片跨源合并、换源 | ✅ |
| 详情页、多线路剧集拆分、选集 | ✅ |
| 内嵌播放（ArtPlayer + hls.js，m3u8 直连播放） | ✅ |
| 首页内容位（最近更新 / 分类推荐） | ✅ |
| 收藏、观看历史、断点继续 | ✅ |
| 设置（并发数、超时、UA、主题色） | ✅ |
| 分类浏览（大类/子分类、默认落首个子分类、「全部」逐站先到先渲染） | ✅ |
| 电视直播（m3u/txt 解析、分组去重、线路体检） | ✅ |

首版明确不做的（会给出友好提示，不是静默失败）：

- **AI 剧情总结**：需要服务端拉流抽帧，Worker 上跑不了；
- **网页规则站**（`type: 1`）：依赖 HTML 解析，首版只支持苹果CMS 采集接口。

## 本地跑起来

需要 Node 18+。不需要 Cloudflare 账号。

```bash
# 1. 起本地后端（把 Worker 代码直接跑在 Node 上，端口 8787）
node scripts/dev-server.mjs

# 2. 另开一个终端，起前端
cd web && npm install && npm run dev
```

然后打开 `http://127.0.0.1:5173/?engine=http://127.0.0.1:8787`。
`?engine=` 参数会记住后端地址（存在 localStorage），只需要带一次。

后端冒烟测试（会真的去打采集站）：

```bash
node scripts/smoke.mjs --live
```

## 部署

前端和后端是分开的两件事：前端是纯静态站点（GitHub Pages），后端是一个抓取代理。
**两者都上线，站点才完整**——只上静态站点时页面会明确提示"后端地址未配置"。

### 前端（GitHub Pages）

已经用"分支发布"的方式配置好了，构建产物放在 `docs/`：

```bash
node scripts/build-docs.mjs                          # 产物同步到 docs/（默认编入 https://tvbox-engine.netlify.app）
node scripts/build-docs.mjs --engine https://你的后端地址   # 换成指定的后端地址
node scripts/build-docs.mjs --no-engine              # 明确不带后端地址
node scripts/push-to-github.mjs --owner <你> --repo <仓库名>  # 没有本地 git 时用它推
```

然后仓库 **Settings → Pages → Source** 里选 `Deploy from a branch`、`main` / `/docs`，
push 之后会自动重新发布。

> 仓库里还留了一份 `.github/workflows/pages.yml`（用 Actions 构建）。它需要额外的
> `workflow` 授权才能推送工作流文件，个人账号下更省事的做法就是上面的 `docs/` 路线；
> 你如果偏好 Actions，把那个文件推到 `main`、再把 Pages 的 Source 换成 GitHub Actions
> 即可，两条路产物一致。

### 后端（任选一个，代码是同一份）

抓取引擎是一个标准的 `fetch(Request) -> Response` 处理器，所以能跑在多种 runtime 上。

**A. Cloudflare Workers（主选）**

```bash
cd worker
npm install
npx wrangler login       # 或用 CLOUDFLARE_API_TOKEN 环境变量免登录
npx wrangler deploy
```

得到一个 `https://tvbox-web-engine.<子域>.workers.dev`，打开 `/api/health` 应看到 `{"ok":true,...}`。

**B. Netlify Functions（当前线上用的就是这个）**

仓库里已内置 `netlify.toml` 和预打包好的 `netlify/functions/api.mjs`：

```bash
node scripts/build-netlify-fn.mjs     # 改过 worker 源码后重新打包
npx netlify-cli deploy --prod --dir docs --functions netlify/functions
```

两个要留意的坑，都踩过：

- **新站点默认开着 SSO**。部署完 `/api/health` 会返回 401 并跳 `app.netlify.com/edge-access`，
  要在站点设置里关掉访问控制，或者 `PATCH /api/v1/sites/{id}` 传 `{"sso_login": false}`。
- **`/api/*` 的转发靠 `netlify.toml` 里的 redirect**，函数是 Functions v2（直接收发 `Request`/`Response`），
  所以 `worker/src/index.ts` 一行都不用改。

### 让前端知道后端在哪

两条等价的路，任选：

1. **构建时注入**（`build-docs.mjs` 默认就是 `https://tvbox-engine.netlify.app`）：需要换地址时用 `node scripts/build-docs.mjs --engine https://你的后端地址`；
2. **运行时带一次参数**：用 `https://<你的用户名>.github.io/<仓库名>/?engine=https://你的后端地址` 打开一次，地址会存进 localStorage。

### 验收

```bash
node scripts/smoke.mjs --live --base https://tvbox-engine.netlify.app
```

会真的去打 5 个采集站，覆盖健康检查、参数校验、CORS 预检、站点连通性、聚合搜索、
详情与线路拆分、最近更新、分类推荐，共 9 项断言。

## 性能（为什么第一次会觉得慢）

后端跑在 Netlify Functions，免费套餐把函数区域锁在 **us-east-2（美国俄亥俄）**，
`PATCH /sites/{id}` 改 `functions_region` 会直接返回 422 `You cannot edit functions regions`。
所以一次请求的链路是：上海 → 俄亥俄 → 国内采集站 → 俄亥俄 → 上海。

实测（家宽，2026-11）：

| 场景 | 改造前 | 改造后 |
|---|---|---|
| 首屏 5 行内容位 | 5 个请求，最后一行为 1.4–3.7 s | 1 个请求，**0.85–1.2 s**（冷启动首次约 3 s） |
| 单站列表 `/api/list` | ~1.0 s | ~0.86 s |
| 五个站并行搜索 | ~3.4 s | ~3.4 s（保持逐站回报进度，不做合并） |
| 静态资源（GitHub Pages） | — | 首页 DCL 472 ms，1.1 MB JS 约 1.4 s |

首屏之所以能快 3 倍，是因为新增了 `POST /api/home`：把「一行一个请求」改成一次批量，
服务端内部并行拉取，前端只付一次往返；批量里某行失败仍会退回单行重试（保留重试 + 18 秒硬时限）。

已尝试但放弃：把同一份引擎改跑 **Netlify Edge Function**（离访问者更近的节点）。
`netlify-cli` 上传 edge function 时在本机会连续卡在 `state=new` 不动，
而纯 functions 部署几十秒就过，所以维持 Functions 方案。
如果之后拿到 Cloudflare 账号，`worker/` 那套可以直接 `wrangler deploy`，延迟会明显好于此。

## 目录结构

```
shared/           桌面端与网页版共用的纯逻辑（类型、苹果CMS 采集、配置归一化）
worker/           Cloudflare Worker：路由 + 抓取引擎 + Workers 版网络层
web/              前端：上游渲染层原样搬运 + 浏览器版 window.api
netlify/          Netlify Function 入口（预打包成自包含的 api.mjs）
docs/             前端构建产物，GitHub Pages 直接从 main 分支的这个目录发布
scripts/          本地后端、冒烟测试、构建产物、推送 GitHub
```

`_upstream/`（如果本地存在）是上游源码归档，只作参考，不参与构建、不入库。

## 免责声明

本项目只提供"把一个公开的采集接口地址填进输入框然后显示结果"的能力，
不内置、不托管、不分发任何影视内容，也不破解任何付费资源。
搜索结果与播放地址均来自第三方采集站，可用性与合法性由该第三方负责。
请自行确认所在地法律与站点条款，仅用于学习与技术研究。

## 许可

上游 [hgtuj5688/tvbox-desktop](https://github.com/hgtuj5688/tvbox-desktop) 为 MIT，
本项目沿用 MIT，见 [LICENSE](LICENSE)。
