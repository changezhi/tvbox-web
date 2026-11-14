/**
 * Netlify Functions 入口：把 Cloudflare Worker 的 fetch 处理器直接借过来。
 *
 * Netlify 的 Functions v2 跟 Workers 用的是同一套 Request/Response 标准，
 * 所以 worker/src/index.ts 一行都不用改，外面套一层默认导出即可。
 * 这个文件会被 scripts/build-netlify-fn.mjs 打包成自包含的 api.mjs 再提交。
 */
import worker from '../../worker/src/index'

export default async function handler(request: Request): Promise<Response> {
  return worker.fetch(request)
}
