// worker/src/http.ts
var DEFAULT_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
function detectEncoding(bytes, contentType, forced) {
  if (forced) return forced;
  const fromHeader = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  if (fromHeader) return fromHeader.toLowerCase();
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
  const meta = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ?? /<\?xml[^>]+encoding=["']([\w-]+)["']/i.exec(head)?.[1];
  return meta ? meta.toLowerCase() : "utf-8";
}
function isPrivateHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return true;
  }
  if (host.includes(":")) {
    if (host === "::1" || host === "::") return true;
    if (/^fe[89ab]/.test(host) || /^f[cd]/.test(host) || /^ff/.test(host)) return true;
    if (host.startsWith("::ffff:")) return true;
    return false;
  }
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const nums = m.slice(1).map(Number);
  if (nums.some((n) => n > 255)) return true;
  const [a, b] = nums;
  return a === 0 || a === 10 || a === 127 || a === 100 && b >= 64 && b <= 127 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168 || a === 192 && b === 0 || a === 198 && (b === 18 || b === 19) || a >= 224;
}
function assertFetchableUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("\u4E0A\u6E38\u5730\u5740\u4E0D\u5408\u6CD5");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("\u53EA\u652F\u6301 http(s) \u5730\u5740");
  }
  if (isPrivateHost(parsed.hostname)) {
    throw new Error("\u5DF2\u62E6\u622A\u5185\u7F51 / \u672C\u673A\u5730\u5740");
  }
  return parsed;
}
async function request(url, options = {}) {
  assertFetchableUrl(url);
  const timeoutMs = (options.timeout ?? 20) * 1e3;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = {
      "User-Agent": DEFAULT_UA,
      Accept: "*/*",
      ...options.header ?? {}
    };
    const res = await fetch(url, {
      method: options.method ?? "GET",
      headers,
      body: options.body,
      redirect: "follow",
      signal: controller.signal
    });
    const buf = await res.arrayBuffer();
    const flatHeaders = {};
    res.headers.forEach((v, k) => {
      flatHeaders[k] = v;
    });
    if (!res.ok && !options.allowHttpError) {
      throw new Error(`HTTP ${res.status}`);
    }
    return {
      ok: res.ok,
      status: res.status,
      finalUrl: res.url || url,
      headers: flatHeaders,
      bytes: new Uint8Array(buf)
    };
  } catch (err) {
    const e = err;
    if (e.name === "AbortError") throw new Error(`\u8BF7\u6C42\u8D85\u65F6\uFF08${timeoutMs / 1e3}s\uFF09`);
    throw new Error(e.message || "\u7F51\u7EDC\u8BF7\u6C42\u5931\u8D25");
  } finally {
    clearTimeout(timer);
  }
}
function decodeResponse(res, forced) {
  const contentType = res.headers["content-type"] ?? "";
  const encoding = detectEncoding(res.bytes, contentType, forced);
  try {
    return new TextDecoder(encoding).decode(res.bytes);
  } catch {
    return new TextDecoder("utf-8").decode(res.bytes);
  }
}
async function fetchText(url, options = {}) {
  const res = await request(url, options);
  return decodeResponse(res, options.encoding);
}
function parseLooseJson(text) {
  const cleaned = text.replace(/^\uFEFF/, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
    throw new Error("\u8FD4\u56DE\u5185\u5BB9\u4E0D\u662F\u5408\u6CD5 JSON");
  }
}
function matchHeaderRules(url, rules) {
  let host = "";
  try {
    host = new URL(url).host;
  } catch {
    return {};
  }
  const merged = {};
  for (const rule of rules) {
    const pattern = rule.host?.trim();
    if (!pattern) continue;
    const re = new RegExp(
      "^" + pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$",
      "i"
    );
    if (re.test(host)) Object.assign(merged, rule.header ?? {});
  }
  return merged;
}

// shared/cms.ts
var PLACEHOLDERS = [
  ["ac", /\{ac\}/g],
  ["wd", /\{(wd|kw|key|keyword)\}/g],
  ["pg", /\{(pg|page)\}/g],
  ["t", /\{(t|type|typeid|class)\}/g],
  ["ids", /\{(ids|id)\}/g]
];
function buildCmsUrl(site, query) {
  const api = site.api ?? "";
  let templated = false;
  let url = api;
  for (const [key, re] of PLACEHOLDERS) {
    if (re.test(url)) {
      templated = true;
      const value = query[key];
      url = url.replace(re, value === void 0 ? "" : encodeURIComponent(String(value)));
    }
  }
  if (templated) {
    let out = url.replace(/\{h\}/g, String(query.h ?? ""));
    if (query.ids !== void 0 && !/[?&]ids=/.test(out)) {
      const sep2 = out.includes("?") ? out.endsWith("?") || out.endsWith("&") ? "" : "&" : "?";
      out = `${out}${sep2}ids=${encodeURIComponent(String(query.ids))}`;
    }
    return out;
  }
  const params = new URLSearchParams();
  if (query.ac) params.set("ac", query.ac);
  if (query.wd !== void 0) params.set("wd", query.wd);
  if (query.pg !== void 0) params.set("pg", String(query.pg));
  if (query.t !== void 0 && query.t !== "") params.set("t", String(query.t));
  if (query.ids !== void 0) params.set("ids", String(query.ids));
  const qs = params.toString();
  if (!qs) return url;
  const sep = url.includes("?") ? url.endsWith("?") || url.endsWith("&") ? "" : "&" : "?";
  return `${url}${sep}${qs}`;
}
function buildCmsBrowseUrl(site, ac, types, pg) {
  const api = site.api ?? "";
  const templated = /\{(ac|wd|kw|key|keyword|pg|page|t|type|typeid|class|ids|id|h)\}/.test(api);
  if (templated) {
    return buildCmsUrl(site, { ac, t: types[0] ?? "", pg });
  }
  const params = new URLSearchParams();
  params.set("ac", ac);
  for (const t of types) if (t) params.append("t", t);
  params.set("pg", String(pg));
  const sep = api.includes("?") ? api.endsWith("?") || api.endsWith("&") ? "" : "&" : "?";
  return `${api}${sep}${params.toString()}`;
}
function isCmsOk(payload) {
  if (!payload || typeof payload !== "object") return false;
  const code = payload.code;
  if (code === void 0 || code === null || code === "") return true;
  const s = String(code).toLowerCase();
  return s === "1" || s === "true" || s === "ok" || s === "success" || s === "200";
}
function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") return [value];
  return [];
}

// worker/src/engine.ts
function resolveHeader(ctx, site, url) {
  return {
    "User-Agent": ctx.userAgent || DEFAULT_UA,
    ...matchHeaderRules(url, ctx.headers ?? []),
    ...site.header ?? {}
  };
}
function fail(site, message, ms = 0) {
  return { siteKey: site.key, siteName: site.name, ok: false, ms, message, list: [] };
}
function siteBase(api) {
  try {
    const u = new URL(api);
    return `${u.protocol}//${u.host}`;
  } catch {
    return "";
  }
}
function absolutize(src, api) {
  const s = (src ?? "").trim();
  if (!s) return "";
  if (/^(https?:|data:|blob:)/i.test(s)) return s;
  if (s.startsWith("//")) return `https:${s}`;
  const base = siteBase(api);
  if (!base) return s;
  if (s.startsWith("/")) return `${base}${s}`;
  return `${base}/${s}`;
}
function cmsItemToVod(raw, site) {
  const s = (v) => v === void 0 || v === null ? "" : String(v).trim();
  return {
    vod_id: s(raw.vod_id ?? raw.id),
    vod_name: s(raw.vod_name ?? raw.name),
    vod_pic: absolutize(s(raw.vod_pic ?? raw.pic), site.api),
    vod_remarks: s(raw.vod_remarks ?? raw.remarks),
    vod_year: s(raw.vod_year ?? raw.year),
    vod_area: s(raw.vod_area ?? raw.area),
    vod_actor: s(raw.vod_actor ?? raw.actor),
    vod_director: s(raw.vod_director ?? raw.director),
    type_name: s(raw.type_name ?? raw.class),
    vod_score: s(raw.vod_score ?? raw.score),
    siteKey: site.key,
    siteName: site.name,
    sourceId: site.sourceId
  };
}
function parseLines(from, url, note = "") {
  const froms = (from ?? "").split("$$$");
  const groups = (url ?? "").split("$$$");
  const notes = (note ?? "").split("$$$");
  const lines = [];
  groups.forEach((group, gi) => {
    const name = (froms[gi] || notes[gi] || `\u7EBF\u8DEF${gi + 1}`).trim();
    const episodes = [];
    for (const segment of group.split("#")) {
      const seg = segment.trim();
      if (!seg) continue;
      const split = seg.indexOf("$");
      const epName = split >= 0 ? seg.slice(0, split).trim() : "";
      const epUrl = split >= 0 ? seg.slice(split + 1).trim() : seg;
      if (!epUrl) continue;
      episodes.push({
        name: epName || `\u7B2C${episodes.length + 1}\u96C6`,
        url: epUrl,
        index: episodes.length
      });
    }
    if (episodes.length) lines.push({ name, episodes });
  });
  return lines;
}
var DEFAULT_LIMIT = 30;
async function searchCms(ctx, site, wd, limit) {
  const ac = /\{ac\}/i.test(site.api) ? "videolist" : "detail";
  const url = buildCmsUrl(site, { ac, wd, pg: 1 });
  const header = resolveHeader(ctx, site, url);
  const text = await fetchText(url, { header, timeout: site.timeout ?? ctx.timeout });
  const payload = parseLooseJson(text);
  if (!isCmsOk(payload)) {
    throw new Error(`\u63A5\u53E3\u8FD4\u56DE\u5F02\u5E38\uFF1A${String(payload?.msg ?? "code \u975E\u6210\u529F")}`);
  }
  return asArray(payload.list).slice(0, limit).map((item) => cmsItemToVod(item, site)).filter((v) => v.vod_name && v.vod_id);
}
async function searchSite(ctx, site, wd, limit = DEFAULT_LIMIT) {
  const start = Date.now();
  if (site.unsupported) return fail(site, site.unsupported);
  if (!site.searchable) return fail(site, "\u8BE5\u7AD9\u70B9\u5DF2\u5173\u95ED\u641C\u7D22");
  if (!site.api) return fail(site, "\u7AD9\u70B9\u672A\u914D\u7F6E\u63A5\u53E3\u5730\u5740");
  try {
    if (site.type !== 3 && site.type !== 4) {
      return fail(site, site.unsupported ?? "\u8BE5\u7C7B\u578B\u6682\u4E0D\u652F\u6301\u641C\u7D22");
    }
    const list = await searchCms(ctx, site, wd, limit);
    return {
      siteKey: site.key,
      siteName: site.name,
      ok: true,
      ms: Date.now() - start,
      message: list.length ? `\u627E\u5230 ${list.length} \u6761` : "\u6CA1\u6709\u5339\u914D\u7ED3\u679C",
      list
    };
  } catch (err) {
    return fail(site, err.message, Date.now() - start);
  }
}
async function detailCms(ctx, site, vodId) {
  const timeout = site.timeout ?? ctx.timeout;
  const url = buildCmsUrl(site, { ac: "detail", ids: vodId });
  const header = resolveHeader(ctx, site, url);
  const text = await fetchText(url, { header, timeout });
  const payload = parseLooseJson(text);
  if (!isCmsOk(payload)) {
    throw new Error(`\u63A5\u53E3\u8FD4\u56DE\u5F02\u5E38\uFF1A${String(payload?.msg ?? "code \u975E\u6210\u529F")}`);
  }
  const raw = asArray(payload.list)[0];
  if (!raw) throw new Error("\u63A5\u53E3\u6CA1\u6709\u8FD4\u56DE\u8BE5\u5F71\u7247\u7684\u8BE6\u60C5");
  const base = cmsItemToVod(raw, site);
  const s = (v) => v === void 0 || v === null ? "" : String(v);
  return {
    ...base,
    vod_content: s(raw.vod_content ?? raw.vod_blurb ?? "").replace(/<[^>]+>/g, "").trim(),
    lines: parseLines(s(raw.vod_play_from), s(raw.vod_play_url), s(raw.vod_play_note))
  };
}
async function getDetail(ctx, site, vodId) {
  if (!site) throw new Error("\u7AD9\u70B9\u4E0D\u5B58\u5728\u6216\u5DF2\u88AB\u7981\u7528");
  if (site.unsupported) throw new Error(site.unsupported);
  if (!vodId) throw new Error("\u7F3A\u5C11\u5F71\u7247 id");
  if (site.type === 3 || site.type === 4) return detailCms(ctx, site, vodId);
  throw new Error(site.unsupported ?? "\u8BE5\u7C7B\u578B\u6682\u4E0D\u652F\u6301\u83B7\u53D6\u8BE6\u60C5");
}
async function testSite(ctx, site) {
  if (site.unsupported) return { ok: false, ms: 0, message: site.unsupported };
  if (!site.api) return { ok: false, ms: 0, message: "\u7AD9\u70B9\u672A\u914D\u7F6E\u63A5\u53E3\u5730\u5740" };
  if (site.type !== 3 && site.type !== 4) {
    return { ok: false, ms: 0, message: site.unsupported ?? "\u8BE5\u7C7B\u578B\u6682\u4E0D\u652F\u6301\u6D4B\u8BD5" };
  }
  const start = Date.now();
  try {
    const url = buildCmsUrl(site, { ac: "detail", pg: 1 });
    const header = resolveHeader(ctx, site, url);
    const text = await fetchText(url, { header, timeout: site.timeout ?? ctx.timeout });
    const payload = parseLooseJson(text);
    if (!isCmsOk(payload)) {
      return {
        ok: false,
        ms: Date.now() - start,
        message: `\u63A5\u53E3\u8FD4\u56DE\u5F02\u5E38\uFF1A${String(payload.msg ?? "code \u975E\u6210\u529F")}`
      };
    }
    const list = asArray(payload.list);
    if (!list.length) {
      return { ok: false, ms: Date.now() - start, message: "\u63A5\u53E3\u8FDE\u901A\u4F46\u672A\u8FD4\u56DE\u6570\u636E" };
    }
    return {
      ok: true,
      ms: Date.now() - start,
      message: `\u6B63\u5E38\uFF0C\u8FD4\u56DE ${list.length} \u6761`,
      sample: String(list[0]?.vod_name ?? "")
    };
  } catch (err) {
    return { ok: false, ms: Date.now() - start, message: err.message };
  }
}
async function listOf(ctx, site, typeId, page = 1, limit = 20) {
  if (site.unsupported || !site.api) throw new Error(site.unsupported ?? "\u7AD9\u70B9\u672A\u914D\u7F6E\u63A5\u53E3\u5730\u5740");
  const hasType = typeId !== void 0 && typeId !== null && String(typeId) !== "";
  const url = hasType ? buildCmsBrowseUrl(site, "list", [String(typeId)], page) : buildCmsUrl(site, { ac: "list", pg: page });
  const header = resolveHeader(ctx, site, url);
  const text = await fetchText(url, { header, timeout: site.timeout ?? ctx.timeout });
  const payload = parseLooseJson(text);
  if (!isCmsOk(payload)) throw new Error(`\u63A5\u53E3\u8FD4\u56DE\u5F02\u5E38\uFF1A${String(payload.msg ?? "code \u975E\u6210\u529F")}`);
  return asArray(payload.list).slice(0, limit).map((item) => cmsItemToVod(item, site)).filter((v) => v.vod_name && v.vod_id);
}
async function classTreeOf(ctx, site) {
  if (site.unsupported || !site.api) throw new Error(site.unsupported ?? "\u7AD9\u70B9\u672A\u914D\u7F6E\u63A5\u53E3\u5730\u5740");
  const url = buildCmsUrl(site, { ac: "list", pg: 1 });
  const header = resolveHeader(ctx, site, url);
  const text = await fetchText(url, { header, timeout: site.timeout ?? ctx.timeout });
  const payload = parseLooseJson(text);
  if (!isCmsOk(payload)) throw new Error(`\u63A5\u53E3\u8FD4\u56DE\u5F02\u5E38\uFF1A${String(payload.msg ?? "code \u975E\u6210\u529F")}`);
  return asArray(payload.class).map((c) => ({
    id: String(c.type_id ?? c.id ?? ""),
    name: String(c.type_name ?? c.name ?? ""),
    pid: String(c.type_pid ?? c.pid ?? "0")
  }));
}

// worker/src/index.ts
var CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400"
};
var ALLOWED_ORIGIN = /^(null|https?:\/\/([a-z0-9-]+\.)*github\.io(:\d+)?|https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/i;
var CACHEABLE_PATHS = /* @__PURE__ */ new Set(["/api/class/tree", "/api/list"]);
var EDGE_TTL_SECONDS = 300;
function hashKey(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}
async function withEdgeCache(path, body, run) {
  const cache = typeof caches !== "undefined" ? caches.default : void 0;
  if (!cache) return run();
  const key = new Request(
    `https://tvbox-edge-cache.invalid${path}?v=${hashKey(JSON.stringify(body))}`,
    { method: "GET" }
  );
  try {
    const hit = await cache.match(key);
    if (hit) return hit;
  } catch {
  }
  const res = await run();
  if (res.status !== 200) return res;
  const text = await res.text();
  const headers = { "Content-Type": "application/json; charset=utf-8", ...CORS };
  let ok = false;
  try {
    ok = JSON.parse(text).ok === true;
  } catch {
  }
  if (!ok) return new Response(text, { status: res.status, headers });
  try {
    await cache.put(
      key,
      new Response(text, {
        status: 200,
        headers: { ...headers, "Cache-Control": `public, max-age=${EDGE_TTL_SECONDS}` }
      })
    );
  } catch {
  }
  return new Response(text, { status: 200, headers });
}
var json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", ...CORS }
});
var DEFAULT_CTX = { timeout: 20 };
var src_default = {
  async fetch(request2) {
    const origin = request2.headers.get("Origin");
    if (origin && !ALLOWED_ORIGIN.test(origin)) {
      return json({ ok: false, error: "\u8BF7\u6C42\u6765\u6E90\u4E0D\u5728\u5141\u8BB8\u5217\u8868\u5185" }, 403);
    }
    if (request2.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }
    const url = new URL(request2.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (request2.method === "GET") {
      if (path === "/" || path === "/api/health") {
        return json({
          ok: true,
          service: "tvbox-web-engine",
          version: "1.0.0",
          endpoints: [
            "/api/config/fetch",
            "/api/search/site",
            "/api/detail",
            "/api/site/test",
            "/api/latest",
            "/api/list",
            "/api/home",
            "/api/class/tree"
          ]
        });
      }
      return json({ ok: false, error: "\u672A\u77E5\u63A5\u53E3" }, 404);
    }
    if (request2.method !== "POST") {
      return json({ ok: false, error: "\u53EA\u652F\u6301 GET / POST" }, 405);
    }
    let body;
    try {
      body = await request2.json();
    } catch {
      return json({ ok: false, error: "\u8BF7\u6C42\u4F53\u4E0D\u662F\u5408\u6CD5 JSON" }, 400);
    }
    const ctx = { ...DEFAULT_CTX, ...body.ctx ?? {} };
    const run = async () => {
      try {
        switch (path) {
          /**
           * 代取订阅配置。订阅地址同样没有 CORS 头，而且经常是放在别人的域名上，
           * 所以只能由后端拉取后把 JSON 回给前端。
           */
          case "/api/config/fetch": {
            if (!body.url || !/^https?:/i.test(body.url)) {
              return json({ ok: false, error: "\u9700\u8981\u4E00\u4E2A http(s) \u8BA2\u9605\u5730\u5740" }, 400);
            }
            const text = await fetchText(body.url, { timeout: ctx.timeout });
            const parsed = parseLooseJson(text);
            return json({ ok: true, config: parsed });
          }
          case "/api/search/site": {
            if (!body.site) return json({ ok: false, error: "\u7F3A\u5C11\u7AD9\u70B9\u5B9A\u4E49" }, 400);
            if (!body.wd) return json({ ok: false, error: "\u7F3A\u5C11\u641C\u7D22\u5173\u952E\u8BCD" }, 400);
            const result = await searchSite(ctx, body.site, body.wd, body.limit ?? 30);
            return json(result);
          }
          case "/api/detail": {
            if (!body.site || !body.vodId) {
              return json({ ok: false, error: "\u7F3A\u5C11\u7AD9\u70B9\u5B9A\u4E49\u6216\u5F71\u7247 id" }, 400);
            }
            const detail = await getDetail(ctx, body.site, String(body.vodId));
            return json(detail);
          }
          case "/api/site/test": {
            if (!body.site) return json({ ok: false, error: "\u7F3A\u5C11\u7AD9\u70B9\u5B9A\u4E49" }, 400);
            return json(await testSite(ctx, body.site));
          }
          case "/api/latest": {
            if (!body.site) return json({ ok: false, error: "\u7F3A\u5C11\u7AD9\u70B9\u5B9A\u4E49" }, 400);
            const list = await listOf(ctx, body.site, void 0, 1, body.limit ?? 20);
            return json({ ok: true, list });
          }
          /**
           * 一页列表（首页内容位用）。带 typeId 就是「分类推荐」，不带就是「最近更新」。
           * 分类浏览的翻页以后也走这里。
           */
          case "/api/list": {
            if (!body.site) return json({ ok: false, error: "\u7F3A\u5C11\u7AD9\u70B9\u5B9A\u4E49" }, 400);
            const list = await listOf(
              ctx,
              body.site,
              body.typeId ?? void 0,
              Number(body.page ?? 1) || 1,
              body.limit ?? 20
            );
            return json({ ok: true, list });
          }
          case "/api/class/tree": {
            if (!body.site) return json({ ok: false, error: "\u7F3A\u5C11\u7AD9\u70B9\u5B9A\u4E49" }, 400);
            const list = await classTreeOf(ctx, body.site);
            return json({ ok: true, list });
          }
          /**
           * 首页内容位批量取数：一次请求拿回多行。
           *
           * 为什么要批：首页原本一行发一个请求，五行就是五次跨洋往返，
           * 首屏要等两三轮 RTT 才填满。合并成一次之后，服务端内部并行拉取，
           * 前端只付一次网络往返。单行失败不影响其它行（每行独立 try/catch）。
           */
          case "/api/home": {
            const rows = body.rows ?? [];
            if (!rows.length) return json({ ok: false, error: "\u7F3A\u5C11\u8981\u6293\u53D6\u7684\u884C" }, 400);
            const limit = body.limit ?? 20;
            const results = await Promise.all(
              rows.map(async (row) => {
                const key = row.key ?? `${row.site?.key ?? "?"}::${row.typeId ?? "latest"}`;
                if (!row.site) return { key, ok: false, error: "\u7F3A\u5C11\u7AD9\u70B9\u5B9A\u4E49" };
                try {
                  const list = await listOf(ctx, row.site, row.typeId, 1, limit);
                  return { key, ok: true, list };
                } catch (err) {
                  return { key, ok: false, error: err.message || "\u6293\u53D6\u5931\u8D25" };
                }
              })
            );
            return json({ ok: true, rows: results });
          }
          default:
            return json({ ok: false, error: "\u672A\u77E5\u63A5\u53E3" }, 404);
        }
      } catch (err) {
        return json({ ok: false, error: err.message || "\u670D\u52A1\u7AEF\u5904\u7406\u5931\u8D25" }, 502);
      }
    };
    if (CACHEABLE_PATHS.has(path) && body.site) {
      return withEdgeCache(path, body, run);
    }
    return run();
  }
};

// netlify/functions/entry.ts
async function handler(request2) {
  return src_default.fetch(request2);
}
export {
  handler as default
};
