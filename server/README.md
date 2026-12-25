# 资料哭 2.0 云端服务（server/）

零第三方 npm 依赖：只用 Node 内置模块（`node:http`、`node:sqlite`、`node:crypto`、`node:fs`）。

- 运行要求：**Node.js ≥ 22.5**（内置 `node:sqlite` 稳定可用；本仓库开发机实测通过）。
- 客户端入口：App 内「我 → 云端中心」（`src/CloudHubPage.tsx`），在页面里填「云端服务地址」并登录。未填地址、未登录时 App 完全离线可用，**不会自动后台连网**。
- 凭据与隐私：登录 token 存客户端 `localStorage` 的 `zlk.cloud.token.v1`（**不进 `.zlkpack` 备份**）；模型上游 API Key 只存在服务端环境变量，永不下发给客户端；云同步仅同步白名单集合（待办、考试、记账、自定义截止、笔记），且推送前剥离疑似敏感字段。

---

## 1. 本地启动

```powershell
# 在仓库根目录执行（PowerShell）
Copy-Item server\.env.example server\.env
# 编辑 server\.env：至少填一个强随机 ZLK_ADMIN_KEY，按需填 ZLK_MODEL_API_KEY
node --env-file=.env server/start.mjs
# 不带参数默认读环境变量/安全默认值：
node server/start.mjs
```

启动成功输出：
```
[资料哭云端] 已启动：http://0.0.0.0:39760/api/health
[资料哭云端] 数据目录：...
```

健康检查：`GET http://127.0.0.1:39760/api/health`（无需登录）。

---

## 2. 环境变量（`server/.env.example`）

| 变量 | 默认值 | 说明 |
|---|---|---|
| `ZLK_PORT` | `39760` | 监听端口 |
| `ZLK_HOST` | `0.0.0.0` | 监听地址 |
| `ZLK_DATA_DIR` | `./server/data` | 数据目录：SQLite 库 `zlk-cloud.db`（WAL 模式）+ 云盘文件目录 `files/` |
| `ZLK_ADMIN_KEY` | 空 | 管理密钥：确认人工转账到账、退款、查全部订单接口的 `x-admin-key`。**生产必须设置强随机串**；未设置时管理接口直接关闭（503） |
| `ZLK_MODEL_API_KEY` | 空 | 2.0 模型中转站上游 Key（仅服务端持有）。未配置时 `/api/model/chat` 如实返回 **503**（不伪造回复） |
| `ZLK_MODEL_BASE_URL` | `https://api.deepseek.com/v1` | 上游 OpenAI 兼容接口根地址 |
| `ZLK_MODEL_NAME` | `deepseek-chat` | 中转模型名 |
| `ZLK_DAILY_MODEL_TOKENS` | `200000` | 单用户每日中转 token 预算（超额返回 429） |
| `ZLK_DAILY_MODEL_REQUESTS` | `100` | 单用户每日中转请求次数预算（超额返回 429） |
| `ZLK_VOICEPRINT_URL` | 空 | 可选云端声纹说话人分离上游地址。未配置时 `/api/voiceprint/diarize` 返回 **503**，客户端走本机离线声纹（安卓内置离线分离） |
| `ZLK_VOICEPRINT_KEY` | 空 | 云端声纹上游鉴权 Key |
| `ZLK_MAX_FILE_MB` | `50` | 云盘单文件大小上限（MB） |

---

## 3. API 一览

鉴权方式：除 `/api/health` 与注册/登录外，请求头带 `Authorization: Bearer <token>`；管理接口另带 `x-admin-key`。

| 模块 | 方法与路径 | 鉴权 | 说明 |
|---|---|---|---|
| 健康 | `GET /api/health` | 无 | 返回 `{ ok, modelConfigured, voiceprintConfigured }` |
| 账号 | `POST /api/auth/register` / `POST /api/auth/login` / `POST /api/auth/logout` | 注册登录免 token | 用户名密码注册登录、退出；密码哈希加盐存储（`security.mjs`） |
| 账号 | `GET /api/auth/me` | token | 当前用户信息 |
| 云同步 | `POST /api/sync/push` / `GET /api/sync/pull?since=ms` | token | 增量同步；白名单集合：`todos, exams, ledger, custom_deadlines, notes`。push 单批上限 1000（超出 400 `too_many_items` 不静默截断），返回 `accepted/skipped/rejected/acceptedIds/rejectedIds`；pull 支持 `limit`（1–1000，默认 1000）+ `pageSince`/`afterSeq` 复合游标分页（防同毫秒跨页丢失），返回 `hasMore/lastUpdatedAt/lastSeq/serverTime` |
| 社区与评论 | `GET / POST /api/posts`、`GET / DELETE /api/posts/:id`、`POST /api/posts/:id/like`、`GET / POST /api/posts/:id/comments`、`POST /api/comments/:id/like`、`DELETE /api/comments/:id` | 读公开/写需 token | 帖子类型含普通分享与付费笔记（`paid`），支持二级评论（`parentId`）与点赞 |
| 云盘 / 用户上传 | `POST /api/files`、`GET /api/files`、`GET /api/files/:id` | token | JSON base64 上传（受 `ZLK_MAX_FILE_MB` 限制），按内容哈希去重，跨用户不可读他人私有文件 |
| 付费笔记（人工转账） | `POST /api/unlock/orders`、`GET /api/unlock/mine` | token | 买家上传转账凭证号/备注创建解锁订单，**不自动放行** |
| 付费笔记管理审核 | `GET /api/admin/orders?status=`、`POST /api/admin/unlock/confirm`、`POST /api/admin/unlock/reject`、`POST /api/admin/refund` | `x-admin-key` | 人工核对到账后确认解锁（pending 确认后解锁，重复确认幂等返回）；pending 可驳回（body `{orderId, reason}`，驳回后买家可换新单号重提，原因经 `refundReason` 对买家可见）；仅已确认单可退款；重复确认/驳回/退款返回 `idempotent: true` 不重复记账 |
| 雨课堂云中转 | `POST /api/yuketang/push`、`GET /api/yuketang/pull` | token | 存取雨课堂会话/配置载荷；服务端写入前**剥离 cookie/password/token 等敏感字段**并返回 `strippedSensitiveFields` 计数 |
| 模型中转站 | `GET /api/model/quota`、`POST /api/model/chat` | token | 查询当日已用/上限额度；转发 OpenAI 兼容 chat 请求并扣减配额；未配 Key 返回 503 |
| 云端声纹 | `POST /api/voiceprint/diarize` | token | 代理转发到 `ZLK_VOICEPRINT_URL`；未配置上游返回 503 |

---

## 4. 测试

```powershell
# 仓库根目录
node --test server/test/cloud.test.mjs
```

当前结果：**8 个集成测试文件内用例全部通过**（每个用例内部覆盖多条正反向断言，共覆盖注册登录/鉴权越权、同步幂等与敏感剥离、社区与评论、付费订单人工确认与退款幂等、模型中转配额与 503 降级、雨课堂脱敏、声纹未配置 503）。测试使用临时目录起随机端口，跑完自清理，不污染 `server/data`。

---

## 5. 当前部署状态与公网部署建议

### 5.1 已完成：本机常驻部署（2026-12-23 起，志五主力 Windows 电脑即服务器）

- **运行状态**：监听 `0.0.0.0:39760`，配置在 `server/.env`（已被 `.gitignore` 忽略），数据与日志在 `D:\zlk-server-data`（日志位于 `logs/server-yyyyMMdd.log`）。
- **接入地址**：Windows 端 `http://127.0.0.1:39760`；同 Wi-Fi 手机端 `http://192.168.1.101:39760`。账号密码与管理密钥记录在 `D:\zlk-server-data\connection-info.json`。
- **开机自启与守护**：当前用户 Startup 目录快捷方式 `ZiliaokuCloudServer.lnk` → `server/run-server.ps1` 守护循环（进程异常退出 5 秒后自动拉起）。如需立即重启：在 PowerShell 里按 `Get-NetTCPConnection -LocalPort 39760 -State Listen` 找到监听 PID 杀掉即可，守护脚本会自动拉起新进程（不要重复双击启动多个守护脚本）。
- **模型中转**：`ZLK_MODEL_BASE_URL=http://127.0.0.1:7777/v1` 指向本机 Basalt 本地模型面板（`E:\LocalModels\_panel\controller.py`，自带 `HomeModelPanel.lnk` 开机自启），模型 `Gemma-4-26B-A4B-it`，API Key 只存服务端 `.env`。注意本地模型推理期间会占用显卡显存。
- **明文 HTTP 与网络边界**：`network_security_config.xml` 只放行 `127.0.0.1`/`localhost`/`10.0.2.2`/`192.168.1.101` 的明文 HTTP，公网域名仍强制 HTTPS。当前仅限同一 Wi-Fi 局域网使用，离开家庭 Wi-Fi 或路由器重分配局域网 IP 后需改用新 IP（或部署公网 HTTPS 域名）。

### 5.2 以后若要搬到公网服务器（可选建议）

1. 服务器安装 Node ≥ 22.5（不要装在 C 盘；数据目录放到数据盘如 `D:\zlk-server-data` 或 Linux `/var/lib/ziliaoku`）。
2. 配置反向代理（Nginx / Caddy）将域名（如 `api.uucampus.site` 或复用 `dl.uucampus.site` 的子路径）HTTPS 转发到 `127.0.0.1:39760`：
   - 必须开 **HTTPS**（密码、Bearer token 不能裸奔公网）。
   - 调大代理请求体上限（如 `client_max_body_size 80m;`）以容纳云盘上传与 PDF 下载。
   - 若只给 App 用，`ZLK_HOST=127.0.0.1` 只监听本机回环，由 Nginx 对外，安全面最小。
3. 用进程守护（PM2 / systemd / NSSM）常驻：
   - 启动参数示例：`node --env-file=.env server/start.mjs`，工作目录设为仓库根目录。
   - 备份：定期备份 `$ZLK_DATA_DIR` 下的 `zlk-cloud.db`（WAL 模式，建议先 checkpoint 或用 SQLite 在线备份）与 `files/` 目录。
4. 客户端接入：在 App「云端中心 → 云端服务地址」填 `https://你的域名` → 点保存并测试连接 → 注册/登录。Web 构建也可通过客户端内设置配置，无需改代码重打包。
