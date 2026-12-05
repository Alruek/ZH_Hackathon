# 主应用 API

页面与接口同源。登录使用 HttpOnly Cookie；登录后的写请求另外发送 `X-CSRF-Token`。令牌只由登录、注册和 `/api/auth/me` 返回，不进入 URL 或导出文件。所有写请求校验 `Origin`。

| 方法 | 路径 | 内容 |
| --- | --- | --- |
| GET | `/healthz` | 存活检查，不包含凭据或个人信息 |
| GET | `/api/health` | 分析服务配置与能力状态 |
| POST | `/api/auth/register` | `{username,displayName,password}`，创建账号与会话 |
| POST | `/api/auth/login` | `{username,password}`，返回 `{user,csrfToken}` |
| GET | `/api/auth/me` | 当前用户与 CSRF；匿名返回 `{user:null}` |
| POST | `/api/auth/logout` | 清除当前会话，204 |
| PATCH | `/api/auth/profile` | `{displayName}`，仅修改本人称呼 |
| POST | `/api/auth/password` | `{currentPassword,newPassword}`，改密、撤销旧会话并为当前请求创建新会话 |
| DELETE | `/api/auth/account` | `{password,confirm:"DELETE"}`，删除本人账号与关联数据，204 |
| GET | `/api/account/export` | 本人档案 JSON，含格式版本，不含密码摘要、会话或凭据 |
| POST | `/api/analyze` | `{query,context}`，返回真实地图并自动入库 |
| GET | `/api/maps` | `scope=all\|saved`、`q`、`limit=1..50`、`cursor`；返回 `items,nextCursor,stats,matches` |
| GET | `/api/maps/:id` | `{map,record}`，仅限本人 |
| PATCH | `/api/maps/:id` | `{saved:boolean}`，收藏状态 |
| DELETE | `/api/maps/:id` | 删除本人档案，204 |

用户名 3–32 位，字母或数字开头，可含点、横线和下划线；称呼 1–40 个字符；密码 12–128 个 Unicode 字符，空格原样保留。问题最长 160 字，处境最长 800 字；实际输入校验以服务返回为准。

地图的 `record.id` 为账号存档独立 UUID，`map.analysisId` 保留原分析标识。共享分析缓存不会共享账号档案归属。搜索词按字面匹配问题和标题，`%`、`_` 不能作为通配符。

错误结构为 `{error:{code,message,retryable},requestId}`。常用状态：400 输入错误、401 未登录或登录凭证错误、403 来源/CSRF 拒绝、404 不存在或不属于本人、409 冲突/存储上限、413 内容过大、429 限流、503 暂时不可用。返回消息不包含上游密钥、密码或内部堆栈。
