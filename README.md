# 知见地图 · 观点引力场

从一个问题出发，把建议展开成观点、适用条件和知乎依据。公开体验版支持免登录输入问题，经过知乎检索和整理后进入三维地图比较分歧、打开原文；完整 Node 应用另提供账号和个人档案。

## 运行主应用

需要 **Node.js 24+**。在仓库根目录执行：

```powershell
cd apps/zhijian-map
npm ci
Copy-Item .env.example .env
```

在本机 `.env` 配置自己的 `ZHIHU_ACCESS_SECRET`，再运行：

```powershell
npm run build
npm run dev
```

打开 http://127.0.0.1:4173 。`npm run dev` 通过 Node 的 `--env-file-if-exists=.env` 加载本机配置；真实知乎分析需要有效凭据与可用额度。`.env`、SQLite 数据和平台身份文件不得提交到 Git。

主应用使用同源 Node 服务、SQLite 和 scrypt 密码校验。分析自动写入当前账号档案；收藏、删除与退出重登都作用于服务端记录。同一持久服务的不同设备可以登录同一账号读取档案，长期保留依赖数据库磁盘与备份。

## 仓库结构

| 目录 | 用途 | 当前部署方式 |
| --- | --- | --- |
| [apps/zhijian-map](apps/zhijian-map) | 含账号、物理主页、观点地图和个人档案的主应用 | Node.js 24+ 与持久磁盘；构建准备 Matter.js 前端依赖并检查源码 |
| [deploy/aiworks-experience](deploy/aiworks-experience) | 免登录提问、互动水波、物理桌面、三维地图及来源示例 | 知乎静态托管前端，调用独立 HTTPS 分析 API；地图支持本地导出与导入 |
| [deploy/aiworks-frontend](deploy/aiworks-frontend) | 早期独立静态前端 | 无账号的旧部署版本；配置自己的 HTTPS API origin 后使用 |
| [services/analysis-api](services/analysis-api) | 供公开体验版调用的真实知乎分析 API | Worker 与 D1 持久调用限额；业务密钥仅保存在服务端 |

公开体验版的本次地图保存在当前页面内存中，刷新后需要重新导入已导出的 JSON。D1 只保存匿名调用配额计数；账号和 SQLite 档案属于独立的 Node 应用。主应用 `dist/` 保存前端源码；主线构建不再生成 Worker。

## 使用与验证

1. 注册账号：用户名为 3–32 位 ASCII 字符，密码为 12–128 位。
2. 登录后在主页输入问题与可选处境，比较四个观点的适用条件、取舍与引用。
3. 在卷宗或依据库打开知乎原文，收藏地图，在个人档案中继续阅读或删除。
4. 退出后重新登录，检查档案仍属于当前账号。

个人档案支持关键词搜索；右上角账号设置支持修改称呼和密码、导出全部档案及确认删除账号。改密撤销旧会话，账号删除同时移除本人档案。

在主应用目录运行 `npm run check`、`npm test`；`node tests/product-flow-browser.mjs` 验证本机账号与存档流程。浏览器验收使用注入的模拟分析服务和临时数据库，不消耗真实知乎接口额度；通过情况以实际命令输出为准。

更多配置与范围见[主应用 README](apps/zhijian-map/README.md)与[产品说明](apps/zhijian-map/docs/PRODUCT.md)。

本机／容器交付使用 [部署、备份与恢复说明](apps/zhijian-map/docs/DEPLOYMENT.md)；接口见 [API 契约](apps/zhijian-map/docs/API.md)。仓库 CI 覆盖构建、服务测试、浏览器流程和容器启动，不需要真实知乎凭据。

## 数据与素材

知乎来源由服务端检索返回，通过 `sourceIds` 关联观点；作者、标题和摘要可回溯，**检索摘要不是完整回答全文**。模型整理仍可能遗漏条件，重要判断需要回到原文核对。无结果、故障和仅来源摘录的降级按实际状态呈现。

刘看山素材按知乎活动授权范围使用，出处与限制见[素材来源](apps/zhijian-map/ASSET-SOURCES.md)。Three.js、Matter.js 等第三方依赖分别遵循其许可；本仓库未给官方素材或第三方内容统一套用代码许可。
