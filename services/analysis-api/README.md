# 知见地图分析服务

供知乎 AI Works 前端调用的匿名公开 API。前端与 API 分别部署；业务授权仅通过平台运行时 Secret `ZHIHU_ACCESS_SECRET` 注入，不写入源码、构建产物或浏览器。用户无需 ChatGPT 登录；服务不读取 Cookie，也不返回 `Set-Cookie`。

`GET /healthz` 检查进程；`GET /api/health` 检查授权和前端白名单是否配置，不调用知乎；`POST /api/analyze` 接受 JSON `{ "query": "问题", "context": "个人处境" }`。问题为 2—160 个 Unicode 字符，处境可省略，最多 800 字符；只接受这两个字段。请求体最大 12 KiB，读取超时 5 秒，整个请求超时 85 秒。错误始终为 `{ "error": { "code": "…", "message": "…", "retryable": false }, "requestId": "…" }`；额度错误为 HTTP 429，并提供 `Retry-After`。

分析真实调用知乎搜索和直答。公开结果仅包含经 HTTPS 知乎网址白名单核对的来源、短摘要及有来源 ID 的归纳；不返回模型私有推理、完整检索材料或业务密钥。整理失败保留真实检索材料并明确标记，不自动重试计额请求。同问题和相同处境合并请求，结果在单实例内有界缓存 10 分钟，最多 100 项；不持久化问题或个人历史。

运行时配置：

| 名称 | 作用与默认值 |
| --- | --- |
| `ZHIHU_ACCESS_SECRET` | 必需的平台 Secret，供服务端调用知乎，禁止放入 `vars` 或前端配置 |
| `ALLOWED_ORIGINS` | 必需，逗号分隔的完整 HTTPS origin；不支持通配符、路径、尾部斜线或 HTTP |
| `RATE_LIMIT_DB` | 推荐的 D1 平台绑定，须先应用迁移；是绑定对象而不是字符串环境变量 |
| `ANALYSIS_IP_PER_MINUTE` | 每 IP 新分析 / 分钟，默认 3，允许 1—20 |
| `ANALYSIS_IP_PER_DAY` | 每 IP 新分析 / UTC 日，默认 20，允许 1—200 |
| `ANALYSIS_GLOBAL_PER_DAY` | 全站新分析 / UTC 日，默认 100，允许 1—2000 |
| `REQUESTS_IP_PER_MINUTE` | 单实例每 IP 提交次数 / 分钟，含缓存、无效请求，默认 12，允许 1—60 |
| `ANALYSIS_MAX_CONCURRENT` | 单实例独立上游分析并发，默认 2，允许 1—8 |

生产白名单示例为 `https://x5jc0f5snygo.aiworks.site,https://x5jc0f5snygo.preview.aiworks.site`。白名单只控制浏览器跨域读取，不构成身份认证；服务器配额独立执行。身份仅采用 Worker 平台提供的 `CF-Connecting-IP`，忽略客户端 user-id 和 `X-Forwarded-For`；缺少平台 IP 的请求共用保守桶。IP 使用运行时授权密钥作 HMAC 后进入配额桶，不写入原始 IP 或问题。密钥轮换会更换 IP 桶，但不会清空全站每日预算。

D1 使用 `rate_limit_buckets` 表：`bucket_key TEXT`、`window_start INTEGER`、`expires_at INTEGER`、`request_count INTEGER`，前两个字段组成主键，过期字段有索引。每个新分析通过一条原子 SQL 同时预留 IP 分钟、IP 日和全站日额度，跨 Worker 实例有效；缓存命中和合并订阅不重复预留。已预留后发生取消、上游错误或数据库清理错误时不退款，以避免重试绕过预算。任何 D1 故障、迁移缺失、超时或异常结果都返回 503 `QUOTA_UNAVAILABLE`，不会退回无上限模式；过期桶在新分析时清理。

没有 D1 绑定时启用相同阈值的保守内存兜底，但它不提供跨实例或重启后的全局保证，正式发布应绑定 D1。内存桶有容量上限，达到上限时拒绝新身份，不能靠逐出未过期桶绕过限流。另有限制提交中的请求数（16）和同一分析的等待订阅数（16）。

运行 `npm run check`、`npm test`、`npm run build`。构建输出无依赖的 Worker ESM `dist/server/index.js`，默认导出为 `{ fetch(request, env) }`，还保留 `createAnalysisService`、`createApiHandler`、`createQuotaLimiter`、`hashClientAddress`、`parseAllowedOrigins` 等用于测试的命名导出。D1 迁移必须在接收分析流量前由部署工具执行，接口本身不创建表；独立 SQL 为 `migrations/0001_rate_limits.sql`，Sites 所需相同 SQL 为 `drizzle/0000_rate_limits.sql`，配有 SQLite 标准 `meta/_journal.json`（journal 7、迁移 6）。此项目不使用 Drizzle ORM，未生成 schema snapshot；journal 仅用于部署工具发现迁移。

若使用 Sites，配置 `hosting.d1` 为 `RATE_LIMIT_DB` 并使用平台工具应用 Drizzle 迁移；`.openai/hosting.json` 由平台在本地创建。构建器仅在该文件存在时复制，平台身份和构建产物不进入 Git。生成迁移所用临时工具不属于运行时依赖，常规构建不需要安装依赖。
