# 知见地图 · 观点引力场

把一个问题展开为可以探索的观点、前提和依据。拖动 Three.js 三维装置，点击观点进入卷宗，也可切换平面阅读；输入问题与个人处境后，通过知乎搜索和直答整理分歧，并回到原始回答核对。

## 三个模块

| 目录 | 用途 | 运行或构建 |
| --- | --- | --- |
| [apps/zhijian-map](apps/zhijian-map) | 完整界面、本机 Node 服务与 Worker 源码 | Node.js 22+；`npm ci` 后 `npm run dev`；`npm run build` 生成 Worker |
| [deploy/aiworks-frontend](deploy/aiworks-frontend) | 知乎托管的独立静态前端 | 用任意静态 HTTP 服务打开根 `index.html`，无安装或构建依赖 |
| [services/analysis-api](services/analysis-api) | 供静态前端调用的独立分析 API | 无第三方依赖；`npm run build` 生成单文件 Worker |

请在对应模块目录执行命令。主应用的 `dist/` 保存手写前端源码，只有 `dist/server/` 是生成产物。API 的整个 `dist/` 都是生成产物。

## 配置自己的服务

`ZHIHU_ACCESS_SECRET` 只配置在本机服务端环境或部署平台的 Secret 中，变量名见各模块的空 `.env.example`。本机主应用读取进程环境；独立 Worker 读取运行时 `env.ZHIHU_ACCESS_SECRET`，应部署到兼容 Worker 的平台。项目不会自动读取 `.env` 文件。

独立 API 提供 `GET /healthz`、`GET /api/health`、`POST /api/analyze`，后者接收 `query` 与可选 `context`。健康检查不会消耗知乎搜索或直答额度。

静态前端默认使用无效占位地址 `https://api.invalid`，不会请求任何已有服务。部署时同时修改：

1. `deploy/aiworks-frontend/public/deployment-config.js`：填写自己的 HTTPS API origin。
2. `deploy/aiworks-frontend/index.html`：在 CSP 的 `connect-src` 中加入该 origin。

后端需允许该前端的跨源请求和 OPTIONS。当前 API 使用无凭证 CORS；CORS 不是身份认证。每实例缓存、限流不等同于全局配额，上线前应按自己的额度配置访问和用量控制。托管身份文件不在仓库中；普通构建无需平台身份，使用 Sites 时由平台工具在本地创建自己的 `.openai/hosting.json`。

## 依据与数据边界

- 来源链接来自真实知乎接口；观点通过 `sourceIds` 关联回答或文章，展示作者、标题与检索摘要。摘要不是全文，归纳仍需回到原文核对。
- 资料不足、无结果或上游失败会明确提示；来源摘录降级与完整分析分开标识，不用示例冒充实时结果。
- 最近 12 次历史、收藏和导入地图仅保存在当前浏览器，可导出 Markdown / JSON；清理站点数据会丢失本地记录。当前没有云端账号、跨设备同步或团队协作。
- 各模块保留离线测试源码；本仓库不包含个人运行记录、真实接口凭证或部署身份。

## 素材与许可

刘看山素材来自知乎赛事官方，仅按活动授权范围使用，不能视为通用商用素材；出处和限制见 [素材来源](apps/zhijian-map/ASSET-SOURCES.md)。Three.js 的 MIT 许可原文分别随模块保留在 `vendor/` 中。本仓库没有给全部内容统一套用 MIT，代码、第三方依赖及官方素材应分别按各自授权处理。
