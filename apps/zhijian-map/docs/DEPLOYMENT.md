# 部署、备份与恢复

账号版需要 Node.js 24 和持久 SQLite 磁盘。前端、登录与 API 使用同一域名。旧 Worker 与静态源码包不承载本版本账号服务。

## 本机

```powershell
npm ci
Copy-Item .env.example .env
# 在本机编辑 .env，填写自己的服务端密钥
npm run build
npm start
```

访问 `http://127.0.0.1:4173/login`。已有配置时不要覆盖 `.env`。浏览器访问地址须与 `APP_ORIGIN` 一致；换端口时同时更新 `PORT` 与 `APP_ORIGIN`。数据库默认位于 `.data/zhijian.sqlite`。

## 容器与 HTTPS

先在主应用目录准备配置：

```sh
cp .env.production.example .env.production
# 编辑 APP_DOMAIN（纯域名，不含协议或路径）与 ZHIHU_ACCESS_SECRET
docker compose --env-file .env.production config --quiet
docker compose --env-file .env.production up -d --build
```

域名需指向部署主机，开放 80/443。Caddy 提供 HTTPS，Node 服务只在容器网络中开放 4173。SQLite 使用 `account_data` 持久卷；容器升级可保留该卷。`docker compose down -v` 会删除数据卷，不应用于日常升级。

`GET /healthz` 是进程存活检查，`GET /api/health` 额外说明知乎分析是否已配置。密钥格式存在不表示额度或权限一定可用，首次部署需自行验证一次真实问题与来源。

CI 会构建 Node 镜像、验证 Compose/Caddy 配置并执行容器健康检查；浏览器测试使用临时数据库与模拟上游，不需要提供真实密钥。CI 通过状态以仓库 Actions 的实际结果为准。

## 数据库备份

```sh
node scripts/database.mjs backup .data/zhijian.sqlite .data/backups/backup-2026-12-05.sqlite
```

工具使用 SQLite 一致性快照，包含已提交的 WAL 数据。目标必须是新 `.sqlite` 或 `.db` 文件，已有备份不会被覆盖。可在服务运行时备份；部署者应安排定期任务，并把备份复制到另一个受保护位置。备份包含个人问题、密码摘要及账号数据，不能进入公开仓库或公开下载目录。

容器中执行时，把路径改为 `/data/zhijian.sqlite` 和 `/data/backups/文件名.sqlite`。Docker 镜像包含该工具。

## 恢复到新数据库

1. 停止账号服务，保留现有数据库和卷。
2. 执行恢复，目标使用一个新文件：

```sh
node scripts/database.mjs restore .data/backups/backup-2026-12-05.sqlite .data/restored.sqlite
```

3. 将 `DATABASE_PATH` 改为恢复文件后启动服务。
4. 重新登录，检查账号、档案、收藏和来源，再决定如何保留旧文件。

恢复会清除备份中的会话，所有用户需要重新登录；账号密码与档案回到备份时的状态。工具不覆盖正在使用的数据库。测试覆盖备份、拒绝覆盖、恢复和重新登录，定期恢复演练仍由部署者执行。

## 用户数据管理

用户可在右上角账号设置修改称呼和密码、导出个人档案，或通过当前密码确认删除账号。改密会撤销其他会话；删除账号会级联删除本人地图与会话。备份保留周期应由部署者单独管理，已有离线备份不会随在线删除自动消失。

JSON 导出用于用户离线保留地图，不等同于整库恢复。单次导出上限为 8 MiB；超过时可在地图页分别导出。当前不提供邮件找回密码和知乎 OAuth，界面不会将其冒充已实现功能。
