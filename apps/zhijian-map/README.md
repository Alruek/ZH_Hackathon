# 知见地图 · 观点引力场

把问题拆成可以探索的观点、前提与依据。主应用提供注册登录、Matter.js 物理主页、Three.js 观点地图、来源卷宗与服务端个人档案，面向需要比较学习、职业和生活建议的读者。

## 从账号到档案

1. 打开 `/login` 的互动海报，点击海报或“进入知见”后，在弹层选择登录、注册或免登录体验。海报纸片支持拖拽、碰撞与暂停；体验使用示例地图。用户名为 3–32 位 ASCII 字符，密码为 12–128 位。
2. 在 `/home` 拖动知识物件、暂停运动或使用键盘入口，输入具体问题与可选处境。
3. 分析后进入 `/explore`：比较四个观点的适用条件、取舍与引用，点击来源打开知乎原文。
4. 地图自动写入当前账号档案，可收藏、取消收藏或删除，并在 `/library` 继续查看。
5. 退出后访问受保护接口会被拒绝；重新登录可以读取该账号的已有记录。
6. 在档案库搜索问题；通过右上角账号设置修改称呼、改密、导出个人资料或确认删除账号。

页面尊重系统的减少动态效果偏好，并保留文字阅读和键盘操作。官方刘看山素材的来源与使用范围见 [ASSET-SOURCES.md](ASSET-SOURCES.md)。

## 本机启动

需要 **Node.js 24+**，SQLite 由 Node 内置模块提供。在本目录运行：

```powershell
npm ci
Copy-Item .env.example .env
```

编辑 `.env`，在服务端填入自己的 `ZHIHU_ACCESS_SECRET`。申请入口为[知乎开发者个人中心](https://developer.zhihu.com/profile)。CLI 的系统凭据与应用进程配置是不同入口，本应用不会从用户的系统凭据库自动导出密钥。

```powershell
npm run build
npm run dev
```

打开 http://127.0.0.1:4173 。开发命令使用 `node --env-file-if-exists=.env server.mjs`，生产环境也可直接注入进程环境。`DATABASE_PATH` 指定 SQLite 文件，`HOST` 和 `PORT` 指定监听地址；账号和地图存在服务端数据库，不能只备份前端文件。

## 检查与构建

```powershell
npm run check
npm test
npm run build
node tests/product-flow-browser.mjs
```

`build` 准备 Matter.js 浏览器依赖并检查源码，**不生成主应用的 Worker**。`dist/` 中的页面、样式和交互模块是手写源码。

浏览器套件自行启动临时数据库与测试服务，把模拟分析服务注入真实应用：注册、会话、CSRF、分析存档和收藏仍走真实 HTTP 与 SQLite。它不调用付费接口、不读取真实密钥、不使用个人浏览器配置。Chrome 路径可用 `CHROME_PATH` 覆盖；截图位于忽略提交的 `qa-artifacts/`。测试结论以实际输出为准。

## 部署与持久化

部署目标是支持 Node.js 24+ 与持久磁盘的服务。设置固定的 HTTPS `APP_ORIGIN`，由反向代理提供 HTTPS 并转发到 Node 监听端口；配置以 `.env.example` 为准。生产服务使用同一公开 origin 处理页面与 API，写操作要求会话与 CSRF 校验。

数据库文件必须放在持久卷，并具备可恢复的备份。容器重建、临时磁盘清理或换一个数据库文件都会影响账号和档案。密码采用独立盐值的 scrypt 校验，浏览器通过会话 Cookie 登录；密码、Cookie、密钥和用户处境不得写入日志或 Git。

Dockerfile用于 Node 部署；只有实际完成镜像构建与运行验证后，才可宣称该部署路径通过验收。旧 `worker/`、仓库的 `services/analysis-api` 与 `deploy/aiworks-frontend` 属于早期独立部署版本，不承载新的 SQLite 账号主线；当前不宣称新版已在 Sites 或 D1 上线。

提供 Compose + Caddy HTTPS 部署模板、一致性备份与恢复工具，具体步骤见 [DEPLOYMENT.md](docs/DEPLOYMENT.md)。恢复工具不会覆盖现有数据库，并撤销恢复数据中的旧会话。个人 JSON 导出不是整库备份。

上线前验证真实接口配置、问题来源、无结果与降级状态、退出后拒绝访问、重登保留档案及用户隔离。缓存与限流仍有实例边界，应按自己的接口额度配置公开服务的用量控制。

## 依据与数据边界

- 来源 URL 来自本次知乎检索，模型只引用已建立的 `sourceIds`，不能自行编造链接。
- 搜索摘要不是回答全文；引用可追溯不等于事实已被独立核验。空间位置、物件大小和赞同数都不代表结论正确率或社区投票结果。
- 模型不可用但检索成功时，展示明确标注的 `sources-only` 摘录；无结果和错误不会用示例冒充实时分析。
- 服务端保存账号所属的地图、问题与处境。只提供分析所需信息，导出前检查私人内容；删除会移除该账号对应档案。
- 同一持久服务上的账号可以跨设备读取本人记录；团队协作、OAuth、订阅和自动研究仍属后续规划。

## 文件导航

| 位置 | 职责 |
| --- | --- |
| `dist/` | 登录、物理主页、观点地图、档案与官方素材 |
| `lib/` | 分析、账号、会话、存档与 HTTP 边界 |
| `server.mjs` | Node 服务入口 |
| `tests/` | 服务测试与完整用户流程浏览器验收 |
| `docs/PRODUCT.md` | 产品范围、准确性边界与竞赛演示 |

[图片素材生成提示词](IMAGE-PROMPTS.md)用于可选的视觉增强；第三方依赖和知乎官方角色的许可分别保留。Matter.js 的 MIT 许可原文位于 `dist/vendor/MATTER-LICENSE.txt`，Three.js 的原文位于 `dist/vendor/THREE-LICENSE.txt`。
