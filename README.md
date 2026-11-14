# TVBox Web

[TVBox Desktop](https://github.com/hgtuj5688/tvbox-desktop) 的**网页版**：纯白极简的影视聚合界面，原样搬到浏览器里跑。

前端是静态站点（托管在 GitHub Pages），抓取逻辑跑在 Cloudflare Workers 上做代理与解析。
没有桌面客户端，没有安装包，打开一个网址就能用。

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
Cloudflare Worker（无状态抓取引擎：CORS 代理 + 苹果CMS 解析 + 编码嗅探）
      │
      ▼
各采集站 api.php/provide/vod
```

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

首版明确不做的（会给出友好提示，不是静默失败）：

- **分类浏览**：接口已就绪（后端 `/api/list` 支持 `typeId` 翻页），页面入口暂未接；
- **电视直播**：m3u/txt 直播源解析暂未移植；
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

### 第一步：部署后端 Worker

```bash
cd worker
npm install
npx wrangler login      # 浏览器授权，需要一个免费 Cloudflare 账号（不需要信用卡）
npx wrangler deploy
```

部署完会得到一个地址，形如 `https://tvbox-web-engine.<你的子域>.workers.dev`。
打开 `<该地址>/api/health` 应该看到 `{"ok":true,...}`。

### 第二步：部署前端 Pages

1. 把代码推到 GitHub 仓库的 `main` 分支；
2. 仓库 **Settings → Pages → Source** 选 **GitHub Actions**；
3. 仓库 **Settings → Secrets and variables → Actions → Variables** 新建
   `VITE_ENGINE_URL`，值填第一步拿到的 Worker 地址；
4. 之后每次 push，`.github/workflows/pages.yml` 会自动构建并发布。

### 第三步：告诉前端后端在哪

构建时注入了 `VITE_ENGINE_URL` 就不用手动设。换后端、或者想用自己的后端时，
用带参数的地址打开一次即可：

```
https://<你的用户名>.github.io/<仓库名>/?engine=https://你的后端地址
```

## 目录结构

```
shared/           桌面端与网页版共用的纯逻辑（类型、苹果CMS 采集、配置归一化）
worker/           Cloudflare Worker：路由 + 抓取引擎 + Workers 版网络层
web/              前端：上游渲染层原样搬运 + 浏览器版 window.api
scripts/          本地后端、冒烟测试
.github/          Pages 自动部署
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
