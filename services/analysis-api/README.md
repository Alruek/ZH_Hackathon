# 知见地图分析服务

供知乎 AI Works 托管前端调用的独立公开 API。界面与 API 分别部署；接口凭证仅通过部署平台运行时 Secret `ZHIHU_ACCESS_SECRET` 注入，源码和交付包没有密钥值。

`GET /healthz` 检查进程，`GET /api/health` 检查授权是否配置（不消耗知乎接口），`POST /api/analyze` 接受 `{ "query": "问题", "context": "个人处境" }`。请求使用 JSON，允许非凭证跨域请求；不使用 Cookie 或浏览器共享密钥。

运行 `npm run check`、`npm test`。运行 `npm run build` 输出单文件 Worker ESM `dist/server/index.js`，无需安装依赖或平台身份。将其部署到兼容 Worker 的平台并配置自己的 Secret。若使用 Sites，由平台工具在本地创建 `.openai/hosting.json`，构建器仅在该文件存在时复制；该文件和构建产物均不进入 Git。

复用原项目的来源白名单、来源 ID 关联、超时与取消、10 分钟有界 LRU 缓存和同问题请求合并。限流为每个 Worker 实例每 IP 每分钟 8 次，最多 300 个活跃桶；缓存和限流均非全局持久配额。CORS 不是身份认证，公开接口可能由任意客户端调用。当前没有账号、跨设备数据存储或生产级全局额度控制。
