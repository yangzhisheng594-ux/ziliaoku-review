# 更新日志

## 4.4.29 2026-12-26（Windows·已装本机 · Android·已装一加 13）— 原生悬浮卡逐字流式 + 雨课堂补全

- 课程中心不再只认 PPT：收录条件改成「有 PPT 或测验/试卷」。2026 秋《鱼类学实验》之前只有实验和随堂测验、没有 PPT，整门课被过滤掉；现在会显示在列表里（0 份课件 · 1 份测验/试卷）。
- 课程详情新增「测验与试卷」区：逐条列出 leaf_type=5 的测验/试卷，标明「已开放回顾 / 老师没开放」；开放的可以导出 Markdown（题干、我的作答、分数，老师开放答案时才有正确答案和解析），没开放的按钮置灰并直接写原因。
- 试卷导出只读、不绕过权限：先看 `/v/exam/cover` 的 `show_perm`、是否交卷、公布时间，通过后才去换考试域凭证读 `show_paper` / `problem_results`；`show_answer=false` 不写答案和解析；旁听生被考试域拒绝时按原话提示。
- 重修课/课程中心找不到的课：课程中心顶部粘贴浏览器里的课堂报告、课件或试卷链接，课堂链接直接读出课件下载，试卷链接直接导出题目。链接解析补了「不认识的 URL 把 15 位以上长数字当课堂 ID 逐个试」的兜底。
- 课堂每节课标题旁新增「导出习题」：导出这堂课有权查看的随堂题、我的作答、正确答案/解析（之前已做，随本包一起交付）。
- 修账号残留：切换雨课堂账号、登录失效时清空直连课件、链接输入框、习题和试卷导出状态，不再残留上一个账号的内容。
- 已知限制：图片题封面图（`content.cover`）暂不导出；当前账号的测验全部被老师关闭回顾，试卷成功解析只用按公开协议结构的单测验证过，等碰到「开放回顾且非旁听」的真实试卷再复核字段。
- 验证：连接器 Python 单测 34/34（含新增 `test_exam_export.py`、链接导入与课程筛选回归）；`tsc -b` 0 错；vitest 744/744（94 文件）；真实账号跑 `get_recommended_student_courses` 59 门课，鱼类学实验 `exam_count=1` 正常露出；`/lessons?classroom_id=25528389` 返回「鱼类学实验随堂测验四 · 老师没有开放这份测验/试卷的回顾」；关闭回顾的 2377499 在拿凭证前即被拒。
- 状态：Windows NSIS 安装包 `资料哭_4.4.29_x64-setup.exe`（20.72 MiB / 21,726,373 bytes / SHA-256 `D73D2285D1C7D4219A4B0053F6949188E658DF9E0BD4E71A50560768CCB3FF09`），静默覆盖装到本机 `D:\资料哭`；启动后 `ziliaoku.exe` 4.4.29、连接器在线（杨志胜），新接口实测返回正确。整改方案见 `docs/qa/雨课堂功能整改方案.md`。
- 安卓端同版改动：原生悬浮卡逐字流式。旧实现 `FloatingBallService` 收到 SSE 增量后每 90ms 调 `renderMessages()` 重建整个对话列表，一次把攒下的 3–6 个字画出来，看着「一段一段蹦」；现在增量只追加进 `streamReceived`，由 16ms 节拍器（`STREAM_TICK_MS` / `streamTickRunnable`）按 `FloatingBallLogic.typewriterStep(backlog)` 推进 `streamingText`：欠账 ≤4 字每拍 1 字（≈60 字/秒），欠账多时 `min(12, max(2, backlog/5))` 追赶；`paintStreamDraft()` 只改草稿那一条 TextView（`streamDraftView`），不再重建列表；卡片折叠时 tick 继续推进、展开由 `renderMessages()` 接着画；停止/结束/新请求走 `resetStreamDraft()` 清回调与状态。`FloatingBallLogicTest` 新增 `typewriterStepKeepsOneCharPaceAndCatchesUp`。
- 安卓端验证：`npx tsc -b` 0 错；`npm run test:unit` 94 文件 744/744；`gradlew :app:compileUniversalDebugKotlin :app:testUniversalDebugUnitTest --tests FloatingBallLogicTest` BUILD SUCCESSFUL；`build-android-local.ps1` 成功（build-4429.log，前端 index-B4LPLhAH.js）；`loop.mjs --gates apk,device --no-checkpoint` 2/2 PASS（r010）。真机录屏逐帧统计（25fps 抽帧、草稿区暗像素计数）：流式期间从 13.06s 到 17.22s 几乎每个 40ms 帧都 +30～+100 连续增长，没有停半秒再整段跳。
- 安卓端真机确认（一加 13，192.168.1.100 → 局域网 192.168.1.101:7777，4.4.29 装后 09:23:43）：冷启模型按需加载 `COLD ensure=35.0s` 后回复上屏；原生悬浮卡「继续呀」一轮 262 字 `headers http=200 after=45ms` → `first-chunk 1091ms` → `chunks=164` → `done-marker after=7009ms` → `render-done chars=262`（SSE 平均 1.6 字/chunk，与旧 90ms 节拍一次画 5 字对比明显）。顺带补上 4.4.26 遗留的「原生卡红键停止」点验：`stop-tap busy=true` → `cancel-entry 局域网` → `cancel-headers http=200 after=74ms` → `cancel-done`，网关记 `CANCEL requested` / `CALL CANCEL after=1.1s`，卡片立刻落「已停止。」。演示录屏：`D:\资料哭\资料哭-4.4.29-逐字流式演示.mp4`。
- 安卓端状态：APK `资料哭-4.4.29-android-arm64.apk`（33,293,489 bytes / SHA-256 `28E7967ED87D880272875E1309AE9E139D5B810BC66EE6F0084CC84FBB82993B` / versionName 4.4.29 / versionCode 4429 / 证书同 4.4.28 `ad415d8a…364f`），由 loop device 门禁 `adb install -r -g` 覆盖装到一加 13。本包同时含同在 `v4.4.29` 的雨课堂前端改动（tsc/vitest/连接器单测全绿，Windows 已真账号验证；安卓端未逐页点验）。已知边界：逐字每拍对整段 `markdownToSpannable` 重解析，2000 字以上长回答性能未压测；停止不等服务端回执，客户端立即落「已停止。」；`network_security_config.xml` 明文白名单仍写死 192.168.1.101（换 IP 需同步）。

## 4.4.28 2026-12-26（实验·待测）— 配对显示真实手机名 + 组件样式门禁清零

- 设备名：`AiBridge.kt` 新增 `@JavascriptInterface deviceName()`（读系统设置 `Settings.Global.DEVICE_NAME`，读不到回退 `Build.MANUFACTURER + Build.MODEL`）；`gatewayPair.ts` 新增 `deviceNameFromBridge`，`pairGatewayDevice` 发配对请求时优先带原生桥名字、其次 UA 识别 —— 修 WebView 缩减 UA 认不出型号、配对后设备名一律「手机」的问题。`gatewayPair.test.ts` 加 1 条（共 5 条）。
- 样式门禁：`FloatingBall.css` 语音 HUD 原先写死的 rgba/#fff/z-index/px 字号改成 `theme.css` token（`--c-fb-voice-*`、`--c-fb-white`、`--z-30`、rem 字号），观感不变；`designTokens.test.ts` 4/4 过（3 条历史红灯清零，全量单测 744/744）。
- 状态：APK 已出（4.4.28 / 4428），07:55:26 由 device 门禁 `install -r -g` 覆盖装一加 13；真机配对日志 `PAIR claimed name='志五的一加 13' rpm=40 tail=2mNc`（不再是「手机」），旧「手机」令牌停用后 401、新令牌 200 + 流式聊天成功；面板 UI 内置浏览器视觉验收通过；4.4.28 装机后真机补测：App 内用新令牌聊天成功、发 `ddl` 裁工具生效（网关日志 `tools=8`，全量是 25）、局域网入口不可达时自动换公网隧道成功（`entry label=局域网` connect-fail → `entry label=公网隧道` http=200，网关侧 `IN 127.0.0.1`）；剩余 3 项待补：原生悬浮卡 + 红键停止、失败气泡「重新取结果」、蜂窝 5G 实测。

## 4.4.27 2026-12-26（实验·待测）— 设备配对下发令牌 + 面板令牌管理（换令牌不重装）

- 网关配对协议（`controller.py`）：面板登录后 `POST /tokens/pair-code` 生成 8 位一次性配对码（10 分钟有效，错码按 IP 限速）；`POST /agent/pair` 用配对码换设备令牌（`secrets.token_urlsafe(32)` 落 `tokens.json`，名字取手机型号，重复自动加后缀）。
- 面板令牌管理（`controller.py` HTML）：新增「手机令牌」卡片 —— 生成配对码（直接显示大号 8 位码）、令牌列表（名字/尾号/限流/启用状态）、启用/停用（`POST /tokens/set`）、吊销（`POST /tokens/revoke`）。
- APK 不再内置网关令牌：删掉 `build.gradle.kts` 的 `zlkGatewayKey()` + `BuildConfig.ZLK_GATEWAY_KEY`、`FloatingBallService.DEFAULT_KEY`；`readAiConfig` 没配对时 Key 就是空串。`localGateway.ts` 的 `LOCAL_GATEWAY_API_KEY` 恒为空串（不再读 `VITE_ZLK_GATEWAY_KEY`）。
- 手机配对入口：`ModelPage.tsx` 新增「设备配对」区 —— 输入 8 位配对码 → 调 `gatewayPostText` POST `/agent/pair`（安卓走原生桥 `ZlkAi.post`，自带局域网→公网候选）→ 拿到的令牌走 `writeClassAiConfig` 存进 Keystore 加密的 `apiKeyEnc`，窗口链路和原生悬浮卡共用。新模块 `src/lib/agent/gatewayPair.ts`。
- 未配对提示：TS 悬浮窗/`classAi`、原生悬浮卡遇到「本机网关 + 空令牌」直接提示去 设置 → 模型 → 设备配对；`ensureDefaultModelPreset` 不再自动写内置 Key（旧版已吊销 Key 自动清空），已配对令牌/手填 Key 原封不动，平台默认入口（回环↔局域网）继续纠正。
- 测试：新增 `gatewayPair.test.ts` 4 条；`floatingBall.test.ts` 预设用例按 4.4.27 语义更新；`npx tsc -b` 0 错；Kotlin `compileUniversalDebugKotlin` + `FloatingBallLogicTest` 通过；网关 `py_compile` 通过。
- 状态：APK 已出（4.4.27 / 4427），07:17 覆盖装一加 13；真机配对、吊销旧内置令牌后手机仍可聊天通过。

## 4.4.26 2026-12-26（实验·待测）— 审查遗留收口：重新取结果 / 原生卡停止 / 裁工具 / 去写死 IP / 网关排队上限 / 取消别名

- 「重新取结果」按钮（TS）：悬浮球失败气泡（status=failed 且带 turnId）下多一个按钮 —— 调 `GET /agent/turn/<id>`：done → 气泡换成答案并补进模型历史；error/incomplete → 换成对应提示；pending → 提示还在算；missing → 提示没送到或过期。同一时间只取一个（retryingId 防连点），样式 `.fb-retry-result`。
- 原生悬浮卡用户取消入口（Kotlin）：`FloatingBallService` 发送键两态（空闲蓝「↑」/ 回复中红「■」）；点停止 = 置 cancel 标志 + disconnect 当前连接 + 后台 POST `/agent/cancel/<callId>`，立即落「已停止。」气泡；`cardTurnSeq` 挡掉停止后迟到的增量与回包。`requestChat/postOnceChat` 把 `isCancelled/onConn` 传给 GatewayTransport，KIND_CANCELLED 统一映射成「已停止。」。
- 按意图裁工具（P2-③）：`tools.ts` 新增 `TOOL_INTENT_GROUPS`（8 组：课表/待办考试/复习/资料笔记/记账/记忆/发帖/手机）、`selectAgentToolNamesForText`、`openAiToolSpecsForText`；`agentLoop` 每轮按 `userText` 只下发相关工具，一组都没命中回全量 25 个（宁可不裁不可错裁）。
- 去写死 192.168.1.101（P2-⑤）：TS `localGateway.ts` 读 `VITE_ZLK_GATEWAY_LAN`（缺省 192.168.1.101:7777），任意 `http://主机:7777` 也认作局域网网关并给公网兜底；Kotlin `BuildConfig.ZLK_GATEWAY_LAN`（build.gradle.kts 从 env/.env.local 读）替换 `FloatingBallLogic.gatewayCandidates/gatewayLabel` 与 `FloatingBallService.DEFAULT_ENDPOINT`、回环地址自动替换。注：换到非 192.168.1.101 的 IP 时，`network_security_config.xml` 的明文白名单要同步加该 IP（Android 不允许 IP 段通配）。
- 网关排队位次 + 并发上限（P2-⑥）：`controller.py` 新增 `_inflight_enter/_leave/_ahead`；`_proxy` 进队，同时在飞超过 `ZLK_INFLIGHT_MAX`（缺省 8）直接 503 `gateway_busy` + `Retry-After: 5`；流式在 200 头后发 `: zlk-queue ahead=N`，保活线程发现位次变化再播报；`_call_start(cid, turn)` 记 turn。
- 取消接口别名：`POST /agent/turn/<id>/cancel` 与 `/agent/cancel/<callId>` 共用一套逻辑（`<id>` 是 callId 直接取消；是 turn id 则扫 `calls/` 里 `turn==id` 的调用一起取消）。
- 测试：`tools.test.ts` 新增 3 条裁工具断言（7/7 过）；`FloatingBallLogicTest` 新增 `gatewayLanAddressIsConfigurableNotHardcoded`；tsc 0 错；网关 `py_compile` 过、排队/上限隔离脚本验证（3 槽：0/1/2 入队、第 4 个拒、前面的走了位次递减、leaving 后清空）、真网关冒烟 `/v1/models` 200。
- 状态：APK 已出（4.4.26 / 4426），07:04 覆盖装一加 13；真机点按未做。

## 4.4.25 2026-12-26（实验·待测）— 审查遗留四件：结构化错误 / 令牌换发限流 / 链路合并 / 幂等取消

- 网关令牌体系（P1-8）：`controller.py` 新增 `tokens.json`（每令牌独立 rpm + enabled，热重载）；模型接口只认令牌，旧 Key 只留作面板登录并被吊销；401 回结构化 `error.code`（missing_key / invalid_key / key_revoked），超限 429 + `Retry-After`。新令牌 app-main-4425 不进 git：仓库根 `.env.local`（已 gitignore）→ vite 读给 TS、build.gradle.kts 读给 BuildConfig，旧安装启动自动迁到新令牌。
- 结构化错误（P1-7）：TS 新增 `agentError.ts`（AgentError：kind/http/entry/phase/delivered/retryAfter，retryable）；`classAi.ts` 抛 AgentError、原生 `window.__zlkAiError(token, json)` 回结构化失败；Kotlin 统一 `GatewayTransport.Failure` 并转成同一份 JSON。悬浮卡气泡记 status（complete/failed/cancelled）、source（local/gateway/cloud/model）、errorKind、turnId。
- 唯一传输层（P2）：新建 `GatewayTransport.kt` —— 窗口链路（AiBridge）和原生悬浮卡（FloatingBallService.requestChat / fetchTurnRecord）共用一份候选入口、等头超时、看门狗、SSE 和错误文案；删掉 AiBridge 里旧的一套和 requestChatOnce。
- callId 幂等 + 取消：手机带 `X-Zlk-Call`（轮次 id 派生）；网关 `calls/<id>.json` 存档，答完再来直接回放（`zlk_replay`）、跑着 409 `call_running`、已取消 409 `call_cancelled`；流式每轮检查取消；新增 `GET /agent/call/<id>`、`POST /agent/cancel/<id>`；TS 停止按钮调 cancelGatewayCall，网关立刻停手并记 `CALL CANCEL`。
- 顺手修：agentLoop 系统提示日期改用本地日期（以前 UTC，早 8 点前差一天）。
- 网关补一刀：手机点停止常常先断连接、几十毫秒后才到 `/agent/cancel` —— 客户端已断但 cancel 标记已到，同样按「用户已取消」落盘（以前会记成「客户端已断开」）。
- 状态：APK 已出（4.4.25 / 4425）；06:36:25 覆盖装一加 13。真机：同 Wi-Fi `entry label=局域网` → `headers http=200 after=51ms`（新令牌通过）→ 流式 36 块完成；长回答点停止 → 原生 `cancelled user-stop` + `js-callback kind=cancelled http=- phase=stream delivered=0`，网关 `CANCEL requested`。详见 `资料哭-4.4.25-验收记录.md`。

## 4.4.24 2026-12-26（实验·待测）— 找到真凶：Android 17 本地网络权限

- 4.4.23 真机 ZlkTrace 实锤：手机先连局域网 `http://192.168.1.101:7777`，1.5 秒后 `connect-fail SocketTimeoutException`，才换到公网隧道；但手机 shell `curl` 同一个地址 15ms 就通（401）。
- 查 appops 看到 `ACCESS_LOCAL_NETWORK: ignore`——Android 17（targetSdk 37）起，访问局域网要运行时权限 `ACCESS_LOCAL_NETWORK`（NEARBY_DEVICES 组），没给就被系统拦到连接超时。
- 修复：AndroidManifest 声明该权限；MainActivity 启动时没授权就弹系统授权框（请求码 4703）。用户点「允许」后，同 Wi-Fi 直接走局域网，不再绕公网隧道。
- （含 4.4.23 全部改动）状态：APK 已出（4.4.24 / 4424）；真机验收结果见 `资料哭-4.4.24-验收记录.md`。

## 4.4.23 2026-12-26（实验·待测）— 同 Wi-Fi 真的走局域网了

- 4.4.22 在手机上发消息前会先「探活」一次电脑（1.8 秒），探不通就整轮锁死公网隧道。真机实测：同 Wi-Fi 下两轮都落到了公网，第二轮公网隧道 20 秒没回响应头直接超时。
- 现在不发消息前探活了，配置里的局域网入口直接发（电脑端由原生按「局域网 → 公网」顺序、只在连不上时换路）。安卓候选里没意义的 127.0.0.1 也去掉了。
- 等答案时时能看到卡在哪一步：正在查课表… / 等你确认：… / 工具用完了，等模型接着说… / 正在整理答案…。
- 点停止后旧回答的尾巴不会再串进新气泡。
- （含 4.4.22 的版本号文件）状态：已装一加 13（4.4.23 / 4423，06:00:49）；真机实测局域网候选已生效，但被 Android 17 本地网络权限拦到 1.5 秒超时、换公网隧道；已由 4.4.24 修掉。

## 4.4.11 2026-12-25（实验·待测）— 全屏按住说话：豆包呼吸灯

- 点右上角放大到全屏后按住说话，底部出现豆包同款呼吸灯：一大片椭圆蓝光跟着说话声鼓胀收缩，中间一行「松手发送，上移取消」，下面 51 根对称的圆头细白条（安静时是一排小点，说话时中间鼓起、两头淡出），声波下面一颗半透明圆点。
- 尺寸、颜色、间距按豆包录屏逐帧量的；原来的大号识字和粗声波去掉了。
- 只改全屏。悬浮窗小卡片里还是输入框那条蓝色语音条。
- 状态：APK 已出（4.4.11 / 4411）。构建时手机不在同一局域网、ADB 连不上，没自动装，用文件卡片发给你；未真机点验。

## 4.4.10 2026-12-25（实验·待测）— 悬浮窗长按输入框：语音条直接变成输入框

- 修 4.4.9 的两个问题：语音条比输入框大一圈、盖在上面是第二层（底下的字透出来）。
- 现在卡片里长按输入框，输入框本身就变成蓝色语音条：一样宽、一样高、一样圆角，输入框藏起来，右边发送键原位不动，就一层。识别出来的字和声波都在条里画。
- 状态：已装一加 13（4.4.10 / 4410）；未真机点验。

## 4.4.9 2026-12-25（实验·待测）— 悬浮窗长按输入框：语音条缩到输入框大小

- 把一大坨的蓝胶囊缩成输入框那一行的尺寸和位置，提示改成上方小字，声波收成中间聚拢的细白条。
- 状态：已装一加 13（4.4.9 / 4409）；用户实测后反馈还是偏大、还是两层（促成了 4.4.10）。

## 4.4.8 2026-12-25（实验·待测）— 分清两种语音特效：悬浮窗=千问胶囊，全屏/App 内悬浮球=豆包大面板

- 悬浮窗（没放大）里按住说话只出千问那种蓝色胶囊；只有点右上角放大全屏，或打开资料哭 App 里的悬浮球，才出豆包大特效。修掉之前悬浮窗小卡片也弹整屏大特效的问题。
- 状态：已装一加 13（4.4.8 / 4408）；用户实测反馈胶囊太大（促成了 4.4.9）。

## 4.4.7 2026-12-25（实验·待测）— App 内悬浮球长按说话修好，语音特效跟到输入框

- 在资料哭 App 里点开悬浮球，长按输入框能说话了：原来走系统语音服务（这台手机没有，静默失败），改为本机离线识别，边说边出字、上移取消；卡片底部出豆包式语音条。
- 悬浮窗的语音特效原来固定贴在屏幕最底，改到输入框位置；一大一小两种样式分开。
- 状态：已装一加 13（4.4.7 / 4407）；后续被 4.4.8 纠正形态。

## 4.4.6 2026-12-25（实验·待测）— 按住说话有动画了：悬浮球=千问胶囊，展开=豆包面板

- 4.4.5 长按只有输入框蓝边太干，加上两种语音特效：没展开时是蓝色胶囊条 + 跳动的白声波 +「松手发送，上移取消」；展开后是大面板 + 实时识别大字 + 大号声波。上滑取消时提示变「松开 取消」。
- 声波跟着说话音量动。
- 状态：已装一加 13（4.4.6 / 4406）；后续被 4.4.7 / 4.4.8 / 4.4.11 迭代。

## 4.4.5 2026-12-25（实验·待测）— 按住说话改为本机离线识别

- 悬浮卡片输入框长按开始听、边说边出字、松手定稿写回输入框；上滑取消。扇形「说话」/长按胶囊：说完自动发。
- 这台一加 13 没有可用的系统语音识别，原来长按必失败；改用 App 自带的离线语音模型（约 121MB，没装时卡片底部有下载链接）。
- 顺带修了电脑端模型网关被回收、退出 App 后连不上千问 35B 的问题：网关和看门狗重新拉起，并设了开机自启。
- 状态：已装一加 13（4.4.5 / 4405）；未真机点验。
## 4.4.4 2026-12-25（实验·待测）— 问这一屏真截屏自动发 / 长按说话与输入框长按听写 / 悬浮胶囊设置页 Mika 化

- **来源**：用户对 4.4.3 提三点：① 胶囊「问这一屏」没截屏、没自动发进 AI 对话框；②「说话」要长按（松开自动发/结束），并照豆包做「长按输入框直接语音转文字」；③ 悬浮胶囊设置页太复杂，要跟 Mika 一致。
- **问这一屏真截屏**：`ZlkAccessibilityService.kt` 新增 `takeScreenShot(callback)`（API 30+ `takeScreenshot` + HardwareBuffer→ARGB_8888）+ `zlk_accessibility_service.xml` 加 `android:canTakeScreenshot="true"`；`FloatingBallService.askScreen()` 重写——点下去先 `cancelIdle`/取消贴边、把自己的窗口 `INVISIBLE`，延迟 180ms 调无障碍截整屏，回调后恢复可见；成功则在后台线程压全图 JPEG(1024/72) + 缩略图(480/58) + `LocalOcr` 文字，主线程 `expand()` 后 `startQuery(...)` 自动发送（`requestChat` 先发多模态 `image_url` data-url，服务端不识别图片时退回纯文字+OCR，`renderMessages` 在用户消息上显示缩略图并把 `image` 存进 `chat_history`）；截不到才退回原读屏文字 `fallbackAskScreenByText()`（无字提示「这一屏没截到…」）。
- **长按说话 + 输入框长按听写**：原生 `startSpeech(byTouch, intoInput)` 统一收音：扇形「说话」= 说完静音自动发；长按胶囊 320ms 松手 `stopListening()` 后识别结果自动发出（去掉贴边收起时不能长按的限制）；原生卡片输入框长按 `beginDictation()`/`endDictation(cancelled)` 把识别文字写回输入框不直接发。App 内 React 悬浮球输入框长按走新 `DictationBridge.kt`（系统 SpeechRecognizer，结果经 `window.__zlkDictationEvent` 回传）：按住 320ms 开听、松手收尾，partial 显示在 placeholder「正在听：…」，final 填入输入框；`FloatingBallWindow.tsx` 加 `onPointerDown/Up/Cancel/Leave` 与 `canDictate` 降级。
- **悬浮胶囊设置页 Mika 化**：`NotifyCapsulePages.tsx` 的 `CapsulePage` 照 Mika `CapsuleSettingsScreen` 收缩为三段——单选行「关闭/一直显示」→「点开胶囊后的入口」行 →「样子」（静置不透明度 10–100% 步 5 滑杆、卡片大小 小/标准/大/特大 滑杆）→ 三个开关（贴边自动隐藏 / 全屏时隐藏胶囊 / 允许添加到快捷设置）+ 页脚灰字「保持后台运行」；`shared.tsx` 新增 `RadioRow` 与 `StepSlider`（`Settings.css` 配套样式）；「长按胶囊直接说话」挪到 `CapsuleEntriesPage`（Mika 的 CapsuleEntriesScreen 位置）；`AgentPage.tsx` 搜索关键词同步更新。
- **真机联调顺手修的两个原生 bug**：① 4.4.2 贴边探头点一下会被系统补发同一根手指的 `ACTION_OUTSIDE`，刚 `untuckBall()` 就被当成「点球外」立刻 `tuckBall()` 回缩，第二次点不到 → `attachBallGestures` 的 `ACTION_OUTSIDE` 若坐标落在当前窗口范围内则忽略；② 扇形半径 96dp/步进 28° 时文字胶囊互相压住（「问这一屏」被「说话」盖掉半截）→ 照 Mika `ArcLayout` 改半径 124dp（≥6 个 165dp）、跨 150°（≥6 个 160°），量完控件尺寸后整段上下平移到安全区。
- **版本**：`package.json`、`tauri.conf.json`、`Cargo.toml`、`Cargo.lock`、`build.gradle.kts` 升 4.4.4 / 4404；`releaseNotes.ts` 顶部加 4.4.4 三条。
- **验证**：`npx tsc -b` 0；`npm run test:unit` 89 文件 701/701；`E:\zlk-build\build-android-current.ps1` 成功。真机（一加 13，4.4.4/4404，已开无障碍「资料哭 手机操控」含截屏能力）：① 贴边探头点一下唤醒到 `(1248,403)` 不再立刻回缩，再点弹扇形，新扇形 5 个 pill 无重叠（`23-arc3.png`）；② 点「问这一屏」日志 `askScreen svc=true` → `shot bmp=true 1440x3168` → `full=41843 thumb=12987` → `expand()` + `startQuery display=问这一屏`，1.2s 截图 `24-ask12.png` 可见用户气泡上方已带当场截下的缩略图并自动发送、显示「正在思考…」；因当时本机网关 7777 未监听，回复停在等待/随后「没连上」（截图 `25-ask-after.png`；旧 `07-me` 历史里也有同一句），多模态回复需网关在线才能看到。**未真机点验**：长按胶囊说话、卡片/React 输入框长按听写（无语音输入条件，以编译+单测+代码为准）、悬浮胶囊设置页真机截图（点行时用户正在使用手机/被拉起抖音，未截到；以 `tsc`+`test:unit` 为准）。
- **出包**：APK `D:\资料哭\资料哭-4.4.4-android-arm64.apk`，**33,256,625 B**，versionName 4.4.4 / versionCode 4404，SHA256 `99C2E7D2C6BE82C206EB1FF5143AB0739AA1AE57C39C634F621B3D2CFBC56FD7`；已无线 `adb install -r` 装到一加 13（`lastUpdateTime` 2026-12-25 09:46:51）。

## 4.4.3 2026-12-25（实验·待测）— 49 条小 bug 全量修：假开关清掉、真开关接通

- **来源**：用户要求按上一轮只读审计列出的 49 条「令人糟、使用体验不佳的小 bug」按方案 B 全修，未修到的要说明，并直接出包装一加 13 测试。
- **悬浮胶囊三套开关合一（TS + 原生）**：`mikaSettings.ts` 的 `CapsuleMode` 收敛为 `off | always`（删假选项「有任务时显示」），新增 `normalizeCapsuleMode`，默认 `always`；`saveMikaSettings` 广播 `zlk-capsule-changed`；`floatingBall.ts` 新增 `reconcileCapsuleMode`（旧默认 off + 旧悬浮球默认开 → 迁移 always；明确关过 / 原生先关 → off）、`syncAvatarToNative`、`setNativeTileEnabled / readNativeTileEnabled`；`main.tsx` 启动合并本地与原生状态再同步；`SettingsPage.toggleFloatingBall`、`AgentPage.mutate`、`CapsulePage` 统一写 `capsule.mode` + 同步原生；`FloatingBallBridge.kt` 的 `start/stop/setCapsuleConfig/getCapsuleMode` 全部走 `capsule_mode`（旧 tasks 归一 always），`ACTION_RESTORE` 同时写 `capsule_mode=always`；`MainActivity.onResume` 补 `capsule_mode != off` 才起服务；`FloatingBallService` 新增 `capsuleEnabled()/shouldShowBallNow()`，关胶囊/全屏隐藏时收球、重新打开时补显。
- **界面假开关清掉，改成真实现或老实标「未接入」**：`NotifyCapsulePages` 删除「设为默认数字助理 / 用内置助手一键设置」假入口组，关闭胶囊时隐藏样式/入口/快捷设置，入口选择去掉无独立流程的「教资料哭」，删入口页重复的「长按直接说话」与「自动出现 看进度/看结果」假行；`SystemPages` 权限页精确闹钟改读真状态 + 专用 `ACTION_REQUEST_SCHEDULE_EXACT_ALARM` 跳转（`MainActivity.PowerBridge` 新增 `exactAlarmAllowed/openExactAlarmSettings/notificationListenerEnabled/openNotificationListenerSettings`），监听 `visibilitychange` 返回自动刷新，通知使用权标「未接入」；手机操作页无线调试/Shizuku、跳过广告、口袋黑屏、自主模式、操作节奏/按应用、应用禁用拦截、文件夹访问全部改 InfoRow 标「未接入」，App 列表去掉 60/30/40 截断并加搜索框；高级页插件/运行环境/清理/重置/Root/脚本联网改「未接入」，环境变量与代理注明仅本机保存不生效；`ExtPages` MCP 测试改用真握手 `mcpTest.ts`（JSON / SSE `data:` / 批量数组 / error / HTML / 空响应都正确判失败，stdio/OAuth/内网 HTTP 预检拦截），MCP 页标「工具调用 未接入」，技能「复制一份改」用 `uniqueSkillCopyName` 生成不重名副本、说明改写「启用后最多 3 条写进系统提示词」，消息渠道去掉假「已连接」标「未接入 · 已存令牌」并注明令牌本机明文；`ModelPage` 删除 5 个假 Token tab 改真实累计用量，Key 文案「加密保存」改「明文存在本机」，用途/上网/高级设置全部改 InfoRow 标「未接入」；`LookPages` 语言去掉 English，备份文案改诚实（不加密、不含 API 密钥和令牌，列清会备份/不包含清单）。
- **真生效的三件事**：① 技能进提示词——`agentLoop.ts` 新增 `skillsPrompt` 参数、`FloatingBallWindow` 传入 `buildSkillsPrompt(loadMikaSettings().skills)`（启用且 enabled 最多 3 条、每条正文 400 字）；② Token 用量——`modelClient.ts` 解析服务商 `usage`（含 `prompt_tokens_details.cached_tokens`）并在成功调用后经 `usageAfterCall` 写回 `zlk.agent.mika.v1`；③ 原生新能力——新建 `CapsuleTileService.kt` 快捷设置磁贴「悬浮胶囊」（Manifest 注册 `BIND_QUICK_SETTINGS_TILE` + `QS_TILE`）点一下开关胶囊；`ZlkAccessibilityService` 订阅 `typeWindowsChanged`，按活动应用窗口是否铺满整屏上报 `FloatingBallService.setSystemFullscreen` 实现「全屏时隐藏胶囊」（只判全屏不读内容）；自定义 Logo 经 `setCustomAvatar` 写 `filesDir/float_avatar.png`，原生球/探头立即换图（恢复默认删文件），React 悬浮球三处头像也改用设置里的 Logo；原生胶囊待办原话 `takeFloatBallPendingQuery` 在悬浮球挂载时取走自动发送。
- **未修 / 仍标注未接入（明确说明）**：未新增 `NotificationListenerService`（通知使用权只标未接入）；未做 `VoiceInteractionService` 默认数字助理；MCP 工具调用、消息渠道网关、脚本运行环境/Root/代理、模型备用/模型组/思考强度/上下文压缩/联网搜索、自主模式/按 App 节奏/禁用拦截、文件夹选择器均未接调用（界面已诚实标注，不再假装生效）；原生扇形靠顶/底重叠、贴边探头按下瞬跳、busy 静默无停止钮、语音无状态、键盘弹起时放大按钮失灵/状态栏颜色不还原、输入法回车换行、拖手柄顶进状态栏、清空对话无确认、原生与 Web 两套模型配置等上一轮标为「可留未修」的项本轮未动。
- **版本**：`package.json`、`tauri.conf.json`、`Cargo.toml`、`Cargo.lock`、`build.gradle.kts` 升 4.4.3 / 4403；`releaseNotes.ts` 顶部加 4.4.3 两条。
- **验证**：`npx tsc -b` 0；`npm run test:unit` 89 文件 701/701（新增 `mcpTest.test.ts` 4 条 + `mikaSettings.test.ts` 4 条 + `floatingBall.test.ts` 4 条）；首次 Gradle 编译 Kotlin 报 `ZlkAccessibilityService` 的 `event.type` 未解析，改 `event.eventType` 后 `E:\zlk-build\build-android-current.ps1 -SkipRust` 成功（前一步已重编 Rust so 内嵌新前端 `index-XPr0GA3T.js`）。真机（一加 13，4.4.3/4403）已装并启动：`mCurrentFocus=com.ziliaoku.app/MainActivity`，无 `AndroidRuntime` 崩溃，更新弹窗显示「更新到 4.4.3（实验）」两条；`dumpsys package` 已注册 `CapsuleTileService`（`BIND_QUICK_SETTINGS_TILE`）。**未逐一真机点验**：磁贴开关、全屏隐藏、自定义 Logo、MCP 真握手、Token 用量累计、技能进提示词（以代码 + 单测为准）。
- **出包**：APK `D:\资料哭\资料哭-4.4.3-android-arm64.apk`，**33,248,433 B**，versionName 4.4.3 / versionCode 4403，SHA256 `7660CF715ACD6B8B90C87EA2F402F37A01046A01D2DD35C486221C5105591209`；已无线 `adb install -r` 装到一加 13（`lastUpdateTime` 2026-12-25 08:38:46）。

## 4.4.2 2026-12-25（实验·待测）— 贴边隐藏重做：沙僧探头 logo（20% 极淡）+ Mika 收起细节

- **来源**：用户反馈 4.4.1 贴边隐藏「非常非常糟糕」，要求照 Mika 重看；实在不行改成「沙僧探头」logo，并且非常非常淡。
- **对照 Mika**：`CapsuleEdgeContent.kt` 是 20dp 白玻璃半圆 + 1dp `ink2` 描边 + 12dp chevron，整块按 `CapsuleFade`（默认 `P40`）变淡；`CapsuleCardContent.kt` 收起是 `CARD_OUT_MS=180`、`CARD_FROM_SCALE=0.6`；`CapsuleThreadOps.kt` 先播缩小淡出、下一帧换半圆；`CapsuleRender.kt` / `CapsuleControls.kt`：点球外立即收起（`shouldTuckOnOutside`），点半圆只 `wake()` 唤醒球、不直接弹扇形。
- **贴边外观改成「沙僧探头」**：`FloatingBallService.kt` 的 `EdgeSliverView` 不再画灰白半圆+箭头，改为把 40dp 沙僧圆头像（`R.drawable.ic_float_avatar`，38dp 圆形裁切 + 1dp 白边）圆心压在屏幕实边上，只露出靠屏内的半张脸（20dp）；透明度独立降为 `edgePeekAlpha = min(idleAlpha, 0.20f)`（默认 20%，比球体静置 40% 更淡），出现时从 0 淡入 200ms，不再闪全亮。
- **收起动效对齐 Mika**：`TUCK_ANIM_MS` 260→180ms，缩放 0.55→0.6（`CARD_OUT_MS=180` / `CARD_FROM_SCALE=0.6`），190ms 后 `commitTuck()` 换探头；`commitTuck()` 先 `view.alpha=0f` 再淡到 `edgePeekAlpha()`。
- **交互对齐 Mika**：`attachBallGestures` 处理 `ACTION_OUTSIDE`——贴边且未收起时点球外立即 `tuckBall()`（展开/扇形/忙/说话时不收）；点贴边探头只 `untuckBall()` 唤醒完整球并 `scheduleIdle()`，不再同一次点击直接弹扇形（第二次点球才弹）；从探头状态按下不触发长按说话。
- **版本**：`package.json`、`tauri.conf.json`、`Cargo.toml`、`Cargo.lock`、`build.gradle.kts` 升 4.4.2 / 4402；`releaseNotes.ts` 顶部加 4.4.2 两条。
- **验证**：`npx tsc -b` 0；`npx vitest run src/lib/releaseNotes.test.ts src/lib/floatingBall.test.ts` 2 文件 19/19；`E:\zlk-build\build-android-current.ps1` 成功（前端 + `:app:compileArm64ReleaseKotlin` + R8 + 签名）。真机（一加 13，4.4.2/4402）确认：① 贴右收起后 `mAttrs=(1360,441)`、截图 `21-442-tucked.png`/`21-442-crop.png` 见极淡沙僧半脸；② 点探头只唤醒到 `(1248,441)` 且无扇形（`22-442-revealed-crop.png`），再点屏幕空白 `ACTION_OUTSIDE` 立即收回到 `(1360,441)`（`23-442-outside-tucked-crop.png`）；③ 拖到屏幕中间 `(545,2412)` 松手停住、3 秒静置仍不变；④ 拖到左边 `x=0`、静置后收进 `x=-112`，`25-442-left-crop.png` 见左侧探头。**未单独录屏验证**：180ms 缩小过程、左侧由操作者拖到贴边后自动收起的动画中间帧（终态已验）。
- **出包**：APK `D:\资料哭\资料哭-4.4.2-android-arm64.apk`，**33,248,433 B**，versionName 4.4.2 / versionCode 4402，SHA256 `829380D739320686F436EA866CF01B09AA22E832B3C4FABB0A56F0E81AFB0E57`；已无线 `adb install -r` 装到一加 13（`lastUpdateTime` 2026-12-25 07:58:12）。

## 4.4.1 2026-12-25（实验·待测）— 悬浮胶囊修正：可停屏幕中间 / 静置渐淡 / 贴边缩进半圆 / 真隐藏

- **来源**：用户对 4.4.0 反馈「以前可以在中间停留，现在怎么直接全是吸附了？也没有 Mika 那样的隐藏、颜色变淡、缩进屏幕」→ 重读 Mika `capsule/`（`CapsuleDock/CapsuleFade/CapsuleEdge/CapsuleLayout/CapsuleThreadOps/CapsuleController`）。
- **拖拽可停中间**：`FloatingBallService.settleAfterDrag()` 不再无条件吸边，只有距屏幕边 ≤12dp（`EDGE_SNAP_DP=12`）才轻吸贴边；其余位置松手原样停住并保存 `x/y`。`showBall()` 按保存位置还原，去掉旧的「靠右就回默认位」。
- **静置变淡**：`applyIdleState()` 静置 3 秒（`IDLE_FADE_DELAY_MS=3000`）后，未贴边位置 400ms（`IDLE_FADE_MS`）渐淡到设置的不透明度（`idleOpacity`，默认 40%）；按下/拖动/展开/弧菜单取消计时。
- **贴边自动隐藏（Mika 式）**：贴边且开 `hideAtEdge` 时，先 260ms（`TUCK_ANIM_MS`）朝贴边侧缩小（scale 1→0.55）并淡出，下一帧 `commitTuck()` 隐藏圆球、换成 20dp×40dp 半圆 + 箭头（`EdgeSliverView`，白玻璃底 + 1dp 描边），同时把 48dp 窗口挪到屏幕外只露 20dp（贴左 x=-112、贴右 x=sw-80），半圆按静置不透明度变淡；点半圆或拖出 `untuckBall()` 还原圆球。
- **缩进屏幕根因修复**：`showBall()` 窗口 flags 补 `FLAG_LAYOUT_NO_LIMITS`。此前 Android 会把负 x 窗口夹回 0，半圆卡在屏幕内（旧版看起来没缩进）；补后真机 dumpsys frame 实测 `[-112,937][80,1129]`。
- **扇形「隐藏」**：`hideCapsule()` 改为真正关闭胶囊：写 prefs `enabled=false` / `capsule_mode=off`、`removeRoot()`、`stopSelf()`，Toast 指路「资料哭 › 个人 Agent › 悬浮胶囊」重新打开。`FloatingBallBridge.kt` 新增 `getCapsuleMode()`；`floatingBall.ts` 新增 `readNativeCapsuleMode()`；`NotifyCapsulePages.tsx` 的 `CapsulePage` 挂载先读原生模式并 `mutate` 同步，避免旧本地值覆盖「关闭」；`floatingBall.test.ts` 新增 1 条。
- **版本**：`package.json`、`tauri.conf.json`、`Cargo.toml`、`Cargo.lock`、`build.gradle.kts` 升 4.4.1 / 4401；`releaseNotes.ts` 顶部加 4.4.1 三条。
- **验证**：`npx tsc -b` 0；`npm run test:unit` 688/688（新增 1 条）；`npm run lint` 0 error / 182 warnings；`E:\zlk-build\build-android-current.ps1` 成功。真机（一加 13）确认：① 贴左半圆 frame `[-112,937][80,1129]`，截图 `12-douyin-tucked.png` / `12-crop.png` 见贴左实边 20dp 半圆 + 向右箭头、alpha≈0.4；② 点半圆恢复到 40dp 沙僧球并展开扇形（`13-sliver-tap-arc.png`）；③ 拖到 `(580,467)` 松手后停住不吸边，静置 3 秒后窗口位置不变且头像明显变淡（`14-middle-full.png`/`14-crop.png` 对 `15-middle-faded.png`/`15-crop.png`）。**未逐一真机验证**：260ms 缩小淡出动画过程、扇形「隐藏」→ 设置页回读「关闭」链路（以代码 + 单测为准）。
- **出包**：APK `D:\资料哭\资料哭-4.4.1-android-arm64.apk`，**33,248,433 B**，versionName 4.4.1 / versionCode 4401，SHA256 `F009782254A883200EB8FC8689956F00A4661235D28272720CB9886E089DBF18`；已无线 `adb install -r` 装到一加 13（`lastUpdateTime` 2026-12-25 07:41:43）。

## 4.4.0 2026-12-25（实验·待测）— 悬浮胶囊照 Mika 重做：沙僧头像 / 真全屏 / 扇形入口 / 静置变淡与贴边

- **来源**：用户对 4.3.1 悬浮球提四点并要求重读 Mika `capsule/` 源码：头像改回沙僧并放大主体减白边；右上角「放大」要真全屏并解释旧版为何接近全屏；照 Mika 补扇形入口与入口设置（原文「问这一屏」「说话」「打字」「常用任务」「新对话」「教资料哭」「打开资料哭」「隐藏」，无「问一问」「读取此屏」）；静置变淡/贴边收半圆/卡片四档要真正作用到安卓原生。
- **头像**：用 `public/app-icon.png` 裁出 256×256 `public/float-avatar.png` 与原生 `res/drawable/ic_float_avatar.png`（非白 bbox 23,72–691,735，四周约 1.04 倍留边）；原生 `FloatingBallService.kt` 新增 `circleClip()`，`buildMikaBall()/buildPocketBall()` 改为 40dp 白底圆球内放 38dp 沙僧头像（白边 1dp）；Web `FloatingBallWindow.tsx` 三处 logo 换 `/float-avatar.png`，`.fb-mika-ball/.fb-pocket-ball` padding 4px→1px + overflow hidden。
- **放大改真全屏**：旧版 `toggleLargeCard()/resizeCardKeepingBottomRight()/expand()` 永远把窗口夹成 `sw-16dp × min(816,sh-64)`，叠加外层 8dp padding、24dp 圆角与 1dp 描边、顶部 safeTop+8dp、缩放把手 → 永远「接近全屏」；现重写 `enterFullscreen()/exitFullscreen()`：`lp=(sw×sh)@(0,0)`、outer padding 0、白底无圆角无描边 elevation 0、隐藏缩放把手并禁用拖拽、键盘弹出走全屏分支（宽=sw、高=imeTop-8dp）、全屏时不覆盖已保存卡片尺寸；系统返回键先退全屏再收起；cutout 模式覆盖挖孔区域，按钮文案改「全屏」。
- **Mika 扇形入口与设置**：`mikaSettings.ts` 增 `CapsuleEntryId`（askScreen/talk/type/favorites/newChat/teach/openApp）、`DEFAULT_CAPSULE_ENTRIES`（问这一屏/说话/打字/常用任务）、`normalizeCapsuleEntries()`，`capsule.entry` 改为 `entries` 四格，默认 `idleOpacity` 60→40；`AgentPage.tsx` 增 `capsuleEntries` 二级页；`NotifyCapsulePages.tsx` 新增 `CapsuleEntriesPage`（固定四个下拉、已占用入口自动两格对调、长按胶囊直接说话、入口说明）并实时 `syncCapsuleConfigToNative()`；`floatingBall.ts` 增 `setCapsuleConfig?`/`syncCapsuleConfigToNative()`，`main.tsx` 启动同步。原生 `FloatingBallService.kt` 增 `openArcMenu()/closeArcMenu()/runCapsuleEntry()`：全屏透明 overlay，胶囊在左半向右/右半向左，5 个白圆角 pill 沿 ±56°×28° 步进、半径 96dp 展开（四格 + 隐藏）；`askScreen()` 经无障碍 `snapshotJson()`→`FloatingBallLogic.screenSnapshotText()`（跳过自身包名、空白压缩、去重、截断 1800 字）把读屏文字附到 system prompt；`performTalk()` 走 `SpeechRecognizer`（无权限/不可用自动转打字聚焦）；`showQuickTasks()` 弹四个常用任务；`hideCapsule()` 通知带「恢复胶囊」`ACTION_RESTORE`；`attachBallGestures` 长按 480ms 触发说话；`startQuery()` 增 `screenContext` 参数（跳本地直答与 action 转交）。`FloatingBallLogicTest` 新增 `screenSnapshotTextDedupesTruncatesAndSkipsOwnApp`。
- **原生静置/贴边/配置同步**：`FloatingBallBridge.kt` 新增 `@JavascriptInterface setCapsuleConfig(json)` 写 prefs 并回调 `onCapsuleConfigChanged()`（换卡片档位清旧 panel 尺寸）；原生实现 3 秒（`IDLE_FADE_DELAY_MS=3000`）静置：贴边且开 `hideAtEdge` → `tuckBall()` 收半圆；否则 `view.alpha=idleOpacity/100`；按下/拖动/展开/弧菜单/忙时取消；松手 `snapToEdge()+scheduleIdle()`；`cardScaleFactor()` small 0.85 / normal 1.0 / large 1.15 / xlarge 1.30，默认与 `expand()` 尺寸按档缩放；切回本 App `onAppForeground(true)` 移除窗口，切出且 `!userHidden` 才重建。
- **诚实未做**：`全屏时隐藏胶囊` 仍只存 prefs 未做跨 App 全屏检测；`语音通话`、`小应用`、`看进度/看结果` 任务状态弧未做（设置页为静态说明）；`tasks`/`always` 两种显示方式原生行为仍相同。
- **验证**：`npx tsc -b` 0；`npm run test:unit` 88 文件 688/688；`npm run lint` 0 error / 182 warnings；`npx vite build` ✓；Gradle `:app:compileArm64ReleaseKotlin` BUILD SUCCESSFUL；`:app:testArm64DebugUnitTest --tests com.ziliaoku.app.floating.FloatingBallLogicTest` 通过；`node E:\zlk-build\qa-4.4.0.mjs` **29/29 通过**（新增入口二级页 3 条：内容/无溢出、改第 1 格自动对调后四格 `newChat,talk,type,favorites` 不重复、返回回悬浮胶囊页；截图 `D:\资料哭\_qa\output\4.4.0\`，目检 13/27 正常）。
- **出包**：`E:\zlk-build\build-android-current.ps1` 成功，APK `D:\资料哭\资料哭-4.4.0-android-arm64.apk`，**33,244,337 B**，versionName 4.4.0 / versionCode 4400，SHA256 `71844FE5D441D74B4538C09D48C74845FFDE6B08225C9FBA221A22EC23799651`；`aapt2` badging 确认 4.4.0/4400。
- **已装真机**：`adb install -r` 无线装到一加 13 成功（`lastUpdateTime` 2026-12-25 07:16:09）。真机确认：抖音前台可见 40dp 沙僧头像原生球（`31-real-now.png`、`32-real-tuck.png`），位置可从右侧拖到左侧；点开扇形菜单截图（`33-watch.png`）「问这一屏 / 说话 / 打字 / 常用任务 / 隐藏」沿胶囊方向展开正常。**未确认真机生效/未点验**：静置 3 秒变淡与贴边收半圆（截图中球仍全显，随后用户拖动重置计时，未等到稳定静置帧）、问这一屏（本机无障碍此前未开启，预期先提示开启）、说话、打字、常用任务、隐藏→恢复、真全屏、卡片四档（以编译 + 单测 + 浏览器 390×844 QA 为准）。

## 4.3.1 2026-12-25（实验·待测）— 4.3.0 个人 Agent 设置页逐页去丑（重复标题 / 窄列断行 / 下拉截断 / 套娃卡片）

- **来源**：用户说「继续优化 UI 界面」，选「4.3.0 设置页逐页去丑」。取证：`E:\zlk-build\ui-4.3.0-fullshot.mjs` 逐页拍整页长图（`D:\资料哭\_qa\output\4.3.0\full\*.png`，390 宽）。
- **通用层**（`src/agentSettings/shared.tsx` + `Settings.css`）：
  - `InfoRow` 改成两行结构：第一行「标题 + 右侧值」，说明另起一行占满宽（`.agent-info-row / .agent-info-line / .agent-info-sub`），不再被右侧的值挤成窄列断行。
  - `SelectRow` 改成整行堆叠：标题/说明在上、下拉全宽（`.settings-select-block`），长选项完整显示，不再截成「用主模型（和主模型同一个…」「默认（沿用服务端…」。
  - `.agent-tabs-scroll`（`.settings-page .np-row.agent-tabs-scroll` 提高优先级）：Token 用量 5 个 tab 不折行，可横向滑动。
- **ModelPage**：主模型表单去掉套在白色卡片里的 `.np-card` 套娃层；服务商 InfoRow 改「已保存 · N 家」不再与分组标题重复；Token tab 加横向滚动；网页搜索 API 密钥改为整行输入；删掉页尾「不改这里的设置…」孤立句与重复的「主模型：xxx」横幅。
- **SystemPages**：权限页摘要文案缩短、「电池不受限制」未开时显示「未开启」不再写「已优化」；手机操作页摘要去掉重复说明、连接方式行改「当前连接」（不再与分组标题同名）、无线调试行去掉重复的「当前状态」、操作节奏去掉重复分组标题、运行环境改为「标题+值+准备按钮一行、说明占满宽」；网络代理 placeholder 缩短不截字。
- **NotifyCapsulePages**：读哪些 App 去掉重复分组标题；主动跟进 / 后台提醒去掉 `.np-card` 套娃（改 `settings-row-stack`）；悬浮胶囊去掉与页名重复的分组标题；底部提示改「保持后台运行」。
- **ExtPages**：MCP 服务器 / 服务目录 / 我的技能 / 消息渠道 / 让 AI 用资料哭 去掉重复分组标题；删掉消息渠道页多余的「支持平台」行；添加 MCP 服务器说明缩短不折在 OAuth 2.1 中间；「开启」改「启用」。
- **LookPages**：语言与外观去掉「外观/语言」重复分组标题；背景图片/Logo 行只留「换一张」，已设置时把「换回纯色背景 / 恢复默认 Logo」拆成独立行不挤在一行；备份与数据去掉重复分组标题；关于页仓库 sub 缩短不再断词；`.agent-tabs-scroll` 修复不动。
- **验证**：`npx tsc -b` exit 0；`npx vite build` 成功；`node E:\zlk-build\qa-4.3.0.mjs` **26/26 通过**（新截图覆盖 `D:\资料哭\_qa\output\4.3.0\01~17-*.png`）；整页长图已目检 model / appearance / phoneOps / skills / about / notify / advanced。
- **出包**：`E:\zlk-build\build-android-current.ps1` 成功（`index-JGf2va1W.js`），APK `D:\资料哭\资料哭-4.3.1-android-arm64.apk`，**33,047,729 B**，versionName 4.3.1 / versionCode 4301，SHA256 `1AEFC0B00B843028BAE3212FE326DDC63044B91D4B7C9C726E2DCAC09E170839`，`aapt2` badging 确认 4.3.1/4301。
- **已装真机**：`adb install -r` 无线装到一加 13 成功（`lastUpdateTime` 2026-12-25 06:48:25）；启动截图 `D:\资料哭\_qa\output\4.3.0\19-real-device-4.3.1-open.png` 显示新设置首页 + 原生读到的权限汇总「权限未全开 · 无障碍服务 · 去处理 / 权限 1 项未开启」（证明 4.3.0 新增的原生 `isAccessibilityEnabled` 真机生效）。**未做（如实）**：真机二级页未逐页点验，二级页以浏览器 390×844 QA 26/26 + 整页长图目检为准。

## 4.3.0 2026-12-25（实验·待测）— 个人 Agent 设置树补齐 Mika 同款：16 行首页 + 15 个二级页 + 搜索设置 + 权限汇总

- **来源**：用户对照 Mika 设置页列完差距后要求「全部弄上去」——技能、消息渠道、MCP 服务器、手机操作页、权限页、高级设置、备份与数据、语言与外观、悬浮胶囊……全部补齐；仍保持 4.2.2 定死的形态：**整页只有设置，没有任何聊天框/输入框/发送**（聊天只走悬浮球）。
- **数据层**（新 `src/lib/agent/mikaSettings.ts`）：`zlk.agent.mika.v1` 存整棵设置树——`model`（轻量/看图/图片/视频/声音、语音输入、朗读、通话方式、网页搜索、响应速度、思考强度主/轻量、上下文主/轻量、备用模型、决策模型、模型组、服务商档案）、`capsule`（显示方式三态/静置不透明度/卡片大小/贴边隐藏/全屏隐藏/快捷设置磁贴/入口/长按说话/默认数字助理）、`appearance`（三态/强调色/背景图/遮罩/位置/模糊/跟随图片/Logo/语言）、`phoneOps`、`notifications`、`mcpServers`、`skills`、`channels`、`computerAccess`、`advanced`、`usage`；`normalizeMikaSettings` 坏值全回默认不抛异常；`validateSkillDraft`（小写字母数字连字符名 + 描述必填 + 五段结构 + ≤4000 字）、`validateProxy`（http/https/socks5/socks5h，可带 user:pass@）、`skillTemplateBody`。单测 `mikaSettings.test.ts` 10 条。
- **外观层**（新 `src/lib/agent/mikaAppearance.ts`）：`applyAccent` 改全局 `--wr-accent/--wr-accent-press/--wr-accent-weak/--accent` 并写 `data-agent-accent`；`applyAppearanceMode` 浅色/深色走既有 `applyTheme`，跟随系统不接管；`averageColor` 用 canvas 1×1 取背景图主色给「强调色跟随图片」；`readImageFile` 限 image ≤1.5MB 转 dataURL；`main.tsx` 启动时 `applyStoredMikaAppearance()` 跟在 `applyStoredTheme + applyStoredGeekAppearance` 后面。
- **首页 `AgentPage.tsx` 重写**：标题 `Personal Agent`（有 Logo 时前缀显示）；顶部 `.agent-search`「搜索设置」框（`SEARCH_INDEX` 27 条覆盖全部子项，含「网络代理」独立条目，结果带 `where` 路径）；缺权限时顶部状态汇总行（`data-agent-row="perm-summary"`，点进权限页）；分组 HubRow：模型｜手机操作 / 权限 / 读取通知 / MCP 服务器 / 技能｜消息渠道 / 让 AI 用资料哭｜人格 / 记忆｜悬浮胶囊 / 语言与外观｜备份与数据 / 高级｜关于资料哭｜Deadline 雷达；每行左图标 + 右侧灰字摘要（模型名/人格/记忆条数/已开启关闭/渠道连接数/版本号）。旧悬浮球 `enabled` 首次迁移成「悬浮胶囊 = 有任务时显示」。`library-back` 在二级页先回首页。
- **二级页**（新 `src/agentSettings/*` 7 文件，共用 `shared.tsx` 的 SubPage/Group/NavRow/InfoRow/ToggleRow/ChipsRow/SelectRow/Banner）：
  - `ModelPage`：主模型（原 3 预设 + 来源 + 接口地址/模型/Key + 保存原样保留）、服务商档案增删、Token 用量（5 个 tab + 0 值）、用途（主/轻量/看图/能看图/图片/视频/声音/语音输入/朗读回答/通话方式/响应速度）、上网（网页搜索 5 选 + 密钥）、高级设置（思考强度主/轻量、上下文与压缩主/轻量、备用模型、模型组新建/删除/策略/成员、决策模型开关）。
  - `PeoplePages`：人格（选项说明 hint + 已调整标记 + 称呼校验说明 + 指令字数 `x / 4000` + 温度）；记忆（搜索、内联「改一改」、200 字计数、来源标签、置顶/删/撤销、允许自动推断开关）。
  - `NotifyCapsulePages`：读取通知（开关、通知权限未开时授权行、读哪些 App 列表来自 `listApps()` + 搜索 + 全选/全取消 + 自动勾常发消息 App、最近通知、今日统计 收到 N / 筛后 N、原主动跟进块完整保留：免打扰/每日条数/冷却/立即生成/试跑/后台提醒/提醒卡）；悬浮胶囊（显示方式三态联动悬浮球总开关、静置不透明度、卡片大小 4 档、贴边隐藏、全屏隐藏、快捷设置磁贴、入口、长按说话、默认数字助理/一键设置、保活提示、悬浮窗授权）。
  - `SystemPages`：权限（无障碍/通知/电池/悬浮窗 4 项 + 精确闹钟/通知使用权/电话/通讯录，顶部「全部已开启 / N 项需要处理」，逐项「去开启」）；手机操作（可用/需要处理、连接方式、兼容性自检、无线调试/Shizuku、自动跳过开屏广告、口袋自动黑屏、自主模式、操作节奏 3 档、按应用节奏折叠列表、应用访问与禁用开关、文件夹访问）；高级（插件、运行环境/准备/清理工作区/重置环境、允许脚本联网、Root 命令、环境变量增删、网络代理校验保存、开发者选项折叠：主动诊断/读取通知诊断/运行统计）。
  - `ExtPages`：MCP 服务器（列表、立即测试/删除、添加表单：名称/地址/令牌/传输 HTTP·SSE·本机进程/OAuth2.1/允许本机 HTTP/信任只读注解/允许工具/超时/预览长度/预算/自定义请求头、`testMcp` JSON-RPC initialize 测活、服务目录说明）；技能（我的技能停用/启用/删除/编辑全文/复制一份改、新建/导入校验 + 来源手写/导入/模板）；消息渠道（微信/Telegram/Discord/Slack 令牌+备注，状态未连接/已保存配置，提示渠道网关尚未接入）；让 AI 用资料哭（开启开关、已接入的 AI、接一个新的 AI、复制配置 JSON、无服务器说明）。
  - `LookPages`：语言与外观（外观三态、7 色强调色、背景图换一张/换回纯色/遮罩/位置/模糊 3 档/强调色跟随图片、Logo 换图/恢复默认/预览、语言 3 项）；备份与数据（导出 `createZlkpack + saveZlkpack`、导入 `validateZlkpack + askConfirm + applyZlkpack` 后 600ms reload、包含/不包含内容清单、不加密警告）；关于资料哭（版本、检查更新 → UpdatePanel、更新记录、去 GitHub 提问题、开源仓库、使用说明、公众号「狮山优校通」、复制诊断信息、开源许可、没有自己的服务器）。
- **安卓原生**（`PhoneA11yBridge.kt`）：新增 `isAccessibilityEnabled()`（读 `Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES` 判断本包无障碍服务是否勾选）与 `openAccessibilitySettings()`（主线程跳 `ACTION_ACCESSIBILITY_SETTINGS`）；权限页/首页权限汇总「无障碍是否开启」不再恒为未开启，「去开启」可直接跳系统无障碍页。
- **样式**（`Settings.css` 末尾）：新增 `.agent-search`、`.agent-opt-hint`、`.settings-select`、`.agent-logo(.preview)`、`.agent-accent-chip`、`.agent-app-list/.agent-app-item/.agent-app-row`、`.agent-checks`、`.agent-env-row`、`.agent-details`、背景皮肤 `.agent-skin/.agent-skin-scrim/.agent-skin-content`；层级/字号全走 `--z-*` / `--wr-fs-*` token（designTokens 门禁通过）。
- **验证**：`npx tsc -b` exit 0；`npx vitest run src/lib/designTokens.test.ts` 4/4；`npm run test:unit` 88 文件 687/687 通过（基线 677 + 新 10）；`npm run lint` 0 error（182 warnings，5 条为新增文件的 React Compiler 提示）；`npx vite build` 成功；`node E:\zlk-build\qa-4.3.0.mjs`（headless Edge 390×844，输出 `D:\资料哭\_qa\output\4.3.0\` 17 张）**26/26 通过**：首页标题 Personal Agent / 无聊天列表无 textarea、16 行 id 顺序 `model,phoneOps,permissions,notify,mcp,skills,channels,computerAccess,persona,memory,capsule,appearance,backup,advanced,about,radar`、搜索框存在、权限汇总行存在、无横向溢出、搜「代理」命中「网络代理」并点进高级页、返回后搜索词清空、16 个二级页标题/返回/关键内容/无溢出全过、`libraryBack()` 在二级页先回首页、悬浮胶囊改选项后首页摘要联动。截图已目检首页/模型/悬浮胶囊/语言与外观/高级/权限。
- **出包**：`E:\zlk-build\build-android-current.ps1` 成功（前端 `index-BSDmFwd0.js`；`:app:compileArm64ReleaseKotlin` 含 `PhoneA11yBridge.kt` 新增 `isAccessibilityEnabled / openAccessibilitySettings`），APK `D:\资料哭\资料哭-4.3.0-android-arm64.apk`，**33,047,729 B**，versionName 4.3.0 / versionCode 4300，SHA256 `B864F04AD729A6B32D4639EDA0B02EB5B307DD7931630EE4F50E8FB9C3F4BAF5`；`aapt2` badging 确认 4.3.0/4300。
- **已装真机**：`adb install -r` 无线装到一加 13 成功，`dumpsys package` versionName 4.3.0 / versionCode 4300 / `lastUpdateTime` 2026-12-25 06:32:27；启动截图 `D:\资料哭\_qa\output\4.3.0\18-real-device-open.png`——真机直接显示新设置列表（消息渠道 / 让 AI 用资料哭 / 人格 / 记忆 / 悬浮胶囊=有任务时显示 / 语言与外观 / 备份与数据 / 高级 / 关于资料哭 v4.3.0 / Deadline 雷达）。**未做（如实）**：真机二级页未逐页点开验（浏览器 390×844 已全量验证）；MCP 测试/渠道连接/技能实际执行只落了配置与校验，未连真实外部服务。

## 4.2.2 2026-12-25（实验·待测）— 个人 Agent 页照 Mika「设置」重做：只有设置行，删掉聊天框

- **用户反馈**：手机上看到 4.2.1 的 Personal Agent 页后发火——「Mika 里压根没有这样的页面……这里全是设置，不要聊天框」→ 把整页从「聊天页」改回 Mika 同款「设置列表」。
- **`AgentPage.tsx` 整页重写为设置页**（不再用 `np-head / np-tabs / np-card 聊天区`）：标题 `Personal Agent`；三组白卡片设置行（左图标 + 名称 + 右侧灰字状态 + ›）——「模型（当前模型名：千问 4 35B / Gemma 4 26B / Inkling 2 Mini / 云端中转）」「人格（默认/干练/友好/活泼）」；「记忆（N 条）」「主动跟进（已开启 · N 新 / 已关闭）」「悬浮球（已开启 / 已关闭）」「Deadline 雷达」。
- **二级页**：点行进对应设置页（顶栏 ‹ 返回 + 标题，同设置页 `.settings-*` 规范），Android 返回键 / `libraryBack()` 先关二级页回列表再退出：模型（3 个本机预设 + 来源下拉 + 接口地址/模型/API Key + 保存）、人格（恢复默认 + 基础风格/表情符号/回答篇幅/进度说明/温度/称呼/指令）、记忆（手动添加 + 允许自动推断 + 列表置顶/删除/撤销）、主动跟进（开关、免打扰、预算、冷却、立即生成、后台提醒、提醒卡）、悬浮球（开关 + 悬浮窗授权）。
- **整块删除的聊天代码**：聊天 UI（消息列表、输入框、发送、快捷问题、清空、审批确认卡、请求确认四按钮）、`turns/input/busy/statusText/pending/queuedQuery`、`sendMessage / runToolLocallyWithApproval / stopTurn / resolveApproval`、`ApprovalGate / runAgentTurn / createModelRequester / parseLocalCommand / tryLocalShortcut / MarkdownText / contextCompactor` 的引用、`loadUiTurns/saveUiTurns/loadChatHistory`、`refreshTodayReviewCounts`、以及记忆页里已经没意义的「清除本会话工具放行」按钮。聊天只走悬浮球窗口（`FloatingBallWindow.tsx` 跑完整 `runAgentTurn`，25 个工具、审批门、记忆、人格都在）。
- **悬浮球「回到完整版」一并去掉**：`FloatingBallWindow.tsx` 删 `onOpenFullAgent` prop、`openFullAgent()` 与底部「回到完整版」链接（`App.tsx` 不再传 prop；连带 `focusMainWindowOnAgent / setFloatBallPendingQuery` 引用清掉）；安卓原生悬浮球 `FloatingBallService.kt` 底部只留「清空对话」，删「回到完整版」按钮、分隔点与 `renderMessages` 里点号显隐逻辑（不再 `openApp("agent")` 跳到一个已经没有聊天框的页面）。
- **样式**：`Settings.css` 加两个类 `.settings-row-icon`、`.settings-row-value`（复用设置页 `.settings-page/.settings-head/.settings-group/.settings-row` 规范）；`AgentPage.tsx` 引入 `Settings.css`。
- **保留不变**：模型配置/预设切换、人格保存与原生同步、长期记忆、主动跟进/后台提醒、悬浮球开关、`phone_*` 6 个工具与无障碍服务（仍无任何界面入口）、Deadline 雷达跳转。
- **验证**：`npx tsc -b` exit 0；`npm run test:unit` **87 文件 677/677 通过**；`npm run lint` 0 error（177 存量 warnings）；`node E:\zlk-build\qa-4.2.2.mjs`（headless Edge 390×844，构建产物 `index-BmEML7hD.js`）**20/20 通过**：标题 `Personal Agent`、页内输入框 0 / 聊天列表无 / 旧 `.np-head` 无 / `.np-tabs` 0、无「对话/发送/长期记忆/清空」字样、无「手机操控」字样、6 行 id 顺序 `model,persona,memory,proactive,floating,radar`、各行右侧状态正确（`千问 4 35B` / `默认` / `0 条` / `主动跟进 已关闭` / `悬浮球 已开启`）、点行进出五个二级页、`libraryBack()` 先回列表（`true / Personal Agent / rows=6`）、Deadline 雷达跳转成功、悬浮球无「回到完整版」；截图 `D:\资料哭\_qa\output\4.2.2\1-agent-settings-list-mobile.png`、`2-agent-model-subpage-mobile.png`、`3-agent-persona-subpage-mobile.png`、`4-agent-memory-subpage-mobile.png`（已目检）。
- **出包**：`E:\zlk-build\build-android-current.ps1` 成功（前端 `index-BmEML7hD.js` → so 内嵌校验通过；`:app:compileArm64ReleaseKotlin` 含 `FloatingBallService.kt` 改动），APK `D:\资料哭\资料哭-4.2.2-android-arm64.apk`，**33,027,249 B**，versionName 4.2.2 / versionCode 4202，SHA256 `5567029AC582B89550EEE9D77F565932655504F16C8872B30B1119E4D69471E3`；`aapt2` badging 确认 4.2.2/4202；`classes.dex` 仍有 `ZlkPhone` / `ZlkAccessibilityService`；so 内嵌新前端 `index-BmEML7hD.js`（无旧 `index-B4dxGXOP.js`）。
- **已装真机**：`adb install -r` 无线装到一加 13 成功，`dumpsys package` versionName 4.2.2 / versionCode 4202 / lastUpdateTime 2026-12-25 06:02:02；启动截图 `5-real-device-open.png`（App 正常打开到「我」页，未白屏）。**未完成（如实）**：装好后手机被切到抖音，没有继续用 adb 点屏，**新 Agent 设置页未在真机上截图确认**（浏览器 390×844 已确认）。

## 4.2.1 2026-12-25（实验·待测）— 删掉 Agent 页「手机操控」按钮/面板（Mika 没有这种入口）

- **用户反馈**：看到 4.2.0 的 Agent 页截图后明确不要「手机操控」按钮和面板（Mika 没有这种入口，不该贴脸放界面上）→ 整块删除。
- **删除**：`AgentPage.tsx` 去掉头部「手机操控」按钮、三态面板、「去开启 / 刷新状态」、`showPhonePanel / phoneStatus` 状态与 `refreshBgPermissions` 里的手机状态刷新（Agent 页头部恢复只有「模型」「人格」两个按钮）；`phoneControl.ts` 去掉只给 UI 用的 `readPhoneStatus / openPhoneAccessibilitySettings` 与 `status / openSettings` 端口方法、`PhoneStatus` 类型；`PhoneA11yBridge.kt` 去掉 `status() / openSettings()`（WebView 侧不再有直接拉起系统无障碍设置页的入口）。
- **保留不变**：`phone/ZlkAccessibilityService.kt`（读屏 + 手势）、`window.ZlkPhone` 的 observe / tap / swipe / back / launchApp / listApps、`tools.ts` 6 个 `phone_*` 工具（`phone_observe / phone_tap / phone_swipe / phone_back / phone_launch_app / phone_list_apps`）、系统提示第 6 条、`buildToolContext` 注入 `phone` 端口。用法照旧：在 Agent 对话里直接说，开了无障碍就自己看屏点按；无障碍只在系统「设置 → 无障碍 → 资料哭 手机操控」里由用户自己开，没开时工具返回 `accessibility_disabled`，Agent 照提示说去设置里开。
- **验证**：`npx tsc -b` exit 0；`npm run test:unit` **87 文件 677/677 通过**（`phoneControl.test.ts` 15 例：删掉 status/openSettings 相关，改测「原生返回非 JSON → bad_response」）；`npm run lint` 0 error（178 存量 warnings）；`node E:\zlk-build\qa-4.2.1.mjs`（headless Edge 390×844，含注入假 `ZlkPhone` 桥）**9/9 通过**：页头只有 `["模型","人格"]`、整页无「手机操控 / 去开启 / 仅安卓版 / 刷新状态」文字、有桥也不冒入口、点「人格」正常展开；截图 `D:\资料哭\_qa\output\4.2.1\1-agent-page-no-phone-entry-mobile.png`。已删 4.2.0 的面板 QA 截图与 `ui-sweep/17-agent.png`（旧界面）。`:app:compileArm64ReleaseKotlin` 随出包通过。
- **APK**：`D:\资料哭\资料哭-4.2.1-android-arm64.apk`，**33,031,345 B**，versionName 4.2.1 / versionCode 4201，SHA256 `63C972767747386B96E2B6B7CF80A239FE30BBBDB410F4820CC645543FF5F2EF`；包内 so 内嵌前端是 4.2.1 新包（`index-De3NbrPq.js`，已无 4.2.0 的 `index-CEIO5V21.js`），dex 仍有 `ZlkPhone` / `ZlkAccessibilityService`。
- **未完成（如实）**：出包时 `adb devices` / `adb mdns services` 仍为空，**未装到一加 13**；真机无障碍读屏/点按未实测。

## 4.2.0 2026-12-25（实验·待测）— 手机操控 P0：无障碍读屏 + 手势 + 6 个 phone_* 工具 + UI 逐页体检清单

- **原生无障碍服务** `phone/ZlkAccessibilityService.kt`：`rootInActiveWindow` 控件树快照（文字/描述/类名/屏幕 bounds/可点/可输入/可滚/可见，最多 80 个、访问上限 2500 节点，`#编号` 递增）；手势 `dispatchGesture`（tap 60ms / swipe 100–3000ms / `performGlobalAction(BACK)`），手势在主线程下发并等系统完成回调（最多 1.5s）。不做 OCR、不做虚拟屏、不常驻采集——`onAccessibilityEvent` 只记 `typeWindowStateChanged` 的包名用于标注当前 App。
- **JS 桥** `phone/PhoneA11yBridge.kt` → `window.ZlkPhone`（MainActivity 紧跟 `ZlkFloatBall` 注册）：`status / openSettings / observe / tap / swipe / back / launchApp / listApps`；除 status/openSettings 外先过 `trustedCaller()`；无障碍没连上统一返回 `{ok:false,error:"accessibility_disabled"}`；`listApps` 走 `ACTION_MAIN + CATEGORY_LAUNCHER`（Manifest `<queries>` 补一条 MAIN/LAUNCHER 供 Android 11+ 可见性）。
- **清单/资源**：`AndroidManifest.xml` 注册 `ZlkAccessibilityService`（`BIND_ACCESSIBILITY_SERVICE`、label「资料哭 手机操控」、meta-data→`@xml/zlk_accessibility_service`）；`res/xml/zlk_accessibility_service.xml`（`flagReportViewIds|flagRetrieveInteractiveWindows`、`canRetrieveWindowContent`、`canPerformGestures`）；`res/values/zlk_phone_strings.xml` 给系统无障碍设置页看的说明。
- **JS 端口** `src/lib/agent/phoneControl.ts`：`createPhonePort()` 读 `window.ZlkPhone` 并缓存最近一次 observe 的元素表（`tapElement(i)` 取 bounds 中心点；换屏/越界返回 `stale_element`）；无桥（桌面/浏览器）返回 `unsupported`；`readPhoneStatus()` / `openPhoneAccessibilitySettings()` 给 UI。
- **6 个工具**（`tools.ts`，总数 19→25）：`phone_observe`（read）、`phone_list_apps`（read）、`phone_tap`（write，element 或 x/y）、`phone_swipe`（write）、`phone_back`（write）、`phone_launch_app`（write，按包名直开或名称精确/模糊匹配，多候选要求包名）；文案全部中文，`phone_observe` 输出「当前屏幕：App（包名）W×H，共 N 个元素」+ `#i [可点/可输入/可滚] 类名 「文字」 @(中心x,中心y)`。`buildToolContext` 注入 `phone` 端口（每轮一个新缓存）。`agentLoop.ts` 系统提示词新增第 6 条：先 observe 再点、每步重新 observe、付款/密码/验证码/删除/发消息停下问用户、accessibility_disabled 引导去设置、桌面直说不支持。
- **Agent 页「手机操控」面板**（头部 模型/人格 旁）：三态徽标 仅安卓版 / 未开启 / 已开启；未开启给「去开启」（跳系统无障碍设置）与「刷新状态」；`refreshBgPermissions` 顺带刷新（onResume/focus 自动变已开启）。
- **UI 逐页体检清单**：新增 `docs/UI体检清单.md`——headless Edge 390×844 扫 22 个主页面（截图 `D:\资料哭\_qa\output\4.2.0\ui-sweep\`、`metrics.json`、脚本 `E:\zlk-build\ui-sweep-4.2.0.mjs`）：22 页横向溢出 0；总结 7 条通病（说明书式排版 / 导航层级重复 / 暖色纸感与蓝白两套皮 / 空态占屏 / 悬浮球压内容 / 技术文案外露 / 小字热区集中在真题·小组件·我·地图）+ 逐页问题 + 给 Lovart 的 7 条约束。只出清单不改视觉代码。
- **验证**：`npx tsc -b` exit 0；`npm run test:unit` **87 文件 677/677 通过**（新增 `phoneControl.test.ts` 15 例：端口 unsupported/stale/中心点/swipe 夹取/bridge_error、6 工具注册与风险、observe 文案、无障碍未开引导、tap 按编号/坐标、swipe 校验、launch 同名/包名/多候选/找不到、list 过滤）；`npm run lint` 0 error（178 存量 warnings）；`:app:compileArm64ReleaseKotlin` BUILD SUCCESSFUL；`node E:\zlk-build\qa-4.2.0.mjs`（411×905 桌面 + 390×844 手机 + 注入假 `ZlkPhone`）**15/15 通过**；`E:\zlk-build\build-android-current.ps1` 成功。
- **APK**：`D:\资料哭\资料哭-4.2.0-android-arm64.apk`，**33,031,345 B**，SHA256 `C0D25A0F849BB67B21920E6473610C4821C8C0357F5A4F3193E85DDCA007716A`，versionName 4.2.0 / versionCode 4200；`aapt2` 校验包内 Manifest 含 `com.ziliaoku.app.phone.ZlkAccessibilityService`（`BIND_ACCESSIBILITY_SERVICE`、label「资料哭 手机操控」、meta-data→`@0x7f12000f` = `res/n9.xml`），`classes.dex` 含 `ZlkPhone` 与 `ZlkAccessibilityService`（R8 后仍在，Bridge 类名被压缩但 `@JavascriptInterface` 方法名保留）。
- **未完成（如实）**：无线 ADB 当前查不到设备（`adb devices` 空、`adb mdns services` 空、上次的 `192.168.1.100:34333` 连接超时），**4.2.0 还没装到一加 13**；真机无障碍读屏/点按/滑动未实测（需在手机上打开「设置 → 无障碍 → 资料哭 手机操控」）。虚拟屏、OCR 兜底、shell 助手、拟人节奏、ActionExecutor 动作后核对、通知归纳、课表→考试推断等属 P1–P5（见 `docs/Mika手机操控Agent能力清单与资料哭差距.md`）。

## 4.1.7 2026-12-24（实验·待测）— 悬浮球显示 bug 修复 + Mika 同款可调人格/温度

- **悬浮球卡片出屏修复（用户截图根因）**：嵌入态位移原来是在 `getBoundingClientRect()` 上 `rect.left - prev.x` 反推基准；DOM 还没重排时连续 move 会把基准算漂。改为 `embeddedAnchorBase(offsetWidth, offsetHeight)`（与 `.fb-root.fb-embedded` 的 right/bottom 断点一致：≤680px 12/78，否则 16/22），并把 `clampEmbeddedOffset` 挂到 `requestAnimationFrame`（面板打开 / `panelSize` 变化）+ `window`/`visualViewport` resize。复现路径：小卡片拖到左上角 (8,8) → 点放大 → 4.1.6 卡片变成 `left=-49/top=-5`（左/上被裁，即截图）；4.1.7 放大后 rect `(8,8)-(395,788)` 完整在 411×905 视口内。
- **AI 气泡换行**：`.fb-msg.is-ai .fb-bubble` 加 `white-space: pre-wrap`；「今日课表 · 0 节段\n· 今天没有课（或未设置课表周次）」恢复两行（之前 `\n` 被塌成空格，第二行前半截还被裁到屏外，看起来像一句话被截断）。
- **人格（对齐 Mika）**：新增 `src/lib/agent/persona.ts`（纯函数）+ `persona.test.ts` 7 例。照 Mika `PersonaStyle.kt`/`PersonaPrompt.kt`/`layer.md`：基础风格 默认/干练/友好/活泼、表情符号 少/默认/多、回答篇幅 更短/默认/更详细、进度说明 简短/默认/详细（各一句固定话，全默认时层为 null，系统提示词不变）；指令 ≤4000 字、去 bidi/控制符、`<persona>` 样标签转义；称呼 ≤16 字。固定头尾声明「人格只改说话方式，永不授权工具/权限/对外操作」。**温度**：Mika 请求体根本不发 temperature/top_p（见 `OpenAiCompatModel.kt`），资料哭同样默认不传（=服务商默认）；人格页可手调 0–1.5 覆盖（`modelClient.ts` 的 `temperature` 选项，设了才写进请求体；单测覆盖）。Agent 页右上角新增「人格」面板，点一下即存；`main.tsx` 启动 + 保存时经 `FloatingBallBridge.setAgentPersona` 把人格层/温度写进原生 prefs，安卓系统悬浮球 `buildSystemPrompt(digest, persona)` 追加人格层，温度从写死 0.6 改为有覆盖用覆盖值。
- **token 门禁**：`FloatingBall.css` 4 处硬编码（`#e9ebef`/3 处 `rgba` 阴影/`z-index: 2`）收进 `theme.css` 新 token `--c-fb-preview-bg / --c-fb-ball-shadow / --c-fb-ball-shadow-hover / --c-fb-panel-shadow` + `var(--z-2)`，`designTokens.test.ts` 从 2 失败恢复 4/4（4.1.5 遗留的「既有失败」一并消掉）。
- **验证**：`npx tsc -b` exit 0；`npm run test:unit` **86 文件 662/662 通过**；`npm run lint` 0 error（178 存量 warnings）；`node E:\zlk-build\qa-4.1.7.mjs`（headless Edge 411×905 + 1280×900）**10/10 通过**；`E:\zlk-build\build-android-current.ps1` 成功，APK `资料哭-4.1.7-android-arm64.apk` 33,023,097 B，SHA256 `6F4FAC6DC29B9CCDACB9653E1F0353126F429BD51CD900C17318A324CF8CE145`；无线 ADB 覆盖安装一加 13 Success（versionName 4.1.7 / code 4107），启动见 4.1.7 更新说明弹窗；真机面板多行/分段显示正常。**未完成项（如实）**：真机「拖到左上角→点放大」路径未跑完（操作中手机被切到其他 App 使用，已停止真机注入，避免干扰），由 headless 同一断点视口 QA 覆盖，待空闲时人工复验一次即可。

## 4.1.6 2026-12-24（实验·待测）— 悬浮球视觉对齐品牌规范 + iOS 连续圆角

- **配色回归微信读书蓝白体系**：系统悬浮窗（`FloatingBallService.kt`，截图实际渲染层）与 App 内 React 悬浮球（`FloatingBall.css`/`theme.css`）两套同步。面板白底 `#FFFFFF`、填充 `#F7F7F8`、细线 `#F0F1F2`，正文/次要/三级文字 `#1A1A1A/#74787D/#9AA0A6`，唯一强调蓝 `#2E7BE9`；用户气泡由纯黑改为蓝底白字、发送钮同蓝；移除暖纸渐变与重投影，阴影收敛为浮层轻投影。
- **iOS 连续曲率圆角**：原生新增 `ContinuousCornerDrawable`（超椭圆指数 5、每角 22 段采样；`getOutline` 用同半径圆角提供系统阴影/裁剪），面板 24dp、气泡 16dp、输入框 18dp 同心收敛，去掉用户气泡不对称小尾巴；Web 用 `corner-shape: squircle` 渐进增强、普通圆角兜底。
- **不动的部分**：拖拽/缩放/尺寸/聊天与 Agent 逻辑、在线状态语义绿点；全屏 Agent 完整版页面未在本次范围。
- **验证**：`:app:compileArm64ReleaseKotlin` 通过（仅既有弃用警告）；releaseNotes 门禁测试通过。`资料哭-4.1.6-android-arm64.apk` 33,019,001 B，SHA256 `40C913893AD5E98FAAB9061AF64B7C236F9FA7352D4260062C06C0141B5311E1`；无线 ADB 覆盖安装一加 13 Success，versionName 4.1.6 / code 4106，启动存活、crash buffer 为空；真机截图确认蓝气泡/浅灰输入/版本自检一致，展开面板四角连续曲率待人工终验。

## 4.1.5 2026-12-24（实验·待测）— 返回位置/导航栈/计时丢失修复 + 属性测试

- **返回首页保留滚动位置**：删除 `App.tsx` 里切页即 `window.scrollTo(0,0)` 的一刀切逻辑，新增 `src/lib/scrollMemory.ts` 按页记忆 `scrollY`；切回时双 rAF + 320ms 骨架高度校准恢复，用户主动触摸/滚轮立即让位。录音缩成小条返回原页同样恢复。
- **导航历史模型收口**：新增 `src/lib/navigation.ts` 纯状态机（`pushPage`/`switchRoot`/`goBack`/`goBackOr`/`resetTo`）。页内返回（导入/课程/隐私/最近删除）由“压栈跳上级”改为 pop，修复“页内返回后系统返回键让子页复活”；底部 tab 与侧栏一级入口改 `switchRoot` 清栈，不再按 N 次返回；悬浮球/小组件/通知外部跳转改 `resetTo` 新任务；录音最小化复用同一返回模型。
- **学习计时不再丢**：新增 `src/lib/studyTimer.ts`，`baseSeconds/startedAt` 持久化到 localStorage，暂停/继续/结算时间算术收敛为纯函数；`ToolsPage` 当前标签一并记忆。
- **属性测试**：fast-check v5，新增 `navigation.property.test.ts`（7）、`scrollMemory.property.test.ts`（5）、`studyTimer.property.test.ts`（6），覆盖栈上限、前进-返回精确逆操作、tab 清栈、外部 reset、滚动隔离/非法值、计时区间累加与脏数据收敛；`npm run test:props`。
- **验证**：`npx tsc -b` 通过；`vitest run` 653/654（唯一失败为既有 `designTokens` 扫到未跟踪 `FloatingBall.css` 硬编码 z-index，与本版无关）；属性测试 `npm run test:props` 36/36。
- **出包**：`build-android-current.ps1` 成功，`资料哭-4.1.5-android-arm64.apk` 33,019,001 B，SHA256 `6C79DF99D2FA43767E84F52029ECA2F2A2E471E59DC50DA37AF8D44CF3F6F25C`；无线 ADB 覆盖安装一加 13（PJZ110）Success，versionName 4.1.5 / code 4105，启动进程存活。真机导航回归待测。

## 4.1.4 2026-12-24（实验·待测）— 悬浮球整卡可拖 + 右下圆弧缩放 + App 内同步
- **整张卡片可拖**：修复 `setupCardDrag` 在 `params` 赋值前就 `return`、触摸根本没接管的 bug；头栏、底栏、空白处任意方向拖，消息区横向或拉到边也能拖走整卡（纵向优先滚消息）；四边留 8dp 不贴屏幕边，松手记住 `panel_x/panel_y`；可拖区域排除按钮、输入框和右下缩放手柄。
- **右下圆弧缩放**：安卓原生和 App 内 React 悬浮球统一为录音悬浮字幕同款 28dp 半透明圆弧（`M23,8 A15 15 0 0 1 8,23`）+ 48×28dp 贴角热区；去掉两条斜线和左上角缩放按钮，顶部保留一键放大/还原；App 内 `.fb-panel` 圆角改 16px 对齐原生。
- **App 内 React 端同步**：`FloatingBallWindow.tsx` 去 `Minimize2` 旧按钮、加 `Maximize2` 顶部按钮、整窗指针拖拽（嵌入态按视口 8px 边距夹取、用 ref 避免闭包旧值）、右下圆弧以左上角为锚点缩放、消息区 `touch-action: pan-y` 纵向滚动优先；`FloatingBall.css` 同步。
- **验证**：`tsc -b` 通过；`:app:compileArm64ReleaseKotlin` 通过；全量 `build-android-current.ps1` 成功、`loop --gates apk` PASS（内嵌 `index-DTvQhn7J.js`）。真机：App 4.1.4/4104 已无线 ADB 覆盖安装；原生卡片展开后四角/留白/右下圆弧截图确认，头栏拖动窗口 frame 实测由 `(44,884)(1352x1900)` → `(32,1063)(1352x1900)`；App 内 React 面板截图确认顶栏放大按钮、16px 圆角、右下圆弧呈现。APK `资料哭-4.1.4-android-arm64.apk` 33,019,001 B，SHA256 `EEB8194EC40B5A76E64B8AAE7C89BB295EC7ADA335AE5E28642F906D9C8B333B`。

## 4.1.3 2026-12-24（实验·待测）— 悬浮球键盘避让 + 自由缩放 + 四角留白修正
- **键盘不再挡聊天区/输入栏**：安卓原生悬浮球卡片按 `TYPE_APPLICATION_OVERLAY` 真实 IME inset 语义（窗口底边减重叠高度）算出键盘顶边，弹键盘时自动上移并缩到键盘上方，`WindowInsets.isVisible(ime)` + 280ms 低频确认判断键盘仍在，收起后恢复原尺寸/位置；不再依赖无障碍服务。
- **真正能放大缩小**：卡片拖右下角 42dp 手柄自由缩放（左上角固定、右下角跟手，276–656dp 宽 / 316–816dp 高），顶部新增一键放大/还原；默认对齐 Mika 的 322dp 宽、屏幕 58% 高，左右居中；`panel_size_schema=2` 一次性重置旧测试包存下的最小尺寸，新尺寸记住。
- **四角/边距/阴影**：窗口外留 8dp 给 16dp 圆角和 6dp 阴影，卡片左右居中、四边留白对称，不再贴屏幕边被裁；缩放手柄 elevation 提高并移到卡片右下角内，不再被卡片盖住。
- **验证**：`:app:compileArm64ReleaseKotlin` 通过；`build-android-current.ps1` 全量构建成功，APK `资料哭-4.1.3-android-arm64.apk` 31.49MB（33,019,001 B，versionName 4.1.3 / versionCode 4103，v2 签名校验通过，最终重装版 SHA256 `89F7AB6521AF226DE5CBFE5C83D01BDED649C2C770E061BB56C3083499E61F76`，已被 4.1.4 覆盖）。

## 4.1.1 2026-12-24（实验）— 悬浮球改回 Mika 白底圆球 + 去蓝底 + 聊天记录保留 + 短答收口
- **外观对齐 Mika**：App 内悬浮球、电脑悬浮窗与安卓系统原生悬浮球全部从蓝色胶囊改成白底圆形 logo 球（56dp 圆球 + 44dp logo + 中性细描边）；展开卡片去掉深蓝卡片头和蓝色按钮/气泡，统一为 `theme.css` 新增中性色 token（`--c-fb-paper/-line-neutral/-ink-*`）；Mika/Pocket 两套皮肤都是圆球，Pocket 仅多一个在线绿点。
- **聊天记录不再丢**：删除 `resetFloatChatOnUpgrade()`（之前升版本会清空 `zlk.floatball.chat.v1` 与 history）；App 内悬浮球与安卓原生悬浮球通过 `ZlkFloatBall.getChatHistory/saveChatHistory` 共用 `chat_history`，原生悬浮球重启/展开前从 SharedPreferences 回读，切回 App 时 `visibilitychange/focus` 把原生新增对话同步回 React 并重建上下文；原生读不到本地快照时给一句「回资料哭打开一次再问我」，不再跳模型乱答。
- **回复收口**：`FLOATBALL_SYSTEM_PROMPT` 与 `FloatingBallLogic.buildSystemPrompt` 收紧为最多 2 句/80 字、直接给答案、不寒暄、禁用「我靠/卧槽/哈哈/嗯」；新增 `sanitizeFloatingReply` / `sanitizeReply` 去掉开头「我靠」等口头禅；`tryLocalShortcut` 去掉「未消耗模型额度」等尾巴；原生 model 请求带上最近 8 条对话作为上下文。
- **验证**：`tsc -b` 通过；vitest 82 文件 636/636；Kotlin `FloatingBallLogicTest` 通过；无头 Edge 预览 `D:\资料哭\_qa\output\4.1.1\411-ball-*.png` 球 56×56 圆形白底、面板白底；本机模型实测短答 37 字；真机截图确认 App 内与原生悬浮球均为白色圆球、旧对话完整带过来、原生快捷「今天有什么课？」本地秒答无异常。
- **出包**：安卓 4.1.1/4101 签名 APK `D:\资料哭\资料哭-4.1.1-android-arm64.apk` 33,010,641 B，SHA256 `83AEA88BD39C6AA5426775517E2AA01B2ADF961622ED68C7C84C42EDFFDB1DE5`，已通过无线 ADB 装到一加 13（Success）。

## 4.1.0 2026-12-24（实验·极客版）— 模块化导航 + 全外观自定义 + 自建小组件工坊
- **模块化底部导航/侧栏**：新增 `src/lib/geek/customization.ts`（配置清洗、持久化、`applyAppearance`）。底栏默认 4 个（书架/课表/录音/我），可增到 5 个、可删可排序，「设置/我」固定；移出底栏的功能仍在电脑侧栏和「我」页保留入口；电脑侧栏按极客配置排序、可彻底隐藏/恢复模块。`App.tsx` 侧栏与底栏改为按配置渲染；`ProfilePage.tsx` 按隐藏列表过滤入口。
- **外观全开放**：新增 `src/GeekCustomizePage.tsx`（设置 → 极客定制），主题色（联动 --wr-accent 与主色 token）、全局字号（注入媒体查询，不破坏桌面缩放）、卡片圆角、Logo 圆角、App Logo、背景图、自定义 CSS；修改即保存并实时生效；恢复默认只清导航/外观，不删自建小组件。`main.tsx` 启动即套用，避免闪默认样式。
- **小组件工坊**：新增 `src/lib/geek/widgets.ts` + `src/CustomWidgetsSection.tsx`。`sandbox="allow-scripts"` iframe + CSP（默认 `default-src 'none'`，无 network 权限时 `connect-src 'none'`，有则仅放行白名单域名）；manifest 权限声明（data/write/network/storage）+ 首次授权门 + 改代码后重新授权；`ZlkWidget.getData/write/storage` postMessage 桥，写待办走确认弹窗；支持 AI 工坊（复用本机模型配置）、实时预览、`.zlkwidget` 导出/导入（清空旧授权）。`WidgetsHubPage.tsx` 增加「我的小组件」区块。
- **UI 整顿（品牌规范版排版）**：极客定制与小组件工坊去掉卡片框、段长说明和重复入口（极客定制里的小组件入口删除，统一在「我 → 桌面小组件」）；改用 Brand Guidelines 层级（Poppins/Lora + 陶土橙强调，色板陶土橙/雾蓝/橄榄绿/墨黑，token 全部进 `theme.css`）。底栏添加改下拉选择、侧栏电脑端两列、眼睛图标控显隐；工坊弹窗用 portal 挂到 body（修正被页面动画裁切/偏移），手机端改底部抽屉；权限压缩成一行授权条 + 胶囊开关。
- **测试**：新增 `customization.test.ts`（6 例）、`widgets.test.ts`（6 例）；`tsc -b` 通过；vitest 82 文件 634/634（含 designTokens 硬门禁与 releaseNotes 门禁）；无头 Edge QA 28/28（`E:\zlk-build\qa-4.1.0.mjs`，结果 `D:\资料哭\_qa\output\4.1.0\result.json`）：桌面底栏 4→5、移出课表加校园服务、隐藏学习工具、主题色/字号/圆角/Logo 圆角/自定义 CSS 实时生效并刷新持久、恢复默认、390px 手机 5 底栏不溢出且高亮正确、「我」页过滤隐藏项、手机极客页/工坊弹窗无溢出且在视口内、小组件新建→授权→沙箱运行、控制台 0 异常。

## 4.0.3 2026-12-24（实验）— 聊天回复 Markdown 手机/电脑适配（**加粗**不再露星号）
- **新增轻量 Markdown 渲染**：`src/lib/markdownLite.ts`（纯解析，无第三方依赖）+ `src/components/MarkdownText.tsx`（React 节点渲染，不注入 HTML）。支持 `**加粗**` → 粗体、`` `行内代码` `` → 等宽、```代码块```、`# 标题`、`[文字](http链接)`；没配对的 `**` 直接当噪音丢掉，不会在气泡里露出裸星号。
- **接入三处聊天表面**：React 悬浮球气泡（`FloatingBallWindow.tsx`，电脑悬浮窗/手机内嵌共用）、Personal Agent 对话气泡（`AgentPage.tsx`）、安卓系统原生悬浮球（`FloatingBallService.kt` 改 Spannable：加粗/等宽，围栏与标题符号去掉）。用户自己发的消息保持原样，不解析 Markdown。
- **样式**：`src/components/MarkdownText.css` 只引用 `theme.css` token（`--wr-accent-weak`），手机/电脑一致。
- **测试**：新增 `src/components/MarkdownText.test.tsx` 6 例（加粗、未配对星号、行内代码、链接仅 http/https、代码块/标题、SSR 渲染无 `**` 残留）；`tsc -b` 通过；vitest 80 文件 621/621；无头 Edge QA 9/9、控制台 0 异常（`E:\zlk-build\qa-4.0.3.mjs`，结果 `D:\资料哭\_qa\output\4.0.3\result.json`）：桌面悬浮球与 Agent 页真连本机模型回复「**0 条命中** 和 **加粗**」渲染成 `<strong>`（computed font-weight 700）、气泡文本无 `**`，390px 手机视口 Agent 页与悬浮球同样粗体生效、无横向溢出。
- **出包**：安卓 4.0.3/4003 签名 APK `D:\资料哭\资料哭-4.0.3-android-arm64.apk` 32,994,257 B，SHA256 `F4D568AE9308B2E9060D7B00F69A75DA94808C73FDA7C35684CD0832A654344E`，已通过无线 ADB 装到一加 13（Success）；Windows 安装包 `D:\资料哭\资料哭-4.0.3-实验-windows-x64-setup.exe` 20,324,871 B，SHA256 `85A065AC291929D8000D3ED3E575288E7ECE8D23EE2693670FD9AAC214C0B67F`，已静默安装到 `D:\资料哭`（ziliaoku.exe 4.0.3）。

## 4.0.2 2026-12-24（实验）— 本机模型网关自动连好 + 安卓原生悬浮球/模型面板精简 + 键盘顶起修复
- **本机网关三个入口、三个模型**：新增 `src/lib/agent/localGateway.ts`，统一 7777 面板的同一套 API Key 与三个入口（电脑 `127.0.0.1:7777`、手机同 Wi-Fi `192.168.1.101:7777`、公网隧道 `https://aijiayouzhan.com`）、三个模型（千问 4 35B / Gemma 4 26B / Inkling 2 Mini）。`ensureDefaultModelPreset()` 启动时自动写入未配置；手机上若存着旧的 `127.0.0.1` 预设自动纠正为局域网入口；桌面 fetch 与安卓原生 `AiBridge` / `FloatingBallService` 在主入口连不上时按顺序换下一个入口重试，报错只留一句白话。
- **安卓原生悬浮球同步精简**：删掉标题下的模型状态行（「本地直答 + 模型：…」「未配模型…」）、整段空状态提示和带 `E:\LocalModels` 的技术报错；空状态改为一行「有什么可以帮你？」，快捷问题 3 个，失败只显示「没答上来，稍后再试。」；原生读不到配置时直接用本机网关默认值，不再提示用户去配。
- **Agent 页与模型面板**：头部只留「模型」按钮；模型面板改为「千问 4 35B / Gemma 4 26B / Inkling 2 Mini」一键切换（同一网关换模型，地址与 Key 不变）并预填好地址/模型/Key；删云端未登录长提示、空对话长提示、状态条「本轮完成（N 步）」「本地模式完成」等内部状态；无 Key 兜底与出错文案压成一句；工具回执显示中文工具名。
- **悬浮球键盘顶起修复**：移动端展开面板高度由 `100dvh` 改为 `calc(100% - 100px)`（安卓 WebView 弹键盘时 dvh 不缩，面板头会被顶出屏幕）；升级后清空旧悬浮球聊天记录，读取时过滤旧版本残留的技术报错气泡，不再回显。
- **验证**：`tsc -b` 通过；vitest 79 文件 615/615（新增手机旧预设自动纠正、三模型切换、公网换路地址测试；安卓 JVM 单测补 `gatewayCandidates`）；无头 Edge 新 profile QA 18/18（含 420px 可视高模拟键盘顶起后悬浮球面板完整在屏内、真连本机 7777 回复「你好」、模型面板三键切换、Agent 页无长文/无内部状态，结果见 `D:\资料哭\_qa\output\4.0.2\result.json`）；安卓 4.0.2/4002 签名 APK 32,994,257 B（SHA256 `AEBDD4D7E7A8C5389221E73AC6D3BF2330CFE7D104B126969782BD286DF1ED48`）已通过无线 ADB 装到一加 13；Windows 安装包 20,324,284 B（SHA256 `523FCAE548E73A82902BFED6DD9AEFE9FF7E752E2CC42EB041D21D7E393A532A`）已静默安装到 `D:\资料哭`（ziliaoku.exe 4.0.2）。备注：安卓系统悬浮球（退到桌面后显示）需在 App「悬浮球」里点授权「显示在其他应用上层」，ADB 无权代授。

## 4.0.1 2026-12-24（实验）— 修 4.0.0 验收问题：首次启动自动连千问 + 悬浮球/小组件/Agent 页去丑去废话
- **首次启动自动连本机千问 35B**：新增 `ensureDefaultModelPreset()`，在 `main.tsx` 启动时若用户从未配过模型（Key 为空）直接写入本机千问预设；不再要求先点「连接本机千问 35B」。全新浏览器 profile 实测：不点任何按钮，悬浮球发「只回答：你好」→ 收到本机 7777 的「你好」。
- **悬浮球对话卡精简**：删掉头部「未配模型 · 可本地直答」状态行（内部配置状态不进聊天界面）；空状态从大虚线框改为一行「有什么可以帮你？」；快捷问题从 4 个（会溢出截断）收敛为 3 个且自动换行不溢出；兜底与报错文案删掉 Key、35B、`E:\LocalModels` 路径等内部信息；快捷问题（课表/截止/待办）优先本地秒答，其余走模型。
- **桌面小组件去紫圈**：删除三层蓝紫渐变「模拟壁纸」舞台，预览直接显示桌面卡片本身（浅蓝白底、1px 描边、轻阴影）；去掉外层大卡片与占满整行的蓝色「添加到桌面」按钮，Windows 上不再显示点不动的添加按钮（仅在安卓原生桥可用时显示圆形 + 号）；4×1/4×2 不再被拉齐行高留白洞。
- **Agent 页去废话**：删 60 字能力介绍与风险分级说明、对话区当前模型行、40 字配置教程；云端未就绪提示缩为「云端中转未登录 / 去登录」；空对话提示压成一行；按钮改名「连接本机模型」。
- **验证**：`tsc -b` 通过；vitest 79 文件 612/612（新增首次启动自动套预设且不覆盖用户自有配置的回归测试）；无头 Edge 新 profile QA 16/16（自动连千问、面板无模型状态、空状态、3 快捷不溢出、真千问回复「你好」、小组件无紫圈/无死按钮/无溢出、Agent 页无长文、手机无横向溢出、控制台 0 异常，结果见 `D:\资料哭\_qa\output\4.0.0\fix2-result.json`）；安卓 4.0.1/4001 签名 APK 构建成功并已通过无线 ADB 直接安装到一加 13（安装后启动截图确认新头部与 3 个快捷问题，进程存活、crash log 0 条）。

## 4.0.0 2026-12-24（实验）— Personal Agent 悬浮球默认开启 + 千问 35B + 界面精简
- **悬浮球启动即见**：修正旧版默认 `enabled=false` 且主界面未挂载悬浮球的问题。安卓/浏览器主窗口默认在右下角显示球，可拖动、点开 4 个快捷问题、自由对话、收起；Windows 默认恢复 Mika 式独立球窗，展开时弹出独立对话窗，不再拉伸透明 WebView。只有用户明确关闭才隐藏。
- **安卓前后台接管**：读取 Mika `CapsuleRender` 的前后台处理经验，App 前台隐藏原生球、由主窗口内球提供完整 Agent；退到桌面/其他 App 后原生 `TYPE_APPLICATION_OVERLAY` 球接着显示。已授权悬浮窗的用户重启 App 自动恢复服务；设置开关同步保存原生 enabled 状态。
- **双皮肤与模型**：Mika 深色胶囊与 Pocket 圆头像球均使用资料哭 logo，设置/Agent 页切换后球体即时换肤；一键连接本机千问 35B，主窗口悬浮球实测返回“你好”。
- **界面精简**：设置页新增悬浮球开关，删除未开发的翻译项、主题提示和备份说明；悬浮球设置删除平台/能力长文，只留开关、授权和两套样式；小组件中心删除标题说明、卡片描述和“打开”按钮，只留 14 个真实预览、名称、尺寸与添加操作，自定义收进折叠区。
- **版本纠偏**：作废错误的 `1.10.0`，按用户规则改为 `4.0.0` 实验线；恢复 versionCode 原公式 `主×1000+次×100+修订`，本版为 `4000`，可覆盖 1.9.3 的 `1903`。规范明确功能批次仅 0–9，1.9 之后是 2.0，不存在 1.10。
- **双窗口与原生修复**：Windows 按 Mika 的球窗/卡片窗分离经验新增 `floatpanel`，修复全局 320px 最小宽度把 88px 球窗撑出屏幕，以及手机状态栏 `body::after` 白色遮罩被 WebView2 误套用、盖住卡片顶部 30px 两处原生 bug；球改用 Windows 系统原生拖动，对话卡拖动后收起位置同步，设置开关同时管理两个窗口。
- **验证**：`npm run build` 通过；vitest 79 文件 611/611；Windows 正式内嵌前端原生 QA 9/9（启动见球、真实 Win32 鼠标拖动、展开、快捷问答、收起重开、回主 Agent、零 JS 异常），最终截图确认头像/标题/按钮无白块无裁切；安卓两个构建变体 JVM 各 21/21（共 42 次执行，0 失败）；主界面专项 QA 24/24、控制台 0 异常（含拖动、换肤联动、设置开关、真千问回复、手机布局）；移动 25 页巡检 0 崩/0 白屏/0 报错；Agent 18 次与小组件 61 次逐控件点击 0 报错/0 崩溃/0 白屏。

## 1.9.3 2026-12-23（待测）— 修 1.9.2 验收揪出的真实 bug：云端全线可用 + Agent 无 Key 本地补齐 + 边界加固
- **修复 P0 云端客户端全部请求失败（`src/lib/cloud/cloudClient.ts`）**：`this.fetchFn(...)` 以 CloudClient 实例作 `this` 调用未绑定的原生 `fetch`，在 Chromium/WebView 抛 `Illegal invocation` 被 catch 吞成「连不上云端服务器」。改为 `globalThis.fetch.bind(globalThis)`，并把真实错误原因打进 `console.warn` 日志；`base()` 移到 try 外，未配置地址不再被误包成网络错误。影响面（2.0 全部）随之恢复：连接测试、注册/登录/退出、云同步推送拉取、社区发帖/评论/点赞/解锁/管理员驳回退款、云盘上传下载、雨课堂 push/pull、模型额度、Agent 云端发帖工具。
- **修复 P2 Agent 无 Key 提示与快捷按钮全部落空**：新增 `src/lib/agent/localCommand.ts`（纯函数可单测）并扩展 `tryLocalShortcut`（改 async）。页面提示「未来 45 天有什么截止？」「帮我加一条后天交实验报告的待办」「今天有什么课」「记住我喜欢睡前复盘」与 4 个快捷按钮「未来45天有什么截止？」「今天有什么课？」「帮我读资料库里的真题并分析重点题型」「我有哪些没做完的待办？」全部命中本地模式：
  - 截止雷达：新增「未来 N 天…截止/要交/考试」「近期/本周…截止」等句式；
  - 本地课表直答：今天/明天/后天上什么课，按开学日期算周次并按单双周/周次过滤，显示节次/教室/老师；
  - 未完成待办直答：列未完成项、截止日与剩余天数（逾期标已逾期）；
  - 资料库真题直读：无 Key 时直读原文摘录 500 字并如实说明不能自动生成题型分析（不会假装分析）；
  - 加待办支持「……的待办」句式与「今天/明天/后天/大后天」相对日期（跨月/跨年进位）；「记住……」冒号可省。
- **边界加固（P3 四条）**：`trimHistoryKeepingPairs` 只剩单个工具调用组时整组保留，不再按条数 slice 切出孤儿 `role:'tool'`（并行 40 个工具调用也不会让下一轮上游 400）；`cloudSyncRunner` 的 `rejectedPushCount` 改按 `reconciled.failedKeys.length`（未获服务端 `acceptedIds` 确认的全部条目）统计，不再在 `rejectedIds` 与 `failedKeys` 都非 0 时只取前者少报；`AgentPage` 聊天历史改 ref 懒加载只 `JSON.parse` 一次；`CloudHubPage` 登录/注册统一走 `afterAuth`（注册成功也清空密码/昵称、刷新 `me` 与模型额度）；`WidgetsHubPage.refresh()` 补 `catch`，手动刷新失败给出提示而不是 unhandledrejection。
- **顺手修复版本文件损坏**：`src-tauri/Cargo.toml` 的 `version` 行在上一轮改版本时被写成 `"1.9.2"1"`（非法 TOML，Rust/打包必挂），已在本轮升 1.9.3 时修正为 `version = "1.9.3"`。
- **验证**：新增回归测试 6 条（默认 CloudClient 不注入 fetchFn 可用且 this 绑定正确、本地快捷指令解析 3 组、本地直答 4 类、单个超长工具组保留）；vitest 78 文件 603/603 过；`tsc -b`、`oxlint` 0 error、`npm run build` 通过；`node --test server/test/cloud.test.mjs` 12/12；QA 流程复跑 A1/A1b/A1c/A2/B/C/C2/D 全 8/8 PASS（原 A1/A1c/C/C2 四条 FAIL）；`qa-crawl --phase=pages` 复跑移动端 390×844 与桌面端 1440×900 各 25 页健康检查 0 崩溃/0 空白/0 报错；`qa-crawl --phase=clicks --only=agent,cloud,widgets` 复跑改动页逐控件点击：移动端 94 次、桌面端 151 次，0 报错/0 崩溃/0 空白；新写 `_qa/qa-cloud-e2e.mjs` 真实 Chromium 走 39760 云服务 10/10 PASS（连接→注册→发帖→搜索→详情→点赞→评论/点赞/回复→账本→云盘上传列表→雨课堂脱敏上报/拉取→模型中转额度→退出）；云端库 QA 测试号与测试帖已清理。安卓 `:app:compileArmDebugKotlin :app:testArmDebugUnitTest` BUILD SUCCESSFUL（JUnit 15/15 过），`apk-content` 门禁 PASS（so 内嵌 `index-ug2zlav8.js`）、apksigner V3 校验通过、aapt2 确认 1.9.3/1903。1.9.3 已出 Android arm64 签名 APK（32,973,777 B，SHA256 `c75e1a20…3e48`）与 Windows x64 NSIS 安装包（20,308,139 B，SHA256 `DC21C0C7…4C6F`），另补出 1.9.2 安卓对照基线包（32,969,681 B，SHA256 `9ec320fd…361b`）。

## 1.9.2 2026-12-23（待测，未出包）— 深度自审与体验断点补齐（数据安全/幂等/假状态/原生后台）
- **服务端（`server/lib/handler.mjs` 等，本机 39760 已热重载生效）**：
  - 同步防丢：`push` 超 1000 条返回 400 `too_many_items`（不再静默 `slice` 丢弃），单条非法/超限进 `rejectedIds`、被接受或 LWW 跳过的进 `acceptedIds`；同时间戳冲突墓碑优先于存活项（防删后复活）；未来时钟超当前 5 分钟钳制到 `now`。`pull` 支持 `limit`（1–1000）与 `(pageSince, afterSeq)` 复合游标按 `(updated_at, rowid)` 排序分页，返回 `hasMore/lastUpdatedAt/lastSeq`，`serverTime` 查询前取值作高水位，同毫秒多条跨页零丢失零重复。
  - 社区安全与订单闭环：隐藏帖对非作者（含已登录）统一 404，禁止给隐藏帖/隐藏评论刷赞；新增 `POST /api/admin/unlock/reject`（仅 pending 可驳回为 `rejected`，重复驳回幂等，已确认单驳回 409，原因写入 `refund_reason` 随 `serializeOrder.refundReason` 下发，买家可换新单号重提）；模型上游报错附 200 字原因摘要（不含 Key）；会话表节流清理过期 token；非法 URI 编码返回 400 `bad_uri`；优雅停机与空闲连接关闭。
- **云同步器（`cloudSyncRunner.ts` / `cloudSync.ts` / `cloudClient.ts`）**：
  - 远端墓碑本地删除（原来只合并不删除导致已删笔记被重新推回云端复活）；只写有变化的笔记。
  - 写回持久化后 `realignMetaHashesToLocal` 重读真实行哈希对齐 `meta.hashes`（修复 sanitizer 把 `category` 归一、金额 `fromCents` 取整、`custom_deadlines.note` 丢失等造成的「假脏」无限重推循环），未进 `acceptedIds` 的 push 项回滚 hash 保留重试。
  - 写回前重读本地并对 5 个集合做 `preserveConcurrentLocalEdits` 保留同步在途的用户编辑/删除；模块级 `activeRun` 防手动/自动并发重入；push 按 500 分批；游标取推送前高水位 `serverTime`。
  - `cloudClient` 请求默认 25s 超时（健康检查 8s、文件传输 120s），401 `unauthorized` 自动清 token 并广播 `zlk-cloud-auth-changed` 事件联动页面登录态；新增 `syncPull` 自动翻页与 `adminRejectOrder`。
- **Personal Agent（`AgentPage.tsx` / `contextCompactor.ts` / `localAgentData.ts`）**：对话历史持久化到 `localStorage` 使切页回来模型不失忆；`trimHistoryKeepingPairs` 按「assistant(tool_calls)+tool」组裁剪，剔除前导孤儿与未应答残缺组，防上游 400；停止/重发用 controller 身份比对防旧异步回写覆盖新会话；本地兜底路径 try/catch/finally 防漏 `setBusy(false)`；工具层复习到期数不再 `0 || cached` 回跳，`read_material_content` 支持从真题库 `materials` 的 `Blob` 提取正文；云端模型未登录横幅一键填本机地址跳登录。
- **4.0 原生主动提醒（`ProactiveLogic.kt` / `ProactiveBridge.kt` / `nativeProactive.ts`）**：新增 `onceOnly` 候选类型——早报与晚复习同一 id 绝不因冷却结束重弹（修掉早报一天弹 3–5 次的问题），迟到超 30 分钟不补弹；前端复习候选跨午夜顺延到明天或距早报 <2h 时不重复生成，防 07:30 早报+复习双弹；通知 ID 改为候选哈希稳定值（`40000..439999`）互不顶掉，发送成功才计预算与写 history；新增后台心跳 `lastTickAt/lastResult` 并在页面展示；免打扰/预算/冷却输入防抖自动同步原生。
- **安卓小组件与权限回刷**：`WidgetLogic.freshnessFooter` 显示「HH:mm 更新」（超 6h 标「较旧」），进程被杀系统重绘缓存也能看出时效；`MainActivity.onResume` 延迟回刷 `__zlkPowerChanged` 修从系统电池/通知设置页回来权限状态不刷新；`WidgetsHubPage` 手动刷新与固定到桌面有明确结果反馈。
- **页面体验（`CloudHubPage.tsx` / `RadarPage.tsx` / `saveTextFile.ts`）**：附件下载只拉一次且复用 `saveBlobFile` 走 `LibraryImport` 原生分块导出桥（修复安卓 WebView blob 下载被静默吞掉的问题）；管理订单状态中文映射、pending 显示「确认到账/驳回申请」、refund 仅对 confirmed 显示、买家可看订单状态与驳回原因；一键填入地址即保存并测连接；社区搜索 350ms 防抖+分页加载更多+评论回复人昵称与引用；云盘上传前 50MB 预检与 file input 重置；雷达手动刷新/日期校验、课醒只看未处理与转待办反馈、云端声纹 28MB 预检与 busy 态。
- **验证**：服务端 `node --test server/test/cloud.test.mjs` 12/12 过；前端 vitest 77 文件 597/597 过（含 designTokens 与 releaseNotes 门禁）、`npm run build`（含 `tsc -b`）通过、`oxlint` 0 error（170 存量 warning 未顺手改）；安卓 `:app:compileArmDebugKotlin :app:testArmDebugUnitTest` BUILD SUCCESSFUL（JUnit 15/15 过，0 失败）。本机 39760 已重启加载新代码，真实 HTTP 冒烟通过（reject 闭环/幂等/驳回后新单号重提、同毫秒 7 条 `limit=2` 跨 4 页 7 唯一 ID 0 重复、非法 URI 原始请求 400）。**未出 NSIS/APK 安装包，手机桌面小组件与杀后台通知效果待出包后真机验证。**

## 1.9.1 2026-12-23（待测，未出包）— 本机云服务器常驻部署 + 3.0/4.0 剩余项补齐
- **本机云服务器部署上线（用户指定「服务器就是这个电脑」）**：Node 后端部署于本机 39760 端口（`ZLK_HOST=0.0.0.0`，数据与日志落 `D:\zlk-server-data`），通过 Startup 快捷方式开机自启 + `server/run-server.ps1` 守护循环（异常退出 5 秒自愈拉起，WMI 脱离会话启动）。Windows 客户端连 `http://127.0.0.1:39760`，同 Wi-Fi 手机连 `http://192.168.1.101:39760`。新增 `network_security_config.xml` 仅放行本机/局域网/模拟器回环明文 HTTP，其余仍禁明文。模型中转接入本机 Basalt 面板（`127.0.0.1:7777`）免费本地模型（Key 只在服务端 `.env`），实测对话与工具调用成功；三方中转 Key 分组无权限已弃用。
- **3.0 小组件铺开**：从 5 款扩到 **14 款**（新增 `next_course`/`tomorrow_courses`/`week_progress`/`continue_read`/`library_stats`/`recent_notes`/`quick_record`/`exam_countdown`/`quick_grid`），`quick_grid` 四按钮专用布局分别直达导入/搜索/一键录音/课表；`recent_notes` 遵循 C01 只显示标题，`continue_read` 带 `targetDocId` 直达资料。修复 `MainActivity` 冷启动 `__zlkOpenPage` 未挂载即清 pending 导致丢跳转的问题（多代重试投递 + 回调确认才清 pending + `onNewIntent` 补 `setIntent`）。无数据源的 F 积分/荣誉组件不做。
- **3.0 课醒剩余口径补齐**（`keqingAnswer.ts`、`RadarPage.tsx`）：用户主动点击生成 AI 参考解答（cloud 中转优先、本机 Key 兜底、禁止编造硬性要求提示词，可复制或 `putNote` 存笔记）、一键写入 `CustomDeadline` 加入雷达提醒、PDF 命中页「打开第 N 页」直达阅读器对应页。
- **4.0 原生后台主动跟进**（`proactive/ProactiveLogic.kt` + `ProactiveBridge.kt`，JS 桥 `ZlkProactive`）：前端同步真实复习到期候选与设置到 SharedPreferences，`AlarmManager.setAndAllowWhileIdle` 每 15 分钟唤醒检查，跨午夜免打扰、日预算、冷却、`maxPerBatch` 门禁纯逻辑化，`BOOT_COMPLETED` 自恢复闹钟，通知点击深链拉起 `MainActivity`。修复前端 5 分钟 tick 传 `reviewDueCount: 0` 假数据的问题。
- 验证：`npx tsc -b` 0 错、前端单测 77 文件 588/588 全过、ESLint 0 error、Web build 通过；安卓 `:app:compileArmDebugKotlin :app:testArmDebugUnitTest` BUILD SUCCESSFUL（JUnit 12/12 过）。本机服务真实 HTTP 验证登录、同步 LWW、发帖评论、跨账号付费确认幂等、模型对话与工具调用。版本升至 `1.9.1`，**未出安装包，手机真机桌面小组件与后台通知待出包后实测**。

## 1.9.0 2026-12-23（待测，未出包）— 2.0/3.0/3.5/4.0 + Personal Agent + Mika 经验落地
- 本轮用户明确批准「把 2.0、3.0、4.0 全部做出来 + Personal Agent + 借鉴开源 Mika」，一次性交付源码实现。基线为工作树内未提交的 1.8.2，全部新功能标「待测」，未真机验证、未打安装包。借鉴经验对照见 `docs/Mika代码经验与落地对照.md`。
- **3.5 + 4.0 Personal Agent**（`src/lib/agent/*` + `src/AgentPage.tsx`）：19 个工具（含 2.5 `read_material_content` 直接提取 PDF/Office 正文用于题目与资料分析，读/写/外部三级审批门，external 会话级降级无效，只能单次确认；epoch 作废 + cancel 竞态拦截 + 幂等缓存）；上下文自动压缩、工具死循环检测与无 tools 收尾；长期记忆（偏好/事实/计划/人脉，敏感词与身份证/银行卡/手机号拒记、遗忘可撤销、置顶、推断标注、用到/写入透明回执、落盘失败锁保护）；主动跟进默认关（早报/考前/晚间复盘/明日课、跨午夜免打扰、日预算、冷却、FNV 去重，App 存活每 5 分钟检查并经 `ZlkWidget.notify` 发本地通知）；direct（复用本机 `ZlkAi` Keystore 或 OpenAI 兼容 fetch）/ cloud（云端模型中转站）双通道，未配 Key 有本地快捷指令兜底。
- **2.0 云端后端**（`server/`，Node 原生 `node:http` + `node:sqlite` 零第三方依赖）：scrypt 密码哈希与 token 哈希存储、增量云同步（软删除墓碑不复活）、真题/笔记社区（发帖/试读摘要/付费锁定正文与标题兜底、点赞防重、嵌套回复、作者权限删评）、个人云盘（sha256 秒传去重、鉴权下载）、人工转账解锁单号去重 + 管理员凭 `ZLK_ADMIN_KEY` 对账放行与幂等退款冲正、模型中转站（Key 只在服务端、日 token/请求双配额 429）、雨课堂快照强制剥离 Cookie/token/password、声纹接口未配上游明确 503。前端 `src/lib/cloud/`（`cloudClient.ts` + `cloudSync.ts` + `cloudSyncRunner.ts` + `CloudHubPage.tsx`），云端 token 不进 `.zlkpack` 备份。
- **2.0 课醒 + 2.5 衔接 + 声纹**（`src/RadarPage.tsx`、`keqing.ts`、`nativeDiarization.ts`、安卓 `SpeakerDiarizer.kt`/`DiarModelLogic.kt`）：口头作业/考试识别一键转待办或忽略；PDF 课件按重点词定位「第 N 页」；声纹支持应用内填模型 URL 下载到 `filesDir/diar` 离线加载，或走云端声纹中转。
- **3.0 原生桌面小组件**（安卓 `widget/` 4 个 Kotlin 文件 + 布局与 5 份 `widget_info` XML + Manifest 5 个 receiver + `src/lib/widgetBridge.ts` + `WidgetsHubPage.tsx`）：截止/课程/待办/复习/Agent 提醒 5 款 RemoteViews 组件，3 行槽位快照、点击深链直达页、一键固定到桌面、显隐与排序自定义；App 存活每 5 分钟自动推送快照。
- 版本：4 个版本文件与 `Cargo.lock`/`package-lock.json`/`build.gradle.kts` 兜底值统一 `1.9.0`（versionCode 公式不变得 1900）；新增测试覆盖 agent 各模块/cloudSync/widgetBridge/server API；全部标「待测」，未打 `-stable`。

## 1.8.2 2026-12-22
- 录音后台可用：录音器改为 App 级常驻（切页不再卸载、不会停录）；录音中离开录音页或按返回键自动收成底部悬浮小条（计时 / 收起 / 暂停 / 结束 / 点开回整屏），录音页顶栏加「收起」；非录音页不做安卓模型预热
- 3D 地图回到地图页统一外壳：删掉 1.8.0 的整页「数字孪生大屏」（`CampusTwinPage.tsx` / `CampusTwin.css` / `lib/campusTwin.ts` / `lib/campusTwinArt.ts` / 单测），3D 与 2D/像素共用同一套顶栏、搜索、分类、侧栏；舞台右下加 3D 工具条（昼夜 / 俯视 / 自动旋转），修掉 3D 缩放按钮方向相反
- 三张地图统一「显示名称」开关：2D 原来顶栏的「N 个地点 · 百分比」与 3D 自带名称按钮都换成同一个开关（`data-map-names-toggle`），2D/像素控标注层，3D 控 `layers.labels`
- 3D / 像素改为按需下载：`src/lib/mapPacks.ts` + `src/lib/useMapPack.ts` 从 zlk-assets 的 `map-packs/` 拉 `campus-twin.json`（102KB）与 `campus-pixel.webp`（1.5MB，3072×2114 画稿离线导出）存 IndexedDB；点开未下载的视图先出下载面板（进度 / 失败原因 / 重试），数据不进 APK
- 像素视图减负：手机端不再现场绘制上千条 sprite（画稿代码挪到 `src/lib/pixelArtSource.ts`，由 `scripts/geo/export-pixel-pack.mjs` 无头 Chrome 导出 webp），`PixelMapCanvas` 只剩视口 `drawImage`
- 单测：删除 `campusTwin.test.ts`（被测模块已删），其余 64 文件 538 测全过
- 版本 / 验收：版本号 1.8.2（versionCode 1802）；Cave Verify 探针适配下载面板（本地起 pack 源 4199 + `localStorage['zlk.mappack.base']`，断言 3D/像素先走下载面板且三视图都有名称开关）

## 1.8.1 2026-12-22
- 修复点田字格（像素视图）闪退：真机实测 3D 切像素时 `Gfx dev` 暴涨到 470MB、进程 RSS ~1GB 被 ColorOS 以 `o-stop(40)` 杀掉。像素源图与矢量底图画布强制走 CPU 2D 后端（`willReadFrequently`），首次构建延后两帧等 3D 场景卸载；`CampusTwinScene.dispose()` 补全贴图/渲染目标释放并调用 `forceContextLoss()` 立即归还 WebGL 显存
- 拖动跟手：3D 拖动/双指平移/捏合改为直接写入相机当前值（对齐 OrbitControls 调用时机，不再等阻尼追帧），灵敏度按屏高换算（拖满一屏转一圈）；松手带旋转惯性衰减；程序化定位/复位仍保留阻尼过渡
- 新增「名称」开关：工具条第 5 键一键显示/隐藏建筑名称标签（与图层面板「建筑标注」联动）；修掉关闭标注后旧标签仍残留在屏幕上的 bug
- 日景重做：去掉日夜两层共面地面造成的横向 z-fighting 条纹（单层地面按昼夜换贴图），底板/网格跟随昼夜；白天补太阳光晕天空、暖阳冷影墙体与映天玻璃、树冠/屋顶/设备提亮、地面配色加饱和、降低日间雾与泛光
- 参考：three.js `OrbitControls`（拖动即时 apply、按屏高换算旋转、双指 dolly+pan 状态机）与 GitHub 校园数字孪生项目的光照/控制器做法
- 版本 / 验收：版本号 1.8.1（versionCode 1801）；Cave Verify 10 门禁全过并安装到一加 13

## 1.8.0 2026-12-22
- 3D 地图整体替换为「校园数字孪生 · DIGITAL CAMPUS」全屏大屏：`src/CampusTwinPage.tsx` + `src/CampusTwin.css`（全部色值走 `theme.css` 的 `--ct-*` token），`CampusMapPage` 在 3D 模式直接渲染该页，2D / 像素视图未动
- 顶栏：校徽 + 标题、三页签（校园总览 / 路线漫游 / 运行监测）、实时时钟、昼夜切换、全屏、2D/3D/像素切换
- 左侧「校园探索」：搜索、7 个分组共 54 个地点（自绘规划图缩略图）、只看收藏；地点详情含规划图、标签、运行监测（模拟数据）、全景/定位；路线漫游 3 条线（狮山南湖 5 站 / 教学与科研 6 站 / 校园生活 6 站）自动飞行播放；运行监测 4 指标 + 分区负载
- 3D 场景：`src/lib/campusTwinScene.ts`（Three.js）在 OSM 真实几何上渲染 423 栋建筑（按类别估高、亮灯窗）、508 条道路、44 处水体、60 片绿地、63 块运动场地；`src/data/campusTwin.ts` 由 `scripts/geo/build-campus-twin.mjs` 生成派生数据：2991 棵树、1330 盏路灯、131 辆车、16 个停车场（树木/路灯/车辆/楼层/亮灯为程序化布点与表现，非实测；地理数据 © OpenStreetMap 贡献者，ODbL）
- 交互：工具条三维视图/俯视图/图层（标签/路灯/树木/车辆/雨雾）/自动旋转；小地图、罗盘、缩放、定位、操作帮助、建模说明；桌面与手机双布局
- 单测：`src/lib/campusTwin.test.ts` 覆盖分组穷尽/筛选/路线站点真实/模拟监测确定性/时钟/数据对齐
- 版本 / 验收：版本号 1.8.0（versionCode 1800）；Cave Verify 10 门禁全过并安装到一加 13

## 1.7.2 2026-12-22
- 2D 地图：`CampusMapPage.tsx` 重写指针手势层——单指拖动平移、双指捏合缩放（`pinchMapView` 锚点不漂移）、触屏双击放大、桌面滚轮缩放；地点/建筑标注改为 HTML 叠加层，字号固定屏幕像素，`layoutMapLabels` + `declutterScreenPoints` 做防重叠避让；新增指北针、动态比例尺、固定层级标记；放大只增加显示的地名数量（≥1.7× 露出建筑名）
- 3D 地图：新增 `src/lib/campus3d.ts` + `src/Campus3DView.tsx`，原生 WebGL1 真实三维建模，423 栋 OSM 建筑按真实轮廓三角剖分/挤出（屋顶 + 按 OSM 楼层分带的墙体），无 three.js 新增依赖；地面 1000×688 贴图含边界/绿地/水体/运动场/道路/楼栋底图；支持单指旋转、双指捏合缩放平移、双击/双击拉近、轮盘缩放、地点定位与选中高亮真实轮廓；HTML 屏幕标记与标签避让
- 像素地图：新增 `src/PixelMapCanvas.tsx`，`build-campus-geo.mjs` 生成 8 格像素栅格（125×86，1606 个建筑格），源画布按地形/道路/水体/草地抖动/运动场/建筑层高分色绘制，显示用最近邻硬边放大；新增博园、南苑、宝积苑、步行街 4 个实测片区（地点 50→54），核正三教、四教、清真食堂、博物馆、校医院等描述
- 单测：`campusMap.test.ts` 覆盖 54 地点/OSM 几何/像素栅格/双指捏合锚点/标注避让/收藏；新增 `campus3d.test.ts` 覆盖三角剖分、423 栋网格、选中高亮与相机投影
- 版本 / 验收：版本号 1.7.2（versionCode 1702）；Cave Verify 探针升级为双指捏合、WebGL `map3dReady`/拖动 yaw、像素画布 125×86、固定字号标签；真浏览器 390 截图 + 一加 13 真机 2D/3D/像素验收

## 1.7.1 2026-12-22
- 校园地图改为华农主校区真实几何（OSM，© OpenStreetMap contributors，ODbL）：`scripts/geo/build-campus-geo.mjs` 从 Overpass 原始响应 `output/osm-hzau.json` 解析真实校园边界 relation 10811687、423 栋建筑（108 栋带名）、508 条道路、44 处水体、60 片绿地、63 处运动场地，投影/简化/量化为 1000×688 离线画布，生成 `src/data/campusGeo.ts`（约 108KB，不联网）
- 三视图全部重绘：2D 用真实建筑/道路/水体/绿地轮廓；3D 按 423 栋真实轮廓逐栋等距拉伸（建筑高度为示意夸张）；像素按 16 单位网格量化真实轮廓、建筑方块合并成 shadow/base/top 三条 path
- 交互升级：拖动平移、＋/－ 与双击缩放、全图复位、地点「定位」聚焦；搜索/分类/收藏保留，扩充到 50 个真实地点（图书馆/行政楼/一至四教/桃园·荟园·清真·教工·一招食堂/荟园·北苑宿舍区/新老体育馆/三个运动场/校医院/国家重点实验室/青年湖等）；选中时高亮对应真实轮廓；放大后显示真实建筑名
- 移除旧版无真实对应的自造地点（竹苑/橘园/求实楼/狮子山广场/南湖岸线等）；页脚与 releaseNotes 标注 OSM 署名及「仅作认路参考，非测绘/导航，以学校官方为准」；新增单测断言真实几何数量/坐标/搜索/投影，Cave Verify 契约与探针同步更新为 423 栋建筑、5 个食堂、缩放/复位/定位与真实 3D 建筑
- 版本 / 验收：版本号 1.7.1（versionCode 1701）；Cave Verify 10/10 全过（contract 35 项、vitest 530 条 + Python 41 条、真浏览器 390/360 三视图与缩放/复位/定位）；一加 13 真机安装并实拍验证 2D/3D/像素三视图；分支 `feat/real-campus-map` → `explore`，tag `v1.7.1`，`main` 不动

## 1.7.0 2026-12-21
- 新增「校园生活」页（「我」页和侧栏直达），5 个离线本机页签：空教室 / 洗衣 / 浴室 / 座位 / 考研；不接教务、学习通、洗衣机、水控、图书馆或一卡通接口
- 空教室（A13 离线版）：`src/lib/emptyRooms.ts` 教室清单 + 手动占用时段 + 用 `我的课表` 排除同名教室（教室写法归一、容量校验、去重）；结果明确标注为「清单内空闲」，并提示华农官方查询路径（企业微信 → 华中农大微校园 → 教育教学在线 → 空闲教室）
- 洗衣房看板（D4 离线版）：`src/lib/laundry.ts` 位置/机器编号/洗涤时长（30–60 分钟），开始洗/洗完了/报故障/恢复空闲，按开始时间计算剩余分钟并自动变「待取衣」
- 浴室 / 洗浴（D5 离线版）：`src/lib/shower.ts` 淋浴位清单、开放时间、手动故障、开始洗浴计时、结束写本机记录并统计今日洗浴时长
- 图书馆座位预约备忘（D3 离线版）：`src/lib/seatBookings.ts` 场馆/区域/座位/日期/时段记录，签到/完成/取消/删除、按临近排序与到期标签；一键打开华中农业大学图书馆官网
- 考研（B6 离线版）：`src/lib/kaoyan.ts` 初试倒计时（默认 2027-12-18 预估可改，以研招网为准）、意向院校/专业/科目/分数线/备注收藏、一键加入校历倒数日、研招网与华农研究生院入口
- 新增「校园地图」页：`src/lib/campusMap.ts` 24 个华农主要地标示意数据；2D 平面 / 3D 等距 / 像素（4 格网格）三视图可切换，搜索、分类筛选、收藏地点；离线示意图不申请定位、不请求地图 API；SVG 只走品牌 token
- F7 备份扩展：`BACKUP_LOCAL_KEYS` 增加空教室、手动占用、洗衣、浴室淋浴位/记录/进行中、座位预约、考研、地图收藏共 9 个键，随 `.zlkpack` 导出/恢复并保留白名单校验与失败回滚
- 版本 / 验收：版本号 1.7.0（versionCode 1700）；新增单测 `campusLife.test.ts` 与 `campusMap.test.ts`；Cave Verify 契约/探针扩展空教室、洗衣、浴室、座位、考研、地图三视图与 360 宽溢出；全部门禁通过才装一加 13
- 分支：`feat/campus-life-map`（tag `v1.7.0`，推 `explore`，`main` 不动）
- 说明：本轮补齐的是离线/本机版；教务/学习通/第三方洗衣机/水控/图书馆实时接口仍不接（需账号或逆向、易失效并触及平台条款）；「正航通」按公开检索到的「航院通（郑航通）」开源项目理解，只借鉴其「空教室筛选 + 校园公告/办事入口」的离线思路，不抄代码；华农官方 3D 校园地图旧 GIS 链接已不可访问，页面标注以「掌上华农」或学校官网为准

## 1.6.0 2026-12-21
- 课表导出 .ics（A10）：按学期第一周周一 + 周次展开成具体日期的 VEVENT，带教师/节次说明和提前 15 分钟 VALARM；缺开学日/空课表/无效周次给中文错误不生成坏文件；参照 FunClass IcsExporter（MIT）思路
- 课表表格导入（A5）：新增 `src/lib/timetableTable.ts`，支持 CSV / TSV / Excel(.xlsx，JSZip 读 sharedStrings + 第一张工作表)，表头别名/乱序识别，支持「节次」合并列或「开始节+结束节」，坏行跳过并计数；导入弹层新增「下载模板 / 导入表格」
- 取件码页新增「我的包裹簿」（C4 精简大字码 + C7）：12 家快递公司、取件码、驿站/地址本（历史去重候选）、备注；待取/已取/撤销/删除；全屏大字码亮码；全部本机存储 `ziliaoku-parcels-v1`，不读短信/通知/剪贴板
- 学习工具新增「记账」页签（D10）：支出/收入、金额（分累加避免浮点误差）、7 个分类、日期、备注；今日支出/本月支出/本月收入/本月结余；导出 CSV；本机 `ziliaoku-ledger-v1`
- 绩点页新增「目标绩点」（A11 增强）：按当前加权绩点与计划新增学分，算新课程平均绩点需达到多少，超出制上限明确提示；学习计时新增「导出 CSV」（B4 增强）
- 备份 F7：`.zlkpack` 新增 `local.json`（课表/学期、考试、待办、绩点、学习记录、取件自定义链接、包裹簿、记账），恢复前快照、失败回滚；meta 白名单补 `calendar-countdowns` 多倒数日
- 版本 / 验收：版本号统一 1.6.0（versionCode 1600）；`cave-verify.mjs` 契约扩到课表 ICS/表格、包裹簿、记账、目标绩点、备份覆盖，真浏览器探针新增包裹添加/大字码/已取、CSV 表格真实导入、目标绩点、记账真实新增与 360 宽溢出；全部门禁通过才真机安装
- 分支：`feat/offline-toolbox`（tag `v1.6.0`，推 `explore`，`main` 不动）
- 未做（待后续）：A4 课表图片 OCR、A1 教务同步、A13 空教室、A14 选退课、B1 学习通、D 类需要学校账号/逆向接口的生活服务、F1/F2/F4 桌面组件（1.1.38 已移除原生组件）、PalmZZU 悬浮球判题、课序 PLUS 式 Agent

## 1.5.0 2026-12-21
- 学习工具（新页，`tools` 路由）：「待办 / 绩点 / 学习计时」三个页签；手机端从「我」页「学习工具」直达（侧栏在手机隐藏），侧栏同步加入口
- 待办清单（B3 精简版）：填写标题与可选截止日期，支持新增、编辑、勾选完成/取消、删除；未完成按截止日期临近排序（无日期靠后），已完成沉底；逾期未完成标红；上限 200 条，存本机 `ziliaoku-todos-v1`
- 加权绩点（A11 离线）：录课程名、学分（0.5–20）、百分制成绩（0–100）、必修/选修；实时计算加权平均、4.0/5.0 制绩点、已算学分、必修绩点；4.0 按常见分段近似、5.0 按 (分数−50)/10，明确提示以本校教务规则为准；上限 100 门，存本机 `ziliaoku-grades-v1`
- 学习计时与补录（B4 精简版）：正计时开始/暂停/继续/结束并记入（按分钟）、手动补录内容/分钟/日期、删除记录、今日与累计时长统计；上限 500 条，存本机 `ziliaoku-study-sessions-v1`
- 版本 / 验收：版本号统一 1.5.0（versionCode 1500）；`npm run cave:verify` 扩展学习工具契约（单测存在、三页签、真浏览器真实新增待办/课程/补录、今日/累计统计、360 宽溢出）与手机入口探针
- 分支：`feat/campus-quick-tools`（合入 `explore`，tag `v1.5.0`，`main` 不动）

## 1.4.0 2026-12-21
- 校园服务（新页，`campus` 路由）：分「网课 / 考试 / 馆藏 / 校园攻略」四个页签；网课列学习通、智慧树、中国大学MOOC、雨课堂、学堂在线官方入口；馆藏列华中农业大学图书馆、本科生院、中国知网入口；全部只外跳官方页面，不登录、不抓账号
- 手机入口：手机端侧栏隐藏，「我」页新增「取件码 / 校园服务」并排入口（取件码、校园服务都能从底栏「我」直达，不用侧栏）
- 考试信息：手动新增/编辑/删除考试（名称、日期、时间、地点、座位号），存本机 `ziliaoku-exams-v1`，未过期按临近排序、已过期置后；可一键「加入倒数日」写入校历；50 条上限、非法日期/时间/空标题有中文拦截
- 校园攻略：内置 5 篇本地攻略（开学、调课、考试周、图书馆、取快递），按篇展开，不依赖网络
- 合并 1.3.0 未出包内容：取件码页（3 身份码 + 4 待取快递，原生 `ZlkPickup` 链式跳转）、校历多倒数日、课表 JSON 导出/导入（`ziliaoku.timetable` v1）
- 版本 / 验收：版本号统一 1.4.0（versionCode 1400）；`npm run cave:verify` 扩展校园服务契约与真浏览器探针（四页签、考试真实新增、攻略展开、360 宽溢出），全部门禁通过才真机安装
- 文档：`GLOSSARY.md`、`docs/adr/0001-campus-services-local-first.md`、`docs/agents/*`、`docs/superpowers/plans/2026-12-21-campus-services.md`
- 分支：`feat/campus-quick-tools`（合入 `explore`，tag `v1.4.0`，`main` 不动）

## 1.3.0 2026-12-21
- 取件码：新增「取件码」页（3 个身份码大按钮 + 4 个待取快递入口），安卓走原生 `ZlkPickup` 链式跳转（自定义/内置 deeplink → App 主入口 → 网页兜底）；只按包名跳转，不读短信/通知/账号；Manifest 仅补包可见性 `queries`；入口链接支持自定义
- 校历：新增多个倒数日（置顶、编辑、删除、每年重复；每年 2 月 29 日按平年落到 2 月 28 日），存本机日历 meta，不改旧倒计时目标数据
- 课表：新增课表 JSON 导出/导入（`ziliaoku.timetable` v1，规格 `docs/课表JSON格式.md`），导入按同课名+同星期+同节次+老师兼容合并，不清空已有课表；本地未设开学日才采用文件里的学期
- 验收：新增 `scripts/loop/cave-verify.mjs`（`npm run cave:verify`）循环验收门禁，全部通过才执行真机安装
- 分支：`feat/campus-quick-tools`（从 `feat/class-ai-mvp` 01b37fb 切出）

## 1.2.0 2026-12-21
- 课堂录音新增「AI 整理」：录音详情 → AI 整理 → 课堂摘要 / 考点清单 / 复习卡 → 存进现有 `notes` 表并挂回录音；再次打开可直接查看，重新生成覆盖同一条笔记
- 模型接入：兼容 OpenAI `/chat/completions`；接口地址 / 模型名 / API Key 在本机配置，安卓走原生 `ZlkAi` 桥（HttpURLConnection + Android Keystore AES-GCM 加密 Key），Windows/浏览器走 fetch + 本机存储；Key 不进日志、备份和代码
- 长文稿：超过 6000 字自动切片提要后合并，不丢内容；模型输出做 JSON 清洗与字段校验，失败给出明确原因
- 修复从「我的复习」进入录音时标题、文稿和音频草稿未装载，导致详情为空、AI 整理拿不到文稿的问题
- 规格：`docs/agent-v1-spec.md`（单人 / 单闭环 / 单指标）
- 验证：`tsc -b` 通过；单测 52 文件 / 436 条通过；`oxlint` 0 error（131 原有 warnings 未新增）；生产构建通过；安卓 Kotlin 编译通过；本机 Qwen3.5-9B 端到端 49.1s 通过，外部 OpenAI 兼容接口端到端 14.7s 通过

## 1.1.39 2026-12-20
- 瘦身：安卓不再重复打包前端 assets（页面由 Rust custom-protocol 内嵌提供），APK 从 41,233,918 字节降到 32,665,905 字节（-8.57MB / -20.8%）
- 校历：手填倒计时目标过期后显示「N 天前已过」，不再显示容易误解成当天的「0 已过」；清除目标失败会提示原因
- 真题：修复「军事理论.zip」q557 分享提取码校验失败（换用同内容 xuuu 备用分享）；远端索引为空时不再清空本地内置列表；索引缓存键升到 v2，避免旧坏链缓存继续生效
- 搜索：结果列表 key 改为条目唯一 id，避免同一资料多页命中时 React key 冲突
- 导入：主页选文件后重置 input，修掉同一文件重新选择不触发导入；粘贴识别函数改名，消掉 oxlint hooks 误报错误
- 体测：自定义评分表拒绝空字符串阈值（不再当 0 分）；输入框加长度上限；保存/删除成功清理残留错误提示并给删除成功反馈
- 验证：`tsc -b` 通过；`oxlint` 0 error / 131 warnings；单测 50 文件 / 419 条通过；APK v2/v3 签名验证通过；一加 13 覆盖安装后冷启动、版本自检 1.1.39 一致、无 AndroidRuntime 崩溃日志

## 1.1.38 2026-12-20
基于 1.1.37 新开 `release/1.1.38` 分支，砍掉彩蛋、取经积分、桌面小组件三个模块，保留真题页第一批 24 条友友校园网盘资料，并发布到官网下载页。
- 移除彩蛋与取经积分：删除 `src/features/rewards`，清理搜索彩蛋触发、PDF 双击彩蛋、导入送积分提示、取经积分页与设置页积分入口
- 移除桌面小组件：删除前端 `widgetSync` / `widgetSnapshot` 与设置页组件管理，删除安卓 `widget` 原生包、Manifest 里的组件接收器、小组件资源及开机重绘权限
- 保留网盘资料：真题页 24 条资料卡片、提取码 q557、点卡片直接进网盘链接页与「打开网盘」跳转均保留
- 版本管理：版本号 `1.1.38`，Android `versionCode 1138`，新增分支 `release/1.1.38`、tag `v1.1.38`、Release 与官网下载页同步
- 验证：`tsc -b` 通过；单测 50 文件 / 419 条通过；前端构建、Rust Android 库、Gradle arm64 Release、APK 签名校验通过；一加 13 真机验证冷启动、版本自检、设置页无积分/小组件入口、真题页网盘卡片与详情页

## 1.0.98（待测）2026-12-13
横屏解锁 + 清晰度修复 + 四条安全加固。17 项自动门禁全过（tsc 0 error / 192 用例 / 崩溃类静态规则归零 / 横屏 792×360 实测）。
- 方向自由：Manifest 与 `MainActivity` 由钉死 `portrait` 改为 `fullUser`，跟随用户系统旋转设置——用户锁竖屏就竖屏，开自动旋转就横竖都能看，App 不替用户决定。横屏 792 CSS px 落进已有桌面断点，实测四个主页面零横向溢出、零越界固定层
- 双页对开在手机上终于可用：横屏每页宽度是竖屏的两倍多，不再是 150 CSS px 的半残
- 弹窗裁切：`.modal` 补 `max-height: calc(100dvh - 36px)` + `overflow-y: auto` + `overscroll-behavior: contain`。原来没有高度约束，矮视口（横屏 / 大字号）下弹窗超出屏幕且滚不动
- PDF 清晰度：渲染 DPR 由硬卡 `≤2` 改为跟随设备真实 DPR（本机为 4），改用整页位图总宽兜内存。原来连 100% 都只画一半分辨率，字一直发糊
- 启动文案：`index.html` 的 `#boot-fallback` 去掉「正在打开资料哭…」，改纯底色层；仅 6 秒白屏兜底或未捕获异常时才显示居中报错
- toast 跑位：`.toast` 由 `left:50%+translateX(-50%)` 改 `left/right:0 + margin:auto + width:fit-content`，配专用 `toast-in` 关键帧。原来 `rise-in` 改写 transform 会丢掉 `-50%`，提示从右边弹出再跳回中间
- 安卓 Manifest：删掉遗留的 Android TV 声明（`uses-feature leanback` + `LEANBACK_LAUNCHER`）
- 安全 · 更新来源：`UpdateManager.download()` 增加 https + GitHub 域名白名单，杜绝被引导下载任意 APK
- 安全 · 校验语义：`verify()` 在无官方 sha256 时由返回 `"ok"` 改为 `"unknown"`，UI 明示「没有官方校验值」，不再把未校验伪装成已校验
- 安全 · 外部样式：`safeCss()` 拦截远程 `url(...)`（整体替换为 `url(blocked-remote)`）与 `position:fixed/sticky`（改 static），防止外来 EPUB/HTML 覆盖界面与外联追踪
- 更新检查：`updater.ts` 加 8 秒 `AbortController` 超时，弱网不再无限转圈
- 回归：新增 `src/lib/foreignContent.test.ts` 8 条安全用例；新增 `scripts/loop/landscape-probe.mjs` 横屏取证脚本

## 1.0.97（待测）2026-12-13
上线前终审版：按 100 条真实 bug 清单清 P0/P1，17 项自动门禁全过（类型 0 error / 184 用例 / 崩溃类静态规则归零 / CDP 手机视口实测）。
- 数据安全：新增 `src/lib/safeStorage.ts`，全项目 `localStorage` 读写走 try 兜底，写失败返回布尔；存满、隐私模式、断电不再白屏
- 批量下载：`checkVersions()` 移进 try，reject 不再让 `batchLock` 永久为 true（原来「保存所选」会永久灰死）
- 主键：新增 `src/lib/ids.ts` 的 `newId()`，`crypto.randomUUID` 缺失时兜底，旧 WebView 不再报错
- 留言数据层：`asNote` 兼容数字 id（老数据不整批丢）、回复 id 带随机后缀（同毫秒不撞 key）、`writeAll` 返回布尔、`addNote` 失败返回 null；新增 `myCommentEntries()` / `removeMyComment()`
- 判题：`correctIndex` 三层兜底（判断题认 正确/对/是/√/T；选项无 `A.` 前缀按正文包含匹配；最后按 A-D 序号）
- 课表：`library-back` 事件补六层逐层关闭；`jumpToDate` 对未设首周/早于首周给明确提示；改首周后重算 `viewWeek`；浮层开着禁横滑
- 录音：AudioContext 失败先标丢弃再 stop，不再产生幽灵空录音；`asrReset` 定时器可清理
- 样式收口 `src/Audit11.css`：字号 11px 下限、`100vh`→`100dvh`、tabbar 手机端统一 60px、答题对错色改 token、桌面 paper-nav 铺满
- 门禁：新增 `scripts/loop/bug-scan.mjs`（17 条规则）与 `scripts/loop/hitl-release-check.mjs`（17 项自动 + 10 项人工）

## 1.0.92（待测）2026-12-13
- 真题做题页：左滑下一题、右滑上一题（`touch-action: pan-y`，只接管横向手势，纵向照常滚），之前滑不动是因为这页压根没接手势
- 真题做题页：底部常驻题号条（上一题 / 30/200 / 下一题），点中间题号弹出题目列表——上半按题型分组跳转（如单选 10 题 · 2 分），下半题号网格可直接跳题，答过的标色
- 真题做题页：新增「背题」模式，开了不答直接给答案和解析，正确项标绿；默认仍是答完单题立刻看答案
- 题号条固定在底部 tab 上方，题目卡内边距跟着留够，不再压在内容上

## 1.0.91（待测）2026-12-13
- 视觉：「我」页卡片从直角白带改回 18px 圆角，跟微信读书当前的卡片一致；设置页同步 18px
- 勋章入口：像素级照微信读书——灰描边跑道胶囊 + 灰圆白星 + 数字，替换原来的金色小星
- 勋章页：顶部补安全区（`--safe-top`），返回/分享图标不再被状态栏压住；去掉径向渐变、发光和金币高光，改成平涂深色 + 平涂金章
- 设置：隐私政策 / 使用说明 / 诊断日志收进单行「隐私与政策」二级页，二级页里是顶部三段横切（隐私政策 / 使用说明 / 诊断日志），正文直接铺开；入口排在设置页最底、版本号上面
- 真题：资料列表不另加网盘模块，网盘入口只保留在资料详情的「原卷在网盘」；`NETDISK_URL` 先填百度网盘首页占位，等你给真实链接再一一对应
- 真题做题页：题目卡右上角新增「留言」入口，点开是评论抽屉（示例留言带头像昵称，自己的留言存本机）
- 外链：新增安卓桥 `ZlkOpenLink`，网盘和一分钟视频走系统浏览器打开；不再用 `location.href` 把 App 自己导航走（原来按返回会像闪退）
- 修：设置页实体返回键分层——二级页先回设置页，再退出
## 1.0.90（待测）2026-12-13
- 刷题：改成一题一屏，左滑下一题、右滑上一题（touch-action: pan-y，只接管横向手势），底部按钮 + 题号条兜底；交卷前仍不给对错
- 刷题：新增 `QuizRunner`，单题视图 + 进度条 + 题号状态（已答/对/错），交卷后逐题复盘
- 评论区：重做成「评论区 + 讨论」，自己的评论存本机，另外挂两条示例评论；不做技巧朗读/朗读本体/查看完整技巧/考友互动
- 加载动画：翻书图标从 24×24 瘦长改成 32×20 宽幅，描边 2.2、页角全曲线，右页翻起 -62°；时序不动，能秒开就秒开
- 我的勋章：头像旁新增勋章入口（仿微信读书徽章胶囊），点开进深色勋章页（结构照微信读书，勋章图案留空待设计）
- 我页：删掉头像旁版本号，昵称改为「志五」；取经积分卡从「我」页移入设置
- 设置：版本号挪到页面最底部（`资料哭 v1.0.90`）；新增「积分」分组入口
- 设置：隐私政策 / 使用说明 / 诊断日志改为页内折叠展开，同一时间只开一个
- 隐私文案：一句话看懂改为「只在本机、主动上传/分享才离开手机」，删掉「不需要注册」「不卖、不投广告」；使用说明新增「看一分钟视频」按钮（先跳抖音占位，`GUIDE_VIDEO_URL` 一行可换）
- 诊断：新增 `DiagnosticsFold` 精简版，只显示结论 + 最近三条 + 复制/分享/清空；完整报告仍在「复制全部」里
- 网盘：`src/lib/links.ts` 增加 `NETDISK_URL`，我页新增「网盘资料库」入口，未配置时提示而不是白点
- 积分：下载券文案明确为「2 积分换 1 次下载额度」；上传自动给分沿用每天 3 个上限（测试期不接人工审核）
- 测试：新增 `QuizRunner.smoke.test.tsx`（单题渲染/手势容器/评论区禁用词），设置页冒烟断言同步新结构
- 修：「我」页勋章页被底部导航压住（主内容区有 transform，fixed 失效），改用 portal 挂 body
## 1.0.88（待测）2026-12-12
- 视觉：积分页、“我”页积分入口、5 个彩蛋覆盖层全部收口到全局蓝白设计变量，去掉橙色/金色/暖色渐变
- 架构：积分与彩蛋迁入 `src/features/rewards`，App 不再维护彩蛋状态
- 彩蛋：P1 25% 小鸡、P2 搜索唐僧、P3 搜索沙僧、跨年烟花、春节灯笼；带冷却/一次性/总开关
- 积分：签到 +1、7 天 +10+小券、30 天 +50+下载券；分享 +3/天；上传 +10/个，3 个/天
- 礼品：下载券 2 分、小券 5 分、华农文创卡套、紧箍咒戒指、钥匙扣、立牌、通关文牒礼盒、Pocket 4 Pro 抽奖资格
- 积分页：余额、签到、分享、上传、兑换码、卡包、成就、彩蛋预览
- 本版积分/兑换只存本机，实物凭兑换码到店核销；测试草案，不合适回滚 1.0.86
- 修导入失效（真机回归根因）：`trustedCaller()` 在 JavaBridge 线程读 `WebView.url`，触发「WebView method called on thread 'JavaBridge'」，所有桥方法静默失败；改为 post 回主线程读 url（1.2s 上限）
- 修选择器回调丢槽：导入改用独立 `registerForActivityResult`，不再和 WryActivity 单槽 `launchActivityForResult` 抢监听
- 导入中心（`src/features/import`）：按 PDF/Word/PPT/表格/图片/文本/全部 分类调用选择器，MIME 走 `EXTRA_MIME_TYPES`；保留「最近的文件」与「手机里的全部文档」
- 微信/QQ 入口：Manifest 补齐 SEND / SEND_MULTIPLE / VIEW（content+file），聊天里「其他应用打开」能选到资料哭
- 隐私政策重写：拆成「隐私政策」「使用说明」两个标签，对齐微信保护指引但删掉资料哭没有的条款，只留本机存储、系统权限、删除与权利
- 加载动画：全站唯一等待层固定全局蓝 `#2e7be9`，摊开的书右页以书脊为轴朝用户翻起（rotateY -48°）
- 门禁修复：loop 配置的 ADB 指到不存在的 `D:\AndroidSdk\platform-tools\adb.exe`，device 门禁一直在 SKIP；设备安装超时 180s 不够 282MB 包，改 600s
- 瘦身：删掉打进包但全仓库零引用的 `assets/spk/*`（campplus 说话人模型 55MB），APK 282MB → 227MB；安装+冷启门禁 218.6s → 48.8s

## 1.0.86（待测）2026-12-12
- 修快速边缘滑连翻/缩放回 100：一次翻页后锁 320ms，安卓 WebView 把一次滑动拆成两套事件也只翻一屏
- pointer 事件只认鼠标/触控笔，pointerType 为空串时不再和 touch 事件重复接管
- 横滑门禁补断言：180% 翻页/回翻后缩放必须保持 180%，不许掉回 100%
- 已出包、adb 覆盖安装真机（versionName 1.0.86 / code 1086）；HITL check-pdf-swipe PASS

## 1.0.85（待测）2026-12-12
- 修 1.0.84 真机横滑误翻页：起手不在页面边缘时，这一下只负责平移；哪怕一次拖到边，也不准同一下翻页
- 必须松手后从边上再滑，才翻页；补属性测试覆盖“从中间拖到边不算翻页”

## 1.0.83（待测）2026-12-12
- Word：docx 改 fit:'width'，并抵掉插件写死的「容器宽 - 48px」留白；100% 纸面 317 → 356px（91% 屏宽），右侧文字不再被切，50% 不再成细条
- PDF 单页：100% 不再按内容包围盒二次放大（旧逻辑把 415px 页面塞进 390 屏，右边切一截）；100→120% 平滑接入，缩放不跳变
- PDF 双页：每页 = 可用宽 - 中缝 12 - 探出 24，100% 时 322px（旧 174px 的 1.9 倍），右侧露 24px 下一页提示；横滑平移、到边翻页保留
- PDF 缩放锚点：改存「焦点在页面里的相对位置」，宽度异步变化时逐帧等新尺寸再补滚动；110% 不再甩到别处
- ReaderZoom：动画落定只 commit 一次，去掉重复 layout；PPT/图片/EPUB 按钮放大视点回正
- 新增 HITL 视图回归 scripts/loop/hitl-view-check.mjs：PDF 单/双/连续 × 50/100/180/200/400%，Word/PPT × 50/100/200/300%，自动判白屏/断片/太小/横向被裁/标签漂移，并出人工复核报告；已接进 loop 的 view 门禁（出包必跑）
- 门禁：view 24 项全 PASS；check-pdf-swipe / check-pdf-zoom / check-reader-zoom 全 PASS

## 1.0.82（待测）2026-12-12
- PDF 双页 1-2 直接成对，不再把首页当封面：5 页资料第一屏就是两页，右半屏不再空
- PDF 缩放上限 180% → 400%（双页半屏宽，180% 填不满）
- 放大后手动横移 + 到边再划翻页；touch-action 收回 pan-y，避免浏览器抢手势导致 touchcancel 吞掉滑动
- 单测：pdfReaderLayout 改成 1/3/5 成对断言；check-pdf-swipe 新增 340% 到边回屏用例
## 1.0.81（待测）2026-12-12
- 修 PPT/Word 缩小后白屏、70% 断片：ReaderZoom.measure 只用 offsetWidth/OffsetHeight，不再把带 scale 的视觉宽度量进 baseWidth
- 高度只在「页 / 幻灯片块数变多」时更新，切断 surface 高度 ↔ 测量高度的互相喂长
- zoom 落定后加可见性兜底：整块内容不在视野内就归零重摆
- 阅读器与 body 加 overscroll-behavior: none，纸区底色 #f4f5f7，消除拖动露白
- 门禁：debug-ppt-zoomout（50%/70% 有内容、surface 不失控）、check-reader-zoom、check-pdf-zoom 全 PASS
## 1.0.80（待测）2026-12-12
- 双页/单页竖直居中：.pdf-stage 改成 grid + align-content:safe center，内容矮于屏幕时居中，高于屏幕时 safe 退回 start 可正常滚动
- 双页宽度吃满可用区：左右各 8px，两页 174 + 中缝 12 = 358，和 374 的可用宽只差 16
- 版式切换回到当前页顶部（1.0.79 已有）
- 修正 1.0.79 的“顶到 52px”观感：现在内容默认在画面中间
## 1.0.79（待测）2026-12-12
- 修 PDF 双页/单页「顶边」：.pdf-stage 内边距此前被 Mobile.css（4px 0）和 ReaderCompact.css（padding-top:0）连续覆写，
  上边距实际为 0、左右为 0，页面直接顶在工具栏下、双页贴住屏幕两侧。现在内边距只在 WeReadAlign.css 定义一次：上 56 / 下 76 / 左右 12
- 页面尺寸按「扣掉内边距后的可用区」计算：单页适应窗口、双页 (可用宽-12)/2、连续滚动 可用宽；100% 时一屏放得下，不再左右被切
- 切换单页/双页/连续滚动回到当前页顶部，不再继承上一版式残留的 scrollTop（一进双页就是半页）
- 门禁：check-pdf-zoom / check-pdf-swipe / check-reader-zoom / shot-opening 全 PASS
## 1.0.78（待测）2026-12-12
- PDF 双页放大不再整体滑向左上角：舞台从 flex 安全居中改成块级滚动 + margin:auto，内容超过舞台不再瞬间切成顶对齐
- PDF 缩放锚点改为「比例锚」：在绘制前一次算好滚动位置，取代先跳左上角再用 rAF/定时器拉回
- 单页 / 连续滚动 / 双页共用同一套锚点，缩放后 1.2s 内不抢滚动位置
- PDF 捏合不再每帧重画整页：先把已有位图按新宽度拉伸跟手，停手 110ms 后再按新分辨率重绘一次
- 修 Word 打开被压成窄缝：首次测量不再在插件刚挂载、内容只有几十 px 时锁死宽度；内容明显变宽会纠正一次
- 门禁新增「Word 打开态内容宽度 ≥300px」守卫
## 1.0.77（待测）2026-12-12

- **修「一放大就跑到左上角」**：真正的焦点放大，两指中点就是缩放锚点
- 根因一：`ReaderZoom` 的 Office 定时测量（0/120/360/800/1600ms）会在手指按着的时候调 `layout()`，把 surface 变换重置回原点；现在 `gestureOn` 标记手势期间禁止 `syncSize`/重排，松手 `commit()` 后再补一次测量
- 根因二：内层 `@open-file-viewer` / EPUB 阅读器自己也处理捏合（transform-origin 0 0），和外层缩放叠加就飞到左上角；现在捏合期间给 root 加 `.is-gesturing`，内层 `pointer-events: none`，并在 touch 事件上 `stopPropagation()`，缩放只归外层
- 老 `.doc/.ppt/.xls` 走 core 兼容渲染，没有 `.ofv-docx-document` 这类类名，`measure()` 改为退回 `sheet.scrollWidth/scrollHeight`，不再把屏幕宽度当内容宽度（否则锚点必错）
- 门禁：`npx tsc --noEmit`、`check-reader-zoom.mjs` PASS

## 1.0.76（待测）2026-12-11

- **加载层真正解耦成一份**：新增 `<OpeningOverlay />`（`Loading.tsx` 导出），App 全局/格式识别/纯文本/Office/EPUB/PDF 全部复用它；`format-busy`、`pdf-loading`、`opening-card`、`opening-overlay` 四套旧标记与样式全部删除
- **颜色统一为绿色**：`.zlk-opening` 用 `--zlk-loading-color: #5b7462` 一处定死，PPT 不再是灰图标（之前只有 PDF 是绿）
- **去掉整宽白底长条**：`.reader-zoom-surface.is-office` 背景透明，纸张白由 Word 页 / PPT 幻灯片自带；等待态只在视口中央显示一张卡片
- 用 `createPortal` 挂到 `body`：Office 外面那层 `ReaderZoom` 有 `transform`，`fixed` 会被当成相对它定位并跟着缩放，必须跳出
- **缩放丝滑（架构层）**：`ReaderZoom` 新增 `transformTo()` / `commit()`。手势与动画期间只写一次 `translate3d + scale`，不再每帧写 sizer 尺寸 + 强制 `scrollWidth` 回流 + 写 scrollLeft；松手/动画结束才 `commit()` 做一次重排（12 页 Word 的 surface 有 13152px，旧写法等于每帧重排整篇）
- 新增架构守卫测试 `src/lib/loadingArchitecture.test.ts`：四个格式入口必须含 `OpeningOverlay`，禁止再出现按格式各写一版的加载标记与文案、禁止 dots/ring
- 门禁：`npx tsc --noEmit` 通过、守卫测试 3/3、`check-reader-zoom.mjs` PASS（PPT/Word 单页/多页/Excel/图片/EPUB/纯文本 + 按钮锚中心 + 双指锚中点）

## 1.0.75（待测）2026-12-11

- 所有资料打开的加载动画统一为翻书（`Loading` 默认 `book`）：PDF/Word/PPT/Excel/EPUB/图片/文本/格式识别/全局打开遮罩，去掉转圈、三点波浪、长条
- 加载文案只留「正在打开」，删掉「课件名 / 正在还原版式 / 正在解包电子书 / 正在识别文件格式 / 正在准备页面」等杂字
- PPT 缩放卡顿闪烁：窗口化挂载缓冲 `overscanViewport` 1.5→4，缩放时不再频繁拆装幻灯片；去掉过早的 ready 回调，改由渲染完成信号撤加载（加 3s 兜底），避免空屏一闪
- 翻书为默认形态，以后上云端的加载也统一

## 1.0.74（待测）2026-12-11

- PPT 改直连渲染器窗口化列表：先画前 3 页、滚到哪画到哪（`lazyMedia/lazySlides`），几十页课件不再一上来全量解析+全量渲染干等
- 放开 core 给 PPT 容器/每页加的 `max-width:100% + overflow:auto`，原始尺寸幻灯片不再被裁进小滚动框，外层统一滚动缩放
- 长 Word 屏幕外的页 `content-visibility:auto` 先不排版不绘制，捏合缩放只为可见页出力，更跟手
- 书架「默认 / 进度 / 书名 / 分类」四个排序标签固定横排一行（`nowrap` + 13px + `gap:0`），不再被右侧视图按钮挤成竖字
- 未开发功能统一提示「尚未开发，敬请期待」：课程评论区、悬浮字幕翻译开关；阅读目录按钮接到现有目录侧栏
- reader-zoom 门禁全部通过：PPT/Word 单页/多页/Excel/图片/EPUB/纯文本

## 1.0.73（待测）2026-12-11

- 修换资料后缩放基准没重置：旧文档的 fit 把 100% 算成 170%+，一打开 Word 就是 180% 且被裁
- 打开时横向居中；`fitRef` 与 `scaleRef` 一起归 1，再从 100% 重新量
- 双指/按钮缩放期间临时开 GPU 合成，松手释放；`translate3d` + `backface-visibility` 减少重绘
- reader-zoom 门禁全部通过

## 1.0.72（待测）2026-12-11

- Word/PPT 打开时若原始页面比屏幕宽，横向自动居中，不再一上来贴左上角
- 双指/按钮缩放期间临时开 `will-change: transform`，松手 120ms 后释放，长文档捏合更跟手，也不常驻巨纹理
- transform 改 `translate3d` 走 GPU；surface 加 `backface-visibility: hidden`，减少重绘闪烁
- reader-zoom 门禁全部通过：Word 单页/多页、PPT、Excel、图片、EPUB、纯文本

## 1.0.71（待测）2026-12-11

- Word 改用 `fit: actual` 按原始 A4 渲染，拆掉 viewer 内层 `scale(0.54) + origin 0 0`，只保留外层一层缩放，不再双重左上角放大
- Word 100% 按屏宽铺满，按钮/双指缩放锚点重新校准；多页文档异步插入后自动补高度
- Excel 改成靠上显示，按钮缩放锚表格左上角，不再顶出一大块空白
- 去掉整张 surface 的常驻 `will-change`，大文档不再强行生成巨纹理，捏合更顺
- reader-zoom 门禁新增多页 Word、Excel 覆盖；PPT/图片/EPUB/纯文本回归通过

## 1.0.70（待测）2026-12-11

- 所有非 PDF 资料统一缩放：PPT、Word、Excel、图片、EPUB、纯文本都能按钮或双指放大缩小
- 锚点统一：按钮按屏幕中心、双指按两指中点展开，不再从左上角长出去
- 图片按真实比例量尺寸，黑边不再跟着一起放大；比屏幕小的方向自动居中
- 手势期间只改 transform 和滚动位置，不触发 React 重渲染，捏合更跟手
- 隐藏手机端 Office 自带工具栏和状态栏，正文从第一页开始；右下角统一缩放条

## 1.0.69（待测）2026-12-11

- 修缩放锚点：按钮放大的中心改成屏幕中心，双指放大跟着两指中点走，不再从左上角往外窜
- 单页、双页、连续滚动都按同一个视点校正；页面变宽/变高的异步过程分帧补正，松手后不会跳一下
- 单页放大时不再被「自动居中内容」抢走视线，翻页/换版式仍会正常居中

## 1.0.68（待测）2026-12-11

- 修回归：手机 PDF 缩放被 1.0.65 的精简样式藏掉，现在右侧悬浮「+ / 百分比 / −」，点百分比回 100%，双指也能捏合缩放（50%–180%）
- 找回「整页 / 填满内容」：手机上收进缩放悬浮条，不再只剩桌面按钮
- 找回页面缩略图：顶栏右侧小按钮，点开从底部升起横滑选页，再点收起
- 找回笔迹粗细：底部工具条横滑可见，画重点不再只能默认粗细
- 修图片阅读器死键：顶栏「笔记与目录」按钮点了没反应，现在能正常打开侧栏
- 缩略图打开时自动收起缩放条，避免两个浮层互相压住

## 1.0.67（待测）2026-12-11

- 修 PDF 翻页：单页 / 双页模式在手机上左滑右滑能翻页，双页一次翻两页
- 修双页被裁：每页最小宽度从 240px 降到 120px，390px 手机两页 386px 正好铺满，右页不再被裁掉
- 修奇数页最后一屏：3 页 PDF 的 2-3 不再把下一页折回 2，末屏按钮直接禁用
- 书架多选与资料库解耦：多选请求绑定来源页，换页清空；进入多选后隐藏「书架/资料库/真题」切换，删除完仍停在书架
- 横向手势不再被浏览器当成页面平移；放大后横向拖动只平移页面，不误触翻页，双指缩放保留
- PDF 阅读器门禁补真触摸用例，单页左右滑、双页左右滑、奇数末屏、书架多选都覆盖

## 1.0.66（待测）2026-12-11

- 设计封面重做：书名最多三行、类型挪到左上角、首字水印挪到右下角，不再和书名叠成重影；封面统一纸面、书脊、折角，书架标题收成一行，不再挤日期

## 1.0.65（待测）2026-12-11

- 去 AI 味：全局字体改成 MiSans 圆润无衬线，资料库总目录去掉大号「资」和说明性小字，改成纸叠图形
- 阅读器手机端收口：顶栏只剩标题和必要按钮，PDF 工具栏压成一条，缩略图、缩放和写笔记收起；图片页只留一行标题，图片铺满
- 封面：设置页新增「预加载封面」开关；关掉后文档和真题统一用奶油纸感设计封面，不再显示真实文件封面
- 真题 fallback 从高饱和渐变改成浅纸色，封面标题改深色
- 首页去掉欢迎眉标和重复入口；我页去掉版本和最近删除说明

## 1.0.61（待测）2026-12-11

- 通知页重写：大标题「欢迎使用资料库」，署名「友友校园 · 狮山百事通团队」，补时间与面向华农学生的欢迎语；去掉本机写通知入口
- 私信页改成「尚未开发，敬请期待」，列出已有入口 / 规划中但未开发的功能：私信推送、悬浮字幕自动翻译、在线模型与切换、账号云同步、在线题库更新
- 悬浮字幕自动翻译：设置页和悬浮窗都只显示「尚未开发，敬请期待」，不再暴露接口地址、Key、模型和语言选择
- 使用说明补充：1.0 无需联网、无需注册；2.0 / 3.0 规划；真题练习使用网盘的原因

## 1.0.60（待测）2026-12-11

- 悬浮窗翻译：设置面板里「翻译」开关单独管开关；打开后下面直接铺中文 / English / 日本語 / 한국어 / Français / Deutsch / Español 七个语言胶囊，点哪个翻哪个；长按「译」胶囊打开面板选语言
- 录音左滑删除：滑开时白卡右侧圆角收平、右边框透明，红块四角填满，不再露白月牙
- 录音支持长按多选：长按 0.5 秒进入多选、震动反馈；点条目加选；顶部「全选 / 删除 / 取消」，删除前确认，批量音频文件一起清掉
- 设置页翻译目标语言同步扩到 7 种

## 1.0.59（待测）补充 2026-12-11

- 课表横滑再打磨：标题非本周显示「（非本周）」；整页跟手，隔壁那周真实网格同步滑进来不再拉出空白；方向提示贴左边/右边、只留一个箭头
- 搜索统一到三页顶端：书架 / 资料库 / 真题同一位置、同一套样式，资料库补上搜索，真题搜索从工具行搬上来
- 排列工具统一靠右：三页都是「封面 / 网格 / 列表 + N 列」，书架也有列表视图；资料库手机端工具栏不再被隐藏，2–5 列真正可点
- 悬浮窗设置面板：窗口缩小时面板自己上下滚（字号/背景/字色/翻译不再被裁掉），字色一行可横向滚
- 悬浮字幕翻译入口挪到左上角胶囊：点一下开关、长按打开设置面板选语言，和设置面板同步
- 「已复制 N 字」等提示从底部挪到屏幕顶端，不再被 tabbar / 录音卡挡住
- 真题工具行并到「资料 / 今日 / 错题本 / 收藏」同一行右侧，删掉原来那块空行
- 三页顶部间距统一：搜索框 12px→三段切换 10px→二级 tabs/工具 10px→内容；搜索框左右边距统一 18px
- 课表横滑改为苹果式橡皮筋：方向锁定、阻力由小到大、到头更硬；松手不够就弹回，够了先送页再换周；去掉滑动提示文字
- 「我」页保持原布局不重排：隐私政策从首页移除、只留在设置；右上角只加一个通知入口
- 新增通知/私信：通知列表、详情、写通知并发布、分享到微信；私信会话与发送；数据先存本机，2.0 接云端同步

## 1.0.59（待测）补充 2026-12-10 22:4x

- 修：开悬浮字幕后主界面转写区被 visibility:hidden 藏掉、不再出字 → 两边同看一份转写
- 修：悬浮窗越说越长撑爆、后面看不到 → 只留最近 3 句，窗口最多 3 行；长句按宽度折行不再截成几个字
- 新增：课表横滑切周跟手——手指一划整张表跟着位移，屏幕中间弹「← 第 15 周 →」方向提示，到头有回弹余量；松手才切周
- 修：复制文稿复制不到——原生桥原来在 UI 线程异步写剪贴板、JS 立刻报「已复制」，现改同步写+读回校验，失败退 execCommand/浏览器剪贴板
- 修：编辑文稿文字打开是空的——原来只读 record.transcript，只存了 lines 的记录拿不到字，现优先用 lines 拼
- 新增：悬浮字幕自动翻译（设置→翻译）。OpenAI 兼容接口（豆包方舟/中转站），只翻定稿句；译文贴在原文下面一行（借千问：原文亮、译文暗一档），悬浮窗设置面板可直接开关翻译+切语言

## 1.0.59（待测）

一批手机端体验修复：

- 锁竖屏：AndroidManifest 里 activity 固定 portrait，侧着拿不会突然变横屏。
- 列数可调：书架和真题共用一套列数记忆（2 / 3 / 4 / 5），点右上角「N 列」循环换档，跨页面同步。
- 底部导航收成 4 个：书架 / 课表 / 录音 / 我。真题从底栏拿掉，改到书架页顶部的「书架 · 资料库 · 真题」三段切换。
- 真题页去重复：删掉只写着「真题」的大标题，二级 tab 收成细下划线，顶部留白压到 8px，田字格改流式封面墙（不再 2×2 分页、不再显示页码和「上滑」提示）。
- 返回手势逐层退：真题资料详情页返回回真题首页；做题页返回先退上一题（第 11 题 → 第 10 题），只在第 1 题时才退出练习。
- 修 Error invoking pending: Java exception was raised during method invocation：导入桥每 800ms 轮询一次，WebView 重载 / Activity 重建时 Java 侧缓存文件已被系统清掉，异常被弹成 toast。现在原生 pending() 整体 try/catch、单个文件坏就跳过、失败返回 []，前端解析也包了 try/catch，页面不可见时不轮询。
- 构建脚本：版本号按 UTF-8 显式读取，robocopy 的 stderr 不再中断出包。
## 1.0.58（待测）

收口 1.0 的安全与更新链路，不改真题一级的资料书架结构：

- 新增应用内更新：设置 →「检查更新」读取 GitHub Release，安卓走原生下载、SHA-256 校验和系统安装器；桌面端打开 Release 页面，不再只能手动找安装包。
- 安卓 release 关闭 WebView 远程调试；文件、剪贴板、导入桥增加页面来源校验；关闭系统云备份与换机迁移。
- 隐私政策改成与全盘扫描能力一致：说明 800 份上限、只在本机读元数据、权限可随时关闭。
- 修 UX 门禁：课程空状态、真题筛选空状态、课表导入说明不再出现机器视角和过长文案。
- 设置页补「检查更新」入口；版本号、更新日志、RELEASES 同步到 1.0.58。

## 1.0.56

把课表第二级页面收回资料哭主色，并补「切回本周」：

- 手动添课页去掉《狮山有你》的绿色渐变顶栏和青色按钮，改成纯白顶栏、hairline 分隔、单一强调蓝；保存按钮实心蓝，「添加其它时间段」浅蓝底。
- 课表看非本周时，右下角出现「切回本周」，一点回到当前周；本周时按钮不出现。
- 两步添课、多时间段、导入资料、左右滑切周全部保留。
- 门禁新增：二级页顶栏必须白底无渐变、保存按钮必须是主题蓝、非本周按钮出现并能回本周。

## 1.0.55

课表添课改成《狮山有你》的两步流程：

- 空白格第一次点只出灰色加号，再点加号进整页「手动添课」，不再直接弹内嵌小表单。
- 整页保留课程名、教室、教师、周数、节数，底部「添加其它时间段 / 保存」；支持同一门课多个时间段。
- 多一行「课程资料 / 导入资料」，选的文件在保存课程后直接挂进这门课的资料夹。
- 周数默认当前查看周；左右滑仍切上一周/下一周，返回不落库。
- 门禁覆盖：两步进入、双时间段保存、导入资料挂课程、滑周、390×844 页面布局。

## 1.0.46

精简与提速（不改功能，只删冗余）：

- 删掉 `src/FormatReader.tsx`（112 行）：它是早期「什么都自己猜」的实现，里面还留着**三份重复的格式清单**，和 route.ts 打架。外部格式现在只渲染一张说明卡 + 一个按钮。
- 删掉 `src/lib/documentProbe.ts`（143 行）：只被 FormatReader 用，魔数/加密/损坏探测已经统一在 route.ts 做。
- 删掉 `src/ShelfNavIcon.tsx`：无引用的死组件。
- `route.ts` 去掉 `@open-file-viewer` 的 `isPreviewSupported` 二次探测——每次打开文件都要实例化三套插件、把整块文件重新喂一遍，是「打开慢」的一大来源。现在只按「扩展名 + 魔数」分派，规则确定、结果可测。
- 格式清单收敛为 `src/lib/formatCatalog.ts` 一个源，`route.ts` 与设置页同源。
- 三道门禁依旧全绿：tsc 0 错 / oxlint 0 error / vitest 76 通过 / ux-patrol 0 / ux-style 0 / build 成功。

## 1.0.45

- 适配格式扩到 **App 内 42 种**（和手机系统自带阅读能力对齐），外部 30 种，合计 72 种：
  - OOXML 全家族（docx/docm/dotx/pptx/pptm/ppsx/xlsx/xlsm/xlsb）从「外跳 WPS」改回 App 内还原版式（本来就有 `OfficeReader`，是路由没接上）。
  - 字幕 srt/vtt/ass 与 LaTeX tex 按纯文本直出，不再外跳。
  - 罕见格式（mmap/chm/djvu/azw/pages/numbers/key 等）**不硬做内嵌**，只保留外跳，避免 App 臃肿。
- 新增 `src/lib/formatCatalog.ts`：格式清单唯一事实源，`route.ts` 与设置页都从这里取，杜绝「设置页说能开、点开是白屏」。
- 修复上一版归类错误：设置页把 docx/pptx/xlsx 错标成「交给系统打开」，与真实路由不符。
- 新增守卫测试 3 条：内置格式 ≥42 种、OOXML 必须在内置组、字幕/tex 必须内置。

## 1.0.44 — 新增设置页；格式清单统一；橡皮大小可调

门禁通过（tsc 0 错 / 巡检 0 / 风格 0 / vitest **73** 条），**未出包，真机未验**。

### 设置页（新）
- 原来 App 里没有设置入口：底部第四个 tab 是「我」，只有阅读时长、在读、最近删除这些入口，没有任何可改的开关。
- 新增 `src/SettingsPage.tsx` + `src/Settings.css`；「我」页右上角齿轮进入，安卓返回键先退出设置页而不是退 App。
- 分组与真实用途：
  - 阅读：PDF 内容填满（开关，写 `ziliaoku-reader-fill`）；默认版式固定连续滚动，只展示不提供切换（1.0.43 定过的结论）。
  - 批注：橡皮大小 小/中/大（12/18/26 像素半径），批注层实时读。
  - 录音：默认录音模式（写 `ziliaoku-record-mode`）；复制文稿带时间戳（从「我」页搬进来，`ziliaoku-copy-stamp`）。
  - 存储与数据：阅读时长（可清空，只清计时不清书架）、最近删除入口、清除界面缓存（仅安卓）。
  - 关于：版本 / 包名、支持的格式（分「App 内直接看」与「交给系统应用」两组，可展开）、隐私政策入口。

### 格式清单单一来源
- 新增 `src/lib/readerFormats.ts`：`PICKER_EXTENSIONS` 反推归类，`readerKindOf()` 与 `FormatReader` / `FileTypes` 判断一致。
- 目的：设置页说的格式必须就是真能打开的格式，不再各维护一份。

### 偏好集中
- 新增 `src/lib/appPrefs.ts`：键名、默认值、脏值兜底集中在一处（填满 / 橡皮档位 / 录音模式 / 阅读时长）。
- `eraserReach()` 增加可选半径参数，脏值夹在 6~48，不传等于原来的 18（老手感不变）。

### 测试
- 新增 `appPrefs.test.ts` 7 条、`readerFormats.test.ts` 6 条、`SettingsPage.smoke.test.tsx` 7 条（真的把「我」页和设置页渲染一遍）、`eraserGeometry.test.ts` 补 2 条半径测试。
- vitest 配置放开 `*.test.tsx`。

## 1.0.43 — 局部橡皮、PDF 连续滚动、复制提示浮条；悬浮窗整窗可拖

本轮全部为代码改动，门禁通过（tsc 0 错 / 巡检 0 / 风格 0 / vitest 52 条），**尚未出包，真机未验**。

### 交互与动效
- 星屑改成原地由大变小消失：起手 `scale 1.18`、终点 `.08`，位移只 12px，0.34s；不再飞半张卡片。
- 收藏只打标不置顶（沿用 1.0.40 的结论），封面不再出现"置顶"字样。

### PDF
- 打开即**连续滚动**：新增 `src/lib/pdfReaderLayout.ts`，`defaultReaderMode()` 恒返回 `'scroll'`，`PdfReader` 不再读写 `ziliaoku-reader-mode-v2`。以前只要手滑切过一次单页，之后每次打开都回不来。
- 连续滚动真的能滚：`.pdf-reader.mode-scroll .pdf-stage` 改 `display:block; overflow-y:auto`，`flex` + `safe center` 在 WebView 里会把超长内容裁死。
- 双页手势：记最后一次移动坐标（浏览器 pointercancel 时 `pointerup` 坐标可能是 0），手指往左 = 下一屏，往右 = 上一屏。
- 滚动时页码同步从"每次 scroll 事件量全部页面"改成每帧一次。

### 批注 / 橡皮
- GoodNotes 式局部擦除：按中心线到圆心距离判定，再用线段与圆的交点把笔迹剪开，只删圆覆盖的一段；一条长线会断成前后两截，而不是一碰就整条消失。
- 橡皮几何抽成纯函数 `src/lib/eraserGeometry.ts`（半径 18 + 容差 3 + 半个笔宽，高亮 2.5 倍），配 10 条属性测试。
- 拖动擦除改成每帧合并一次 setState；`AnnotationLayer` 读批注从全表扫改成按主键 `get()`；未变化的笔迹用 `memo` 跳过重渲染。
- 新增"重做"按钮，撤销/重做用快照，被剪掉的段能原样回来。

### 录音
- 复制文稿成功后弹底部浮条 toast（1.8 秒自己消失，显示"已复制 N 字"）；失败也有提示。此前提示在页面顶部，用户滚到卡片下面就看不见。
- 新增设置项"复制文稿带时间戳"（"我"页 → 笔记下面一行，胶囊开关），默认关，只复制正文；`stripTimestamps()` 只裁行首 `[00:12]`，正文里的 `[1]` 不动。
- 藏在 `src/lib/recorderPrefs.ts`，配 6 条单测。

### 悬浮字幕（原生）
- 拖动热区修到整窗：原来顶部 44dp 整条被当成"控件区"排除，用户抓着拖动条反而拖不动；现在只有设置/返回/关闭三个按钮和设置面板让给子 view，顶部空白、卡片内边距、字幕区都能拖。
- 拖动条视觉 36×3dp → 44×4dp。

### 文档
- 新增 `docs/TESTING_GUARDRAILS.md`：把用户重复提过的 bug 逐条锁到测试上，改代码前先看它。
- 新增 `docs/HANDOFF.md`：路径、构建、git 符号链接的坑、代码地图、已定决策、待验证清单。

---

## 1.0.42 — 星屑缩小到 6px；增长改成四段，帧上看得见

### 改法
- 星屑不再和主星一样大：`<Star size={6}>`，起始 `scale(.26)` 只有 1.6px，像从星标上甩出去的一点边角料。
- `star-fly` 从两段改成四段：`scale .26 → .5 → .8 → 1.08`，位移分 7/-9、15/-20、26/-34 三段，旋转 0→70→145→235，透明度 .95→.9→.72→0，0.6s 先快后慢。每 80–150ms 变一档，肉眼能看出它在长。
- 星屑盒子改成 `display:block; width:6px; height:6px; line-height:0`，不再受行高撑成 21px 的长方形。
- `star-twirl` 加到五段（0/28/55/78/100%），转 360° 途中 1.38→.97→1.06，像拧了一下再回正；加 `will-change`，只动 transform/opacity，不触发布局。

### 真机证据（1.0.42，一加 13 / Android 17）
- CDP 连续采样星屑外框：T50 `3.45px` → T140 `3.85px` → T240 `6.68px` → T340 `9.02px`（旋转后的对角框），证明是逐帧长大而不是一步到位。
- 主星 `glyph` 矩阵 T50 `rotate≈101°` → T240 `rotate≈-48°` → T340 回正，转满一圈。

---

## 1.0.41 — 内录走一步授权；补权限与取证日志

### 病根
- Android 14 起，`createScreenCaptureIntent()` 默认先弹「选择要分享的应用」，选完还要再确认，两步；很多人卡在这一步，看起来像授权没生效。
- 播放捕获也是 `AudioRecord`，一样要 `RECORD_AUDIO`；`startSystem()` 之前没查这个权限，新装机可能直接起不来。

### 改法
- 指定整屏授权：Android 14+ 用 `MediaProjectionConfig.createConfigForDefaultDisplay()`，系统只弹一步「允许录制或投放」，点同意就开始抓全局播放声音（切哪个 App 都有声）。
- `startSystem()` 先查 `RECORD_AUDIO`，没有就先要；拒绝则明确提示「没有麦克风权限，内录也用不了」。
- 采集链路补 `ZlkAsr` 日志：授权成功、采集启动（system=true、48000）、第一次抓到声音的峰值。以后出问题直接看 logcat 定位，不靠猜。
- 录音页模式卡文案改成「需系统授权 · 最长 5 小时」。

### 真机证据（1.0.41，一加 13 / Android 17）
- `projection granted` → `capture start system=true rate=48000 state=1` → 抖音播放时 `sound detected peak=1687`、`peak=3744`。

---
## 1.0.40 — 收藏只打标，不搬家；点星有转场

### 改法
- 排序权重只剩「置顶」：`flagOrder()` 不再把 `starredAt` 算进去，点收藏卡片原地不动。
- 点星动画学 Gemini：主星自己转 360°（中途放大到 1.3），同时甩出一颗 11px 的小星往右上飞、渐隐 0.56s。只在「加收藏」时播，取消收藏不播。
- 星形按 `starBurst` 计数重挂载，重复点能重复播；`prefers-reduced-motion` 下直接关掉。
- 摘掉 `UxMotion.css` 里星标原来的 `:active` 缩放，避免两个动画抢 `transform`。

---
## 1.0.39 — 手机内录改成真内录（AudioPlaybackCapture）

### 病根
- `LocalAsr.runCapture()` 一直用 `MediaRecorder.AudioSource.VOICE_RECOGNITION`，那是麦克风；「手机内录」只是文案，开抖音当然一个字都不出（声音得先过空气再进话筒）。

### 改法
- 新增 `MediaProjection` 授权链路：`Bridge.requestCapture()` 拉起系统「录制或投放」对话框，`MainActivity.onActivityResult` 转给 `LocalAsr.onProjectionResult()`。
- 采集换成 `AudioRecord.Builder().setAudioPlaybackCaptureConfig(...)`，匹配 `USAGE_MEDIA / USAGE_GAME / USAGE_UNKNOWN`，不再碰麦克风。
- 播放捕获按 48k 开、线性重采样到 16k 喂 sherpa（直接要 16k 很多机型初始化就失败）。
- 前台服务跟着换类型：内录时 `mediaProjection`，麦克风时 `microphone`；清单补 `FOREGROUND_SERVICE_MEDIA_PROJECTION`，service 声明改 `microphone|mediaProjection`。
- 停止时先把标记清掉再 `projection.stop()`——`stop()` 会同步回调 `onStop`，慢一步就会被当成「系统收回授权」误报。
- 连续 4 秒全静音就明说：目标应用可能禁止内录，或授权时只选了个别应用；别让用户以为识别坏了。
- 录音页「手机内录」模式先等授权（最多 45 秒，Android 14+ 要经过「选应用 → 开始」两步）再起会话。

### 边界（Android 的限制，不是 bug）
- Android 10 以下没有播放捕获，直接提示不支持。
- 目标应用若设了「禁止被捕获」，系统层面就拿不到声音，只能换麦克风模式。

---
## 1.0.38 — 星标不再随换页重播「弹一下」

### 病根
- `UxMotion.css` 给 `.document-star.is-starred svg` 挂了 `ux-pop`（1 → 1.22 → 1 的缩放），本意是「点收藏时给个反馈」。
- 但 CSS 动画绑在「已收藏」这个状态上，书架每次切页都重新挂载卡片，动画就跟着重播一次——看到的就是星标每切一次页动一下。

### 改法
- 触发条件从 `.is-starred` 改成 `:active`：只有手指按下去那一刻弹，换页、重进 App 都不再动。
- 其余动效不动（换页仍是 `.page-content.anim-fade`，0.18s 只改不透明度）。

### 验证（1.0.38 真机）
- 静止：`getComputedStyle(svg).animationName = none`，`getAnimations().length = 0`。
- 切到真题再切回书架 60ms 内采样：仍是 `none / 0`，不再有重播。
## 1.0.37 — 修 Office 预览「下滑不了」（docx/xlsx/pptx 长文档）

### 病根
- 内置预览走 `@open-file-viewer/core`（GitHub `xushanpei/open-file-viewer`），它把滚动交给内部 `.ofv-viewport`：`flex:1 1 auto; min-height:0; overflow-y:auto`，前提是**祖先有确定高度**。
- 我们的 `.office-reader` / `.office-host` 高度是 auto，文档一长整块就长到 6016px，再被 `.reader-content` 的 `overflow:hidden` 裁掉——容器比屏幕高、但不能滚，表现就是「按半天不动」。

### 改法
- `.office-reader`：`height:100%; min-height:0; display:flex; flex-direction:column; overflow:hidden`
- `.office-host` 及其直接子节点：`height:100%; min-height:0`
- 视口拿到确定高度后由插件自己滚，缩放、翻页、打印按钮都不受影响。

### 验证（1.0.37 一加 13 / 360dp）
- 修前：`.ofv-viewport` clientHeight=6016、scrollHeight=6016，容器高 6101、父级 659 → 不可滚。
- 修后：clientHeight=574、scrollHeight=5820，`scrollTop` 可写到 1200/1500；右侧出现插件自带滚动条。
- 同一文件（2603班价格标签_A4打印.docx，5 页收件单）从第 1 页滑到后续页正常。
## 1.0.36 — 星标去圆圈、顶部图标再上移

### 改动
- `.document-star`：去掉 1px 边框、白底和 50% 圆角，只留一个五角星；图标 15 → 18px，颜色改为 #c2c7cc，选中仍为 #e8a33d。
- 位置 `top:4px; left:6px`；`.tile-more` 同步 `top:4px; right:6px`，两个图标都更贴角，不再压住封面文字区。
- 去掉圆圈后视觉更小，补 `::before inset:-9px` 保住 44×44 热区。

### 验证（1.0.36 一加 13 / 360dp）
- 星标 28×28、左上角 x=18 y=180；菜单 x=80.7 y=180，同高。
- 截图为纯五角星，无任何圆环或底色。
## 1.0.35 — 书架卡片顶部图标重排：星标左上、菜单右上

### 改动
- `.document-star`：`top:6px; right:46px` → `top:8px; left:8px`，尺寸 26 → 28px（窄屏 hover:none 下 30px），与右上菜单对称。
- `.document-tile-wrap .tile-more`：`top:2px; right:2px` → `top:8px; right:8px`，不再贴边；44px 热区（`::before inset:-8px`）保持不变。
- `.mode-list .document-star` 补 `left:auto`，列表模式下星标仍在行尾居中，不被新定位带偏。
- `.tile-flag`（置顶胶囊）：`top:6px; left:6px` → `bottom:10px; left:8px`，让出左上角给星标，置顶状态仍可见。

### 验证（1.0.35 真机，一加 13 / 1440×3168）
- 默认 360dp：星标 x=20 y=184 30×30，菜单 x=78.7 y=184 28×28，两者 y 对齐、左右各距卡边 8px。
- 窄屏 320dp（`wm size 1080x2400` + `wm density 540`）：三列不溢出（docW=vw=320），星标与菜单各距卡边 8px，无挤压无裁切。
- 深色：`cmd uimode night yes` 后界面配色不变——当前版本只有浅色一套，无深色主题可对比。
## 1.0.34 — 悬浮窗命中区重做：整个容器都是拖动区

### 病根
- 1.0.31 只是把「字幕滚动区不参与拖动」那条判断删了，但手势拦截仍只在 MOVE 之后才发生。子 view（ScrollView / 文本）已经把 DOWN 吃掉了，根容器只能等移动超过阈值再去抢；圆角外沿、内边距这些没有子 view 认领的地方，命中判定和文本区不一致，表现就是「只有一部分位置能拖、要精确点按」。

### 改法
- `OverlayRootLayout.onInterceptTouchEvent`：DOWN 也参与拦截，不再固定返回 false。
- `setupGesture`：新增 `ownGesture`，按下点不在顶部按钮区、也不在设置面板时，从 DOWN 起整窗归根容器独占；顶部按钮和设置面板照旧交给子 view。
- 拖动阈值 8dp → 4dp，轻推即跟手。
- 单击判定不变（位移 ≤ touchSlop 且 ≤300ms 才算点击），所以设置/返回/取消三个按钮与「点一下切换功能区」都不受影响。

### 真机验收（一加 13 / Android 17，1.0.34）
- 从字幕文字中间往上拖：窗口 y 1318 → 866（跟手 452px）。
- 从左侧内边距空白处拖：y 866 → 587。
- 从左上圆角外沿拖：x 360 → 492。
- 点「取消」：悬浮窗关闭，按钮点击与拖动互不抢占。
## 1.0.31 – 1.0.33 — 悬浮窗整窗可拖 + 文件格式补齐

### 1.0.31 字幕悬浮窗：按哪儿都能拖
- 以前只有四个角能拖，因为中段整块让给了字幕的 ScrollView，手指按在字上只会滚文字。
- 现在整窗任意位置按下即可拖动，右下 48dp 仍是缩放，顶部按钮与设置面板不抢手势。与 EyeOpener 一致。

### 1.0.32 文件格式：能选的、能扫的、能读的都扩了
- 系统选择器白名单从 17 种扩到 80 余种：老版 Word/PPT/Excel（doc/ppt/xls/pps）、WPS 三件套（wps/et/dps）、苹果三件套（pages/numbers/key）、OpenDocument（odt/ods/odp）、电子书（epub/mobi/azw3/fb2）、学术格式（caj/ofd/djvu）、思维导图（xmind/mmap）、压缩包（zip/rar/7z/tar/gz）、字幕（srt/vtt/ass）。
- 「扫描本机文档」的后缀表同步扩到同一批，之前 .wps/.et/.caj 这类文件根本扫不出来。
- 本机解不了的二进制阅读格式不再走文本兜底，直接提示交外部，避免一屏乱码。

### 1.0.33 EPUB 内置阅读
- EPUB 就是 zip + XHTML，以前一律外跳，手机没装阅读器就打不开。
- 现在解包后按 spine 顺序渲染章节，正文顶部有章节条可跳转，图片从包里取出来还原，全部过 DOMPurify。
- 单个文件上限 80 MB、最多先渲染 40 节，超了给提示，不硬撑。

### 真机验收（一加 13 / Android 17）
- 1.0.32：`LocalFiles.importPaths` 导入 2 KB 测试 EPUB 成功，书架出现 EPUB 卡片。
- 1.0.33：打开该 EPUB 正常渲染两章正文、章节条可点，重复标题已去掉；页头版本 `1.0.33`。
- 悬浮窗整窗拖动：代码已改并进 1.0.33，真机手势本轮未复测（手机当时在刷抖音）。
## 1.0.30 — 阅读器默认连续滚动 + 隐私政策与使用说明改为行政文书体

### 一、打开资料默认就是连续滚动
- 过去默认「单页」，一屏只显示一页，看完得点右侧箭头，扫试卷、扫讲义都很别扭。
- 现在默认「连续滚动」：手指上下滑即可，页码会跟着滚动位置自动走。
- 版式偏好记在新键 `ziliaoku-reader-mode-v2`。旧键里残留的 `single` 不再影响新默认。
- 接着上次读时只恢复页码与缩放，不再恢复旧的版式——否则老记录会把新默认顶回单页。

### 二、隐私政策 / 使用说明整篇重写
- 删掉「一句话」「什么都不干」「就一件事」这类口语和解释性铺垫。
- 改用行政文书体：分条列项，统一用「本应用 / 开发者 / 用户」指称，政策开头依据《个人信息保护法》《网络安全法》。
- 隐私政策 11 节：总则、个人信息处理者及联系方式、收集范围、存储、录音与转写、系统权限、对外提供与披露、用户权利、未成年人保护、政策变更、生效与联系方式。
- 使用说明 10 节：功能构成、首次使用流程、书架与资料库、阅读器、录音与转写、真题练习、「我」页面、数据备份与迁移、常见问题、技术支持。
- 标签名「怎么用」改为「使用说明」；页头只显示当前版本号，不再写死日期。

### 真机验收
- 一加 13 / Android 17，`versionName=1.0.30`。
- 打开 PDF：`连续滚动` 高亮；实测滑动手势从第 1 页连续滚到第 5 页，页码 1/5 → 5/5，无空白断层。
- 隐私页两标签 44px；`一、总则` 至 `十一、生效与联系方式` 全部就位；`一句话 / 什么都不干` 检出为 0。
- 使用说明：`一、功能构成` 至 `九、常见问题` 全部就位，页尾署名「资料哭 · 友友校园 · 杨志胜 · 版本 v1.0.30」。
## 1.0.17 – 1.0.29 — 补记：这 13 个版本当时没写日志

**先说清楚**：1.0.17 到 1.0.28 每版都出了包、都装过真机，但日志一直没写，攒了 13 版。下面按主题补，不逐版硬对——版本边界当时没记，硬编就是假账。

### 一、图标终于真长成一个样子
- 四个 tab 换成 lucide 的 BookOpen / ClipboardList / Mic / UserRound，统一 `size=24 strokeWidth=1.7`。1.0.11 就喊过这事，但那几个包前端根本没进包，直到 1.0.16 修好构建才真生效。
- 卡片右上角「⋯」去掉灰色圆底，只剩三个点（视觉 28px，热区补到 44×44，满足触控红线，观感不变）。
- 阅读器顶栏右侧图标原来是 21 / 16 / 18 / 20 混排，统一成 21 / 20 / 20，不再一大一小。

### 二、滑动（改了三次才找到真因）
- 以前每次按下就 `preventDefault` 锁滚动，靠抬手解锁；抬手一旦被系统手势吃掉，就永久锁死整个 App。
- 中间加过「留 14px 让行」的补丁，治不了根。
- 最后把 lockScroll / unlockScroll / scrollLockTimer / blockScroll 整套删掉，只在「真的在拖拽」时拦 touchmove。真机书架 0→87、资料库 0→66、物理 `input swipe` 0→174 都能滚。

### 三、置顶真的顶在最前
- 两层 bug：声明了排序函数却没调用；补上调用后，资料库页写的是「手动顺序 > 置顶」，拖过一次置顶就永远压不住。
- 两页统一改成「置顶 > 手动顺序 > 其余」。

### 四、多选：按钮回来了，蓝框不歪了
- 多选工具栏被 `.reference-library-tools { display: none }` 一起藏了 → 独立 `.select-action-bar` + `createPortal` 到 body（祖先带 transform，`position: fixed` 会失效）。
- 选中蓝框原来画在按钮盒子的 outline 上，被封面盖掉大半 → 改成给封面加 box-shadow 蓝环，跟着圆角走。

### 五、每本书各自的阅读时长 + 从上次位置接着读
- 新增 `reading-seconds-by-doc`，按文档存秒数；旧的按天总数保留给「我」页总时长。
- 「我 → 阅读时长」改成列表：书名 / 累计时长 / 已读百分比，点一下直接打开并回到上次位置。
- 纯文本阅读器记住滚动位置（`reader-scroll-<docId>`），打开时恢复。

### 六、隐私政策重写成白话版，同页加「怎么用」
- 政策 10 节，标题都是人话（「谁在管你的数据」「录音是拿来干嘛的」「会不会给别人」）。
- 同页第二个标签「怎么用」8 节：第一次用三步 + 各页用法 + 备份 + 5 条常见问题。
- 联系方式：公众号「狮山百事通」、邮箱 1562602410@qq.com、GitHub 仓库；个人微信 / QQ 不公开。
- 底部补 96px + 安全区内边距，最后一行不再被 tabbar 压住。

### 七、门禁与文案
- `tsc --noEmit` 0 错、`oxlint` 0 error、`vitest` 33/33、`ux-style` 0 条、`ux-patrol` 0 条。
- 清掉 3 条文案违规，补齐 2 处不足 44px 的热区：
  - `PrivacyPage.tsx:156`「按住不放，卡片浮起来…」→「卡片顺序可以自己调，长按就是干这个的」
  - `PrivacyPage.tsx:178`「觉得有价值的题点收藏，考前只看收藏」→「觉得有价值的题可以收藏，收藏的题能单独刷」
  - `ProfilePage.tsx:29`「还没有阅读记录，打开任意一本就开始计时。」→「还没有阅读记录」
  - `.tile-more` 视觉 28px / 热区 44px；`.privacy-tabs button` 32px → 44px
## 1.0.16 — 修好构建链路：1.0.11 到 1.0.15 的前端改动其实都没进包

**这一条先说难听的**：从 1.0.11 起打的所有包，界面代码都是旧的。原因不是改得不对，是构建脚本中途断了没人管——

1. `src-tauri/Cargo.toml` 为了绕开 D 盘写不进，被换成了指向 E 盘的符号链接。cargo 解析后拿到的是 `src-tauri-Cargo.toml` 这个名字，直接报 `manifest-path must be a path to a Cargo.toml file` 并退出。
2. 构建脚本第 43 行调用 `npx tauri android build` 后**没有检查退出码**，编译失败照样往下走，第 4 步把上一次留下的旧 so 打进包里。
3. Tauri 的前端是编译期内嵌进 `libapp_lib.so` 的，所以 so 不重编 = 界面永远是旧的那一版。assets 目录拷得再对也没用。

修法：
- **`Cargo.toml` 和 `tauri.conf.json` 改回 D 盘上的真实文件**（实测小文件能写，只是大文件会因磁盘满失败）；
- **脚本加退出码判断**：`tauri android build` 一旦非零就直接抛错终止，绝不允许拿旧 so 出包。

真机核验：加载的 JS 从 `index-qBOXmVN2.js`（旧）变成新 hash，底部四个图标终于真的是同一套。

## 1.0.15 — 修好「整个 App 都滑不动」和卡片右上角误触收藏

1. **滚动被锁死（严重）**：长按卡片时会给整个页面加一道 `touchmove` 拦截（防止浏览器把按住判成滑动），原本只在正常的抬手事件里解除。但一加的「小布识屏」会抢走抬手事件，这道锁就永远留在页面上，**书架、设置、隐私政策全部滑不动**。
   - 加了 2 秒自动兜底：没真正进入拖拽就自己解开；
   - 加了全局解锁：抬手、手势取消、失焦、切后台任意一个都解；
   - 进了拖拽则照旧由抬手正常解除，不打断拖动。
2. **右上角三点按钮（严重误触）**：卡片右上角同时叠着「收藏星标」和「更多操作 ⋯」，星标是绝对定位且层级更高，点 ⋯ 实际点到了星标，于是「点一下三点就变成收藏」。**已把 ⋯ 按钮整个删掉**，长按卡片照样弹菜单，星标功能不受影响。

## 1.0.14 — 录音标记插进转写流，边录边能看出标在哪

1. 以前点「标记」只在按钮上跳一个数字（标记 1、标记 2），实时转写里完全看不出标在哪一段，边录边回看分不清上下文。
2. 现在每面小旗按时间钉在它发生的那一句**前面**：橙色小条 + Flag 图标 + 标记名 + 时间码（如「重点 2 · 00:03:41」），滚动自动跟随，刚标的立刻出现在视野里。
3. 标记本身的数据结构没动，录音结束后在详情页仍然可以点标记跳转回放；只是实时这一屏把标记从「计数」变成了「可见的分段点」。

## 1.0.13 — 长按不再被系统抢走，菜单补全，隐私政策补齐合规项

1. **长按冲突（一加 / OPPO）**：WebView 自身的 `longClickable` 关掉、`setOnLongClickListener` 吃掉、关长按震动。系统「小布识屏」不再在 400ms 就把屏幕 OCR 出来盖住界面，App 自己的「380ms 弹菜单 → 继续按住 520ms 进拖拽」能正常走完。前端两段长按走 pointer 事件，不依赖系统 longClick，行为不变。
2. **字色色块热区**：悬浮窗设置面板的 4 个颜色圆点，视觉仍是 34dp，外面套 48dp 点击区（无障碍规范下限），手指不用再瞄着点。
3. **长按菜单补全**：从「打开 / 收藏 / 置顶 / 删除」扩到「打开 / 重命名 / 收藏 / 置顶 / 多选 / 删除」。
   - 重命名只改显示名，不动后缀；没敲后缀会自动补上原来的，防止手误把 PDF 改成别的类型。
   - 多选会跳到资料库页并自动选中这一份，不用再找工具栏那个图标。
4. **隐私政策补齐《个人信息保护法》第 17 条要件**：
   - 新增「个人信息处理者」一节：处理者身份、联系方式、处理方式、处理目的
   - 新增保存期限说明：不自动过期，删到「最近删除」清空或卸载才物理删除
   - 新增「网络访问与对外提供」：明确不存在共享、转让、公开披露、跨境传输、自动化决策
   - 你的权利从「删除 + 关权限」扩成查阅/复制/更正/删除/撤回同意五种，并给出响应时限
   - 版本号与生效日期同步到 1.0.13 / 2026-12-07

## 1.0.12 — 压住一加「小布识屏」抢长按

1. **WebView 长按拦截**：一加 / OPPO 的「小布识屏」（传送门）会在长按 400ms 左右把屏幕内容 OCR 出来，盖住卡片，导致「先弹菜单、继续按住进拖拽」根本走不完。现在在 `onWebViewCreate` 里把 WebView 自身的 `longClickable` 关掉、`setOnLongClickListener` 吃掉、关掉长按震动，减少系统误触发。
2. **不影响 App 自己的长按**：两段长按走 pointer 事件 + 定时器，不依赖系统 longClick，行为不变。
3. **顺手关掉 WebView 内置缩放**：`setSupportZoom(false)`，避免双击页面把整页放大（App 里的缩放交给各自的预览器）。
4. **系统侧仍需关一次**：小布识屏是系统级功能，最彻底的办法是「设置 > AI > 小布识屏 > 触发手势」从「单指长按」改成「双指按压」，或把「资料哭」从支持应用里去掉。

## 1.0.11 — 底部导航四个图标统一成一套

1. **书架图标换回统一的线条图标**：原来是自绘的 `ShelfNavIcon`（32 视窗、1.7 描边，实际视觉只有 1.28px，比旁边细一截），现在和「真题 / 录音」同一套 lucide，24px、描边 1.7。
2. **「我」图标同样统一**：原来的自绘人像比其它三个细，换成 lucide `UserRound`，粗细、圆角、留白全部对齐。
3. **四个图标尺寸一致**：都用 `size={24} strokeWidth={1.7}`，不再一个大一个小。
4. **更新说明同步**：把已经过时的「Word/Excel/PPT 仍交给 WPS」改成实际能力描述。

## 1.0.10 — Word / PPT / Excel 在 App 内直接看，不再弹「用 WPS 打开」

1. **Word（docx / docm）**：docx-preview 还原纸面，页边距、表格、列表、图片、分页都按原样排，能缩放、能翻页。
2. **PPT（pptx / pptm）**：pptx-renderer 逐页还原版式，背景色、文本框位置、表格都保留，上下滑翻页。
3. **Excel（xlsx / xlsm / xlsb）**：SheetJS 渲染，多工作表切换、列宽、数字右对齐都对。
4. **老二进制格式（doc / ppt / xls）和 WPS 私有格式**：浏览器内核解不了，仍旧给 WPS 入口 —— 这是微信 / QQ 同款边界，不装作能开。
5. **入口分流**：路由层按 OOXML 容器魔数（PK）先行校验，改名的假 docx 不乱进渲染层；超过 60 MB 的文件直接提示外跳，避免把手机 WebView 撑死。
6. **失败兜底**：解析出错或结构不标准时，原位弹「用 WPS / 其他应用打开」，绝不留白屏。

## 1.0.9 — 长按改成两段：先出菜单，继续按住才拖拽；上下拖不再左右晃

1. **两段长按**：按住约 380ms 先弹「打开 / 收藏 / 置顶 / 删除」原来那套菜单；手指别松、继续再按住约 520ms（累计 0.9 秒左右）才进拖拽，菜单自动收起。以前一按就直接拖、菜单根本出不来，现在两件事彻底分开。
2. **浮层整卡跟手**：抬起的是整张卡片的克隆，手指按在卡面哪一点，浮层就一直咬着那一点走（实测中心偏差 0.3px），缩放 1.06，投影加深。
3. **上下拖不再左右晃**：同一列里上下换位改成两两交换，不再整排插队，左右两列一张都不动（实测横向位移 0px）；只有拖到别的列才走插队流动。让位位移改用按下瞬间抓的静态槽位表来算，不再读动画进行中的实时坐标，消除累积误差。
4. 拖动时指针锁在网格上，菜单遮罩弹出来也抢不走手势；按住期间拦掉浏览器滚动判定，不会被判成滑页面而中断。
5. 松手浮层缩小淡出，顺序存本地；短按（不到 380ms）仍然只是打开资料，长按不再误开。
6. 菜单刚弹出的 260ms 内忽略点击：以前松手那一下会正好点中弹在手指下面的「打开」，看起来就像"长按直接打开了文件"。
## 1.0.8 — 书架拖拽改成手机桌面手感 + 悬浮字幕自动滚动

1. **长按浮起**：按住 320ms，卡片抬起（放大 1.05、投影加深、轻震一下），原位置留空当占位。
2. **跟手**：拖动的是浮起的那一份克隆，手指在哪它就在哪，没有延迟也没有跳格。
3. **实时让位**：拖到别的卡片上，其余卡片立刻用 220ms 缓动滑开让位，不是松手才动。
4. **松手回弹**：松手后浮起的那份滑回槽位、缩小落定，真身显形，全程 220ms。
5. 顺序存本地，重开保持；点击仍然只是打开资料，不会误触排序。
6. **悬浮字幕自动滚动**：字幕区换成真正的 `ScrollView`（`fillViewport` + 列表 `wrap_content`，与 EyeOpener 同结构），最多保留 10 条；内容超过窗口就自动滚到底，**最新一条永远贴在下沿**，不会再「只看到旧的、新的掉到窗口外」。字幕区还能手动上下滑翻历史，拖动窗口时不抢手势。
7. 顺带修掉两个真 bug：① 启动期的推送原来存在单值里会被后一条覆盖、再被晚到的 `onStartCommand` 补渲染到最后，导致第一条字幕跑到末尾（改队列 + `onCreate` 立即消费）；② 整列上滑动画被 `removeAllViews` 打断后 `translationY` 卡死（实测卡 204px 把最新一条顶出窗口），改成只对最新那一行淡入上浮。
8. 窗口最小高度 108dp→150dp（收起功能区 70dp→112dp）：低于这个高度滚到底也只能露半行字幕，等于白滚。
## 1.0.7 — 悬浮窗像素级还原 EyeOpener + 独立模块解耦

1. **悬浮窗视觉 1:1**：外壳换成 `#A6000000` + 20dp 圆角、**无描边**，根 padding 8dp / 内层 12dp；顶部改成「36×3 居中拖动条 + 右侧三组 22dp 图标 + 11sp 文字（设置/返回/取消）」；右下加 28dp 缩放提示弧（纯装饰，不参与交互）。所有尺寸/颜色/矢量 path 直接取自 EyeOpener 源码，不是目测。
2. **窗口自由缩放**：右下 48dp 热区起手＝**宽高同改**（原来只改宽），最小 140×108dp；位置与尺寸持久化，重开浮窗回到上次的位置和大小。
3. **轻点＝切换功能区**：点字幕区隐藏/显示顶部按钮和缩放弧（EyeOpener 同行为）；⚙ 原地展开字号/背景/字色面板。
4. **设置面板收敛**：字色圆点 24dp→34dp、6 色→4 色（白/暖黄/青/绿，跟侧边条同一个调子），滑条统一青色。
5. **解耦**：悬浮窗整体下沉到独立 Gradle 模块 `:zlk-overlay`，App 只依赖 `OverlayBridge` 一个接口（canDraw / push / hide / jsEvaluator），UI 与业务零耦合，可整包抽走复用。

## 1.0.6 — 悬浮字幕显示效果对齐 EyeOpener（多行渐变侧边条 + 上滑 + 贴底）

把 EyeOpener-Translator（Apache-2.0）悬浮字幕的**显示模块**搬过来：多行字幕（最新 1 条 + 历史 4 条）、每行蓝绿渐变侧边条、最新一条固定最下沿最亮、历史向上变暗、新一条落位整列上滑 200ms、内容/窗口变化自动贴底。视图复用（行数不变只改文本/颜色）防高频刷新卡顿。保留 1.0.5 的 ✕必能关/⚙个性化/缩放/拖拽。

## 1.0.5 — 悬浮窗抄 EyeOpener 重做 + 书架真拖拽 + 触控反馈

1. **悬浮字幕架构重做（参考 EyeOpener-Translator, Apache-2.0）**：新增 `OverlayRootLayout` 根容器旁路观察触摸，按钮用真实 click 监听——右上角 ✕ 现在一定能关闭悬浮窗（旧版根容器 onTouch 消费事件导致 ✕ 点不动）。顶部功能区＝字号徽标+状态+⚙设置+←返回+✕取消。
2. **悬浮窗个性化设置面板**：⚙ 或轻点窗体展开，字号滑条(12–32)、透明度滑条、6 色字色圆点，全部持久化；右下角 48dp 热区缩放、整窗自由拖动，进入手势后拦截不被子 view 抢走。
3. **书架/资料库长按真拖拽**：长按抬起进入拖拽（振动反馈），不再误弹「打开/收藏/置顶/删除」菜单（菜单仅⋯触发）；原生 touchmove 阻止滚动抢手势；落位 FLIP 丝滑动画；资料库页同样支持拖拽排序。
4. **去掉蓝色高亮方块**：全局 `-webkit-tap-highlight-color:transparent`，按压改缩放/透明度反馈，不再出现 WebView 默认蓝色大方块。
5. 新字幕落位上滑动画（DecelerateInterpolator），拖动/缩放/左滑右滑更丝滑。

## 1.0.4 — 录音体验六项修复（书架拖拽 / 悬浮字幕 / 按钮对齐）

1. **书架点击不再自动置顶**：默认序改为稳定序（手动顺序 + 导入时间），点开资料只更新阅读时间、不改排位。仅长按抬起拖拽才调序，可拖到任意位置，顺序记在本机；封面「⋯」按钮唤出更多操作。资料库列表同样去掉点击置顶。
2. **悬浮窗与主界面状态一致**：安卓悬浮字幕只在录音中开启，创建时直接带 `recording:true`，消除「先推 false 再推 true」竞态导致头部停在「未在录音」的问题。
3. **悬浮字幕可关闭/拖拽/缩放**：右上角加 ✕ 关闭按钮（保留双击关闭），整窗自由拖动，右下角 ⤢ 手柄拖动改宽度、字号等比缩放。
4. **字幕始终显示最新一段**：去掉悬浮窗里上一句灰字（prevView），只渲染当前最新一句，停止/定稿后不再显示上一段。
5. **开始/结束按钮更醒目**：开始录音改 56px 圆角实心蓝钮带投影；结束改实心红色胶囊（图标+文字横排），参考主流录音 App。
6. **按钮与文字水平居中对齐**：录音详情底部「复制文稿/保存/收起」改自动换行+居中+等高，不再溢出偏斜；底部操作条各钮垂直居中对齐。

门禁全绿：unit/web/spec/ux/formats/recorder/pdf-reader/patrol/mobile-ui/apk/device。

## 1.0.3 — 导入失败根治 + 文档列表重做 + 预览式加载 + 清理废话文案

### 导入失败真正的根因（真机 CDP 实证）
- 报错 `Command plugin:sql|load not allowed by ACL`。查清单发现 `sql:default` 本就含 `allow-load`，却仍被拒——说明整条 `default` capability 根本没作用到安卓 webview。
- CDP 读运行时 label：安卓 `currentWindow / currentWebview` 都是 **`subtitle`**，而 capability 只写了 `windows:["main"]`，作用域不匹配 → 所有插件命令（sql/fs/dialog）在安卓全被 ACL 拒。
- 修复：capability 同时覆盖 `main` 与 `subtitle`，并补 `webviews` 作用域；显式列出 `sql:allow-load/select/execute/close`。真机验证 `plugin:sql|load`+`select` 全链路放行，推一个 txt 进手机端到端导入成功落库（documents 表查到该行）。

### 文档列表页重做
- 「手机里的文档」改成常见文件管理器样式：彩色类型图标（PDF/Word/表格/幻灯片/图片/文本）+ 单行省略文件名（不再 `01.p df` 丑断行）+ 大小·日期元信息对齐 + 右侧箭头。

### 预览式加载
- 打开文档：点下去立刻出全屏转圈遮罩「正在打开…」，字节读完再渲染阅读器，去掉先空白后弹出的突兀。
- 导入：点文件立即转圈「正在导入…」，不再等 800ms 轮询才有反应；10 秒兜底防卡死。

### 清理 AI 废话文案
- 删录音页副标题「课堂、会议、访谈都能录，只存在这台手机」、导入项「直接列出手机存储里的文件，不用一个个找」「选择文件，也可直接拖拽到窗口」等说明性废话；书架/课程中心/笔记/最近删除页只留标题与必要计数。`PageHeading.subtitle` 改可选。

### 真机验收（一加 13 / Android 17 / 无线 adb）
- sql load+select 放行；txt 端到端导入落库成功；冷启渲染书架、返回键有效。
- 门禁全绿：unit/web/spec/ux/formats/recorder/pdf-reader/patrol/mobile-ui/apk/device。

## 1.0.2 — 手机端白屏 / 返回失效根治

### 真正的根因（真机 CDP 实证）
- 安卓白屏不是「缺前端文件」，而是 **Tauri 把前端编译期内嵌进 `libapp_lib.so`**，运行时从 so 取前端。此前一直跳过 rust 重编，so 里停在旧前端：旧版 `currentWindowLabel()` 在安卓返回 `subtitle`，整个 App 被渲染成一条透明字幕 → 白屏 + 没有可返回的页面。APK 的 assets 目录、WebView 缓存都是幌子。
- 修复：强制 `cargo clean -p ziliaoku` 重编，把含安卓 UA 判断的新前端真正嵌进 so；`currentWindowLabel()` 安卓端强制按主界面渲染。

### 防复发（门禁 + 构建）
- `apk` 门禁新增根因防线：直接验「即将打包的 so」内嵌主 js == 当前 dist 主 js，残留旧 hash 即红，已入出包必过清单。
- 构建脚本 `build-android.ps1`：rust 步前强制清 app crate 重编；复制前端前先清 assets 旧 hash 文件；`-SkipRust` 仅限本次没改前端。
- WebView 清缓存钥匙由 versionName 改 lastUpdateTime：同版本号重打包也会清缓存重载，不再读旧资源。
- 真机门禁 `device`：截图改 shell 落盘 + pull（Windows 上 exec-out 二进制会被污染成 0 字节误判白屏）；新增 `device-smoke.mjs` 冒烟循环，CDP 断言渲染 / 缓存 / 四入口 / 返回键。

### 启动与悬浮窗
- 启动兜底：6 秒没画出界面显示「界面没能打开 + 重新加载」；未捕获错误当场显示原因。
- 悬浮字幕没录音不再凭空建窗，停录与离页自动收起。
- 编译 target 压到 chrome87 兼容老 WebView；隐私政策「忽略电池优化」改为说明文案。

### 真机验收（一加 13 / Android 17 / 无线 adb）
- 冷启首屏正常渲染书架，四入口 书架/真题/录音/我 齐全，主 js 与包内一致。
- 进录音页后按系统返回键回到书架，返回有效。
- 门禁全绿：unit/typecheck/web/spec/ux/formats/recorder/pdf-reader/patrol/mobile-ui/apk/device。

## 1.0.1 — 上架前补隐私政策与后台录音保障

### 隐私政策与录音用途告知

- 新增「我 → 隐私政策」独立页面：数据只存本机、录音不上传、权限逐条说明、录音用途与删除方式、政策变更约定
- 满足 DEV/08 1.8（原标「不适用」，上架前必须补）

### 锁屏 / 切后台录音不再被掐

- 新增 `RecordForegroundService`（foregroundServiceType=microphone）：录音开始即前台服务 + 常驻通知，停止/取消即收
- 清单补 `FOREGROUND_SERVICE_MICROPHONE`、`WAKE_LOCK`、`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` 权限与服务声明
- 录音页首次进入做后台限制引导：电池优化没关先提示「锁屏也能继续录」，关了就检查通知是否放行，各只提示一次
- 新增 `ZlkPower` 原生桥：查询电池优化状态、跳系统白名单对话框、查询与申请通知权限

### 版本

- versionName 1.0.1 / versionCode 1001（按 docs/10 规范：主×1000+次×100+修订）

## 1.0.0 — 1.0 四项收口：导入、录音、真题、我的复习


### 出包收尾（2026-12-06 晚）

- 移动端底部导航补第 4 入口，固定「书架 / 真题 / 录音 / 我」；我的复习改从「我」页「复习进度」卡进入
- 顶部安全区 38px，底部导航留 `--safe-bottom`；390 宽下发 3 列书架网格、封面 0.75
- 课表占位与复习空状态文案改成用户口吻
- 修 P0：阅读进度 / 收藏落库时把列表里的空 blob 写回选中文档，导致 PDF 报「0 字节」打不开
- loop 门禁脚本适配导入前的授权确认弹窗（formats / pdf-reader / patrol / visual）

按 `docs/CURRENT_REQUIREMENTS.md` v2.0.0 和 `docs/DEV/` 的 MoSCoW 清单，把 1.0 锁死的四项补齐。0.8.34 那版做的悬浮字幕其实不在 1.0 清单里，是增强项；真正缺的是真题、复习和导入授权。

### 真题（从零实现）

- 套题列表：题数、上次成绩、上次用时
- 作答：一页滚动，选项点选，右上角计时
- **整套交卷后才统一出答案**：交卷前不给任何对错反馈
- 交卷出复盘：得分卡、正确答案、解析、逐题本机评论
- 错题本：答错自动 `wrongCount + 1`，按累计错误次数展示
- 收藏：题目标星，独立一栏
- 本机评论：只写 IndexedDB，不上传

### 我的复习（从零实现）

- 独立入口，位于侧栏「资料库」分组
- 三态手动标记：已读 / 再看 / 再读；再点同一个即取消
- 资料走 SQLite `documents.review_status`，录音走 IndexedDB `Recording.reviewStatus`，两处各自加字段，不建新表
- 四栏筛选：全部 + 三态，附条数
- 点击跳转：资料直接进阅读页，录音进录音页并展开该条、滚到屏幕中间
- 顶部错题卡：有错题时显示数量，点进去到真题

### 导入

- 导入前授权确认：选完文件先弹确认单，列出文件名和大小；取消就一个字节都不写库
- 确认后才走 SHA-256 去重 + 落库

### 数据层

- SQLite migration v13：`documents` 加 `review_status` / `reviewed_at`
- `storage.ts`：`ReviewStatus` 类型、`REVIEW_LABELS`、`DocumentRecord` 扩字段、`putDocument` 扩到 16 个占位符
- `localStore.ts`：`Recording` 扩 `reviewStatus` / `reviewedAt`
- 修掉 `ensureSeed()` 从来没被调用的问题——真题页以前会是空的

### 其他

- 版本号四处统一 1.0.0（versionCode 10000）

## 0.8.34 — 悬浮字幕：切到雨课堂也能看见老师在说什么

录课这件事以前有个断点：字只在资料哭自己的窗口里滚，一跳到雨课堂、微信、浏览器放 PPT，就什么都看不见了。这一版把字幕搬到系统层，两个端都能压在别的应用上面。

### 桌面（Windows）

- 新增第二个窗口：无边框、透明、置顶、不进任务栏，位置默认主屏顶部居中，拖到哪记到哪
- 主窗口一关整体退出（那个常驻的隐藏窗口不会再把进程吊着）
- 字幕窗口不初始化数据库、不跑录音逻辑，只画一条字幕

### 手机（Android）

- 新增 `SubtitleOverlayService`：前台服务 + `WindowManager`，`TYPE_APPLICATION_OVERLAY`
- 窗口 `FLAG_NOT_FOCUSABLE`：老师正在全屏放 PPT，焦点一动就会退出放映
- 拖动移动，双击关闭，位置限制在屏幕内，不会拖丢
- 首次打开要授权「显示在其他应用上层」，没授权会跳到系统设置页，回来点第二次就生效
- 录音继续跑，字幕关了也不影响录音

### 逐句回放

- 播放时按当前时间点亮对应那一句，左侧一道竖线 + 极浅底色
- 跟着往下滚，但只在真的跑出可视区时才滚
- 手动往上翻会暂停跟随 4 秒，不动了自动接回来

### 其他

- 课程中心加「本学期课表」占位：教务课表接口还没接通，先把接上之后能力写清楚，不摆一个「暂无数据」
- 圆角梯度 14 → 16，主按钮 44 → 48，向微信读书的按钮比例靠
- 版本号 0.8.33 → 0.8.34

## 0.8.27 — 放弃自研渲染，Office 交给 WPS

0.8.26 加了体检层（魔数、加密、损坏、体积、编码），把「不知道文件是什么」这件事解决了，但 DOCX 在真机上依旧不正常。结论很直白：**手机 App 内本地渲染 Office，没有一个可靠的开源方案**。

证据：

- `mammoth`：只保语义、丢版式，试卷类文档出来是一团散字
- `docx-preview`：要量纸张尺寸，安卓 WebView 量不到就塌成 0 高（0.8.15 白屏就是它）
- `pptx-preview`：只支持基础文本 / 形状 / 图片，图表、SmartArt、动画全丢
- `xlsx`（SheetJS）：能读数据，样式基本没有
- 老 `.ppt` / `.doc`：二进制格式，前端零解析器

微信、QQ、钉钉、飞书打开 Word 也一样——都是调 WPS 或自家云端转换，没有一家在客户端硬解。

### 改法

- **Office 全系（docx / doc / pptx / ppt / xlsx / xls / odt / rtf / wps / et…）不再渲染**，打开后显示一张交接卡，点一下交给 WPS / 系统选择器
- **App 内保留**：PDF（pdf.js，成熟）、图片、TXT / MD / HTML / CSV（带 GBK 编码探测）、ZIP 目录、音视频
- 删掉 4 个依赖：`mammoth`、`docx-preview`、`pptx-preview`、`xlsx`，连带 37 个包
- 体检层保留：加密 / 损坏 / 超大 / 空文件仍然先拦下来，给明确原因
- 修复：更新弹窗文案之前一直停在 0.8.25，现在跟着版本走

### 代价

App 内不再直接看 Word 和 PPT。换来的是：不会白屏，不会卡死，文件一定能打开。

## 0.8.26 — 打开路径重做：先体检，再决定怎么开

0.8.25 修好了 DOCX 白屏，但本质只是把「一个渲染器」换成了「两层兜底」。真正的坑在打开之前：文件是什么、有没有密码、是不是坏的、多大、什么编码，全都没判断就直接往渲染器里塞。塞进去的结果就是白屏、乱码、卡死，或者一句看不懂的英文报错。

### 根因

1. **按扩展名分派，不认内容**：微信转发、改过名、octet-stream 的文件，扩展名和真实格式对不上，走错分支就是乱码或空白。
2. **加密文件没识别**：Office 加密后整个文件变成 OLE 复合文档，不再是 zip。所有基于 zip 的解析器（mammoth / pptx-preview / SheetJS）直接抛错，报的是 zip 错误，不是「有密码」。
3. **编码只认 UTF-8**：中文 Windows 存的 TXT / CSV 大量是 GBK，`file.text()` 按 UTF-8 解出来就是一屏乱码。
4. **大文件不设限**：25 MB 的 docx 解压后可能 200 MB，WebView 单线程直接 OOM，连错误提示都来不及出。
5. **PDF 密码没接**：pdfjs 抛 `PasswordException`，用户看到的是一句英文。
6. **PPTX 是纯前端天花板**：pptx-preview 只支持基础文本 / 形状 / 图片，图表、SmartArt、动画、艺术字还原不了；失败时没有兜底。
7. **旧格式（.ppt / .doc）**：Office 97-2003 二进制，前端没有任何解析器。

### 改法

新增 `src/lib/documentProbe.ts`：打开前先体检，只认文件头，不认扩展名。

- **魔数识别**：PDF `%PDF`、ZIP `PK`、OLE `D0CF11E0`、RTF、PNG / JPEG / GIF / WEBP
- **加密判定**：扩展名是 docx / pptx / xlsx 但文件头是 OLE → 一定有打开密码
- **损坏判定**：ZIP 能打开目录但没有 `word/` `ppt/` `xl/` 主体 → 结构坏
- **体积闸门**：Office > 25 MB、PDF > 120 MB 不进内置渲染，直接建议外部打开
- **编码探测**：BOM → 严格 UTF-8 → GB18030 三级回退，中文 TXT / CSV 不再乱码

打开链路按体检结果分四档：

| 档位 | 格式 | 做法 |
|---|---|---|
| 原样 | PDF / 图片 / 文本 / Markdown | pdfjs / `<img>` / 编码探测后直出 |
| 降级 | DOCX / XLSX / PPTX | mammoth / SheetJS / pptx-preview，失败逐级降 |
| 抽字 | 复杂 PPTX | 渲染失败自动抽每页文字，明确标注「版式已丢失」 |
| 外部 | 加密 / 损坏 / 超大 / .ppt / .doc / 未知二进制 | 一键交给 WPS 或系统查看器 |

其他一起修的：

- PDF 加密：接住 pdfjs 的 `onPassword`，弹密码框，输错提示重试
- 错误块统一带「用其他应用打开」按钮，不再只有一句红字
- PPTX 渲染失败不清空界面，降级成「第 N 页 + 文字」
- DOCX 段落间距 10px → 8px、行高 1.75 → 1.7，试卷类文档不那么散
- XLSX 转出的 HTML 表格加横向滚动，不再挤成一坨
- 超时提示不再覆盖「加密 / 损坏」这类具体结论

## 0.8.25 — 砍掉做不出来的，救回打不开的

上一版交付后用户点了一遍删除流程：截图里那个系统白框 confirm 只是导火索，真正的问题是 App 里堆了一批「看着有、点了没用」的东西。

### 砍掉的（代码 + 入口 + 依赖）

- 社区 / 书单 / 管理面板：靠 Supabase 云，离线没数据，管理面板本身就是 10 行空壳
- 真题社区 / 刷题：没有数据源，列表全是「站内存量/暂无文件」；底部第二个 tab「真题」一起删了，现在只剩书架 / 录音 / 我
- 浏览器语音识别（SpeechCapture + useSpeechRecognition，约 520 行）：安卓 WebView 没有 Web Speech API，永远不会生效
- AI 提纲 + 大模型配置：指向 127.0.0.1:1234，手机上永远连不上；顺便去掉了录音详情页里露出的密钥
- 雨课堂（yuketang + state，约 200 行）：要登超星账号，移动端登不上
- 说话人分离：入口删掉（Kotlin / JNI 代码留着，不显示按钮）

合计删掉约 1400 行和一个云依赖。

### 救回的：文档预览不再白屏

0.8.15 把 DOCX 从 docx-preview 换成 mammoth，真机上还是白屏。这次改成两层：

1. 先用 JSZip 直接读 OOXML 里的 `<w:t>`，几十毫秒先把字放出来——这一步不依赖任何渲染库，几乎不会失败
2. 再跑 mammoth 还原标题 / 表格 / 图片，成功就整体替换；失败就保留纯文字

同时：

- 任何格式解析超过 12 秒没结果 → 明确提示，不留在白屏
- 0 字节文件单独提示
- PPTX 先渲染到临时容器，成功才替换，失败不会清空界面
- 错误提示有独立样式块，不再是看不见的一行文字
- PDF 内容包围盒扫描改成按长边约 700 采样，逐像素遍历从几百万次降到几万次

### 删除交互

不再弹 `window.confirm`：左滑露出红色删除区，松手即删，底部给 5 秒撤销。垃圾桶按钮保留作为兜底，走同一套逻辑。

### 已知边界

- 说话人分离只有入口被删，底层没动；真要用得先把精度问题解决
- PPTX 大文件仍然慢（pptx-preview 的固有开销），只是现在不会白屏了
- docx 纯文字兜底会丢版式，能读字，不能还原 A4 排版

## 0.8.24 — 安卓说话人分离开关真的打开了

0.8.18 打出来点一下就崩，连着修了五版才站住。中间几个坑都是「代码看着对、真机一跑就废」。

### 0.8.20：so 是旧版本，segment 只有三个字段

崩在 `OfflineSpeakerDiarization_process` 里，`GetMethodID(cls, "<init>", "(FFIF)V")` 返回 null。把 so 的 ASCII 串全扫出来才发现，这个预编译包里的签名只有 `(F)V` / `(FFI)V` / `(I)V` / `(IIJ)Ljava/lang/Integer;`——是**加 confidence 之前的老版本**，segment 构造是 3 字段 `(FFI)V`。把 Kotlin 封装里 `confidence` 字段删掉就通了。官方 master 源码是 4 字段，照抄会再崩一次。

### 0.8.21：分出来了，但一半稿子没标签

35 秒男女对话分出 2 位说话人，可只有两句被贴上标签。原因是 `offsetMs` 的语义错了——它是**这句说完的时刻**，不是句子起点，天然落在两句之间的静音里，拿这个点去 `find` 片段，大半落在空档。

改成从 `offsetMs` 往前退 2.5 秒作为一个句子窗口，和每个片段算重叠长度，取重叠最长的那个。真机复测：5 句全部贴上标签。

### 0.8.22：第二次点就报「有效人声不足 3 秒」

第一次分轨成功，切个页面回来再点就没原始波形了。加日志打出路径和目录才看清：

```
pcm=/data/user/0/com.ziliaoku.app/files/recordings/rec-1796414678346.pcm exists=false
dir=rec-1796261124677.m4a, rec-1796412497453.pcm, ...
```

文件确实没了，但代码里没有任何一句删 pcm。真正的凶手是 `finishSession(keepAudio)`：用户在录音中途按过暂停/取消，`keepAudio` 走了 false 分支，把 m4a 和 pcm 一起删了。而 m4a 早就读成 Blob 存进 IndexedDB 了，所以音频还在、pcm 没了，看起来就像「录音好好的，怎么分不了」。

### 0.8.23：pcm 跟着录音活

- `finishSession` 只删 m4a，**不碰 pcm**
- 新增 `deleteNativeAudio(path)`，删除录音时把对应 pcm 一起清掉（不然一节课 115MB 会堆）
- 文件太短时的提示改成「有效人声不足 3 秒（暂停时不录）」，不再让人以为录音坏了

真机验证：`pcm=rec-1796416857122.pcm exists=true size=1296000`，连点两次都能跑，不再报「太短」。

### 0.8.24：聚类阈值 0.5 → 0.6

`threshold` 是余弦相似度阈值，越大越难合并成同一类。0.5 在 TTS 素材上判成一个人，调到 0.6。

### 实测结论（诚实版）

- **流程通了**：40 秒录音，5.1～6.3 秒出结果，进程不崩，5 句全部有标签
- **精度不行**：用 Windows TTS 合成男女对话、从电脑扬声器播放、手机录音，这套素材**阈值 0.5 和 0.6 都只分出 1 位说话人**；0.8.21 那次侥幸分出 2 位，4 句归类正确
- **原因判断**：TTS 经过「扬声器 → 空气 → 麦克风」这一趟，通道 EQ、混响、距离衰减把两个人原本明显的声纹差异磨平了。真人面对面说话不会有这么严重的退化，但**这条路径没验证过**
- **要看真实效果**：得拿手机录一段真人对话（两个人来回说十几句），再点分说话人

### 已知边界

- 一次最多处理 15 分钟，超出部分截断并在提示里写明
- 说话人编号是 spk-1~6，不是真人名，要用户自己改
- 原始 PCM 16k/16bit 单声道，一小时约 115MB，占空间
- 只分出 1 位时界面如实写「分出 1 位说话人」，不会硬凑

---
## 0.8.19 — 修 0.8.18 分说话人的原生崩溃

0.8.18 打出来我自己装了台真机点了一下「分说话人」，进程直接没了。0.8.19 只修这一处。

### 现象

点下去约 2 秒，App 被系统杀掉（不是闪退到桌面，是整个进程没了）。

### 根因

```
W sherpa-onnx: Failed to get the callback. Ignore it.
F libc: Fatal signal 6 (SIGABRT) in tid ... name ziliaoku-diariz
F art: AssertNoPendingExceptionForNewException
```

`processWithCallback` 的 JNI 实现要按名字找回调方法：先找 `invoke(IIJ)Ljava/lang/Integer;`（老 Kotlin 把 lambda 编成类时的方法），找不到再找擦除版 `invoke(Object,Object,Object)Object`。项目用的是 Kotlin 2.x，lambda 走 invokedynamic，两个名字都拿不到；JNI 里 `ExceptionClear()` 没兜干净，异常回到 Java 层，ART 直接 abort。

so 是预编译的，改不了 JNI 源码。

### 改法

- Kotlin：改用不带回调的 `process()`，一次跑完直接拿结果
- 前端：进度自己爬（每 400ms +1%，封顶 95%，结果回来跳 100%），用户看到的还是「分轨中 62%」

真机复测：35 秒两人对话，约 2 秒出结果。

---
## 0.8.18 — 安卓本机真的能分说话人了（pyannote + CAM++，纯离线）

### 之前为什么分不了

0.8.16 把「按静音间隔轮换说话人一~六」的假标签删掉了——那是编的。但**引擎本身是支持的**：扒开 `sherpa-onnx.aar` 里的 `libsherpa-onnx-jni.so`，`Java_com_k2fsa_sherpa_onnx_OfflineSpeakerDiarization_newFromAsset / process / processWithCallback` 这些符号全都在。缺的只是**模型**和**调用代码**，不是能力。

### 这一版补上的三件事

| 补的东西 | 说明 |
| --- | --- |
| `diar/segmentation.onnx` 5.7MB | pyannote segmentation 3.0，找「什么时候换人」 |
| `diar/embedding.onnx` 27.0MB | 3D-Speaker CAM++ 中文声纹，算「这个声音是谁」 |
| `SherpaDiarization.kt` | aar 的 `classes.jar` 里没带 Kotlin 封装类，按官方 `kotlin-api/OfflineSpeakerDiarization.kt` 补齐。字段名必须与 JNI 的 `GetFieldID` 完全一致，改一个字母就崩 |

用法是**录音结束后点一下**，不是实时：说话人分离要拿整段波形做全局聚类，才能保证同一个人从头到尾一个编号；流式做不到这件事。

### 实现链

1. `LocalAsr.kt` 采集时顺手多写一份裸 PCM（16k / 16bit / mono，30 分钟约 57MB），跟着 `audio` 事件把路径交给前端
2. `SpeakerDiarizer.kt` 新模块：读 PCM → float → `OfflineSpeakerDiarization.processWithCallback()` → 返回毫秒级 `{start,end,speaker}` + 每 10% 一次进度
3. `nativeDiarization.ts` 新桥：`assignSpeakers()` 把每条稿子按自己的 `offsetMs` 落进对应片段，编号对齐现有 `spk-1..spk-6`，改名/配色/导出全部复用
4. `Recorder.tsx` 详情页新增「分说话人」按钮，进度直接写在按钮上（`分轨中 62%`），结果写库并刷新文稿

### 边界（如实说）

- 一次最多处理 **15 分钟**（`MAX_SECONDS`）。16k float 每秒 64KB，45 分钟整段要塞 170MB，中端机会被系统杀掉。超出只处理前 15 分钟并在界面注明。
- 说话人上限 6 个（界面本来就只准备了 6 个），超出的并到第 6 个。
- 只有 0.8.18 之后录的才有 PCM；旧录音点按钮会提示「没留原始波形」。
- 15 分钟音频在 8 核机上预计 20–40 秒，跑在独立线程，不卡界面。

### 包体

276.55MB → **约 310MB**（+33.6MB 模型）。三个模型都走 `noCompress("onnx","txt")`，APK 里必须是 STORED，否则 sherpa 拿不到缓冲区。

### 门禁
`tsc --noEmit` exit 0；Kotlin `compileArm64ReleaseKotlin` BUILD SUCCESSFUL；出包脚本第 9c 步校验两个 diar 模型 STORED。

---
## 0.8.17 — 圆角重塑成 iOS 梯度，启动闪屏改纯白

### 圆角：240 处里 227 处重设
扫描 14 个 CSS 文件，`border-radius` 共 240 处，其中 **6px 占 116 处（48%）**——6px 在 400px 宽的手机上视觉接近直角，这是"不够圆润"的量化原因。

| 旧 | 新 | 处数 | 用在哪 |
| --- | --- | --- | --- |
| 6px | 12px | 116 | 按钮、输入框、小卡片、图标底 |
| 10px | 14px | 23 | 列表卡片、面板 |
| 16px | 20px | 14 | 大卡片、搜索框、底部 sheet 顶角 |
| 22px | 24px | 14 | 弹层 |

`theme.css` 同步改成 iOS 梯度并新增 `--wr-radius-xs/xl`：8 / 12 / 14 / 20 / 28 / 999。后续新代码只准引用变量。

保留 `border-radius: 0` 的位置都是**刻意的列表行设计**（`.recorder-item` / `.exam-card` / `.quiz-set-card` 用 `border-bottom` 分隔，注释里写明了"是列表行不是输入框"），加圆角反而会变成"卡片里夹分隔线"。

### 启动闪屏：从淡橙改回纯白

**根因**：Android 主题是 `Theme.Material3.DayNight.NoActionBar`，**没有设 `windowBackground`**。Material3 在 Android 12+ 走动态取色（Material You），窗口底色从壁纸里取，壁纸偏暖时启动那一瞬就是淡橙；进 WebView 后才变白，所以只有"启动时"看得见。

| 文件 | 改动 |
| --- | --- |
| `res/values/themes.xml` | parent 改 `Theme.Material3.Light.NoActionBar`；`windowBackground` / `colorBackground` / 状态栏 / 导航栏 = `zlk_white`；状态栏图标改深色 |
| `res/values-night/themes.xml` | 同上，深色模式下也保持白（App 本身是浅色设计） |
| `res/values/colors.xml` | 新增 `zlk_white = #FFFFFFFF` |
| `index.html` | `theme-color` 从 `#f5f6f8` → `#ffffff` |
| `tauri.conf.json` | window 新增 `backgroundColor: "#ffffff"`，消除 WebView 首帧前的空窗 |

资源改动已通过 `aapt2 compile --dir res` 校验（exit 0）。

### 门禁
`npm run build` 通过（1.19s）；`vitest run` 9 文件 54 测试全过。

---
## 0.8.16 — 五项真机反馈收口：不装作会分说话人、配置收进设置、Word 能看了、手机能用了

### 说话人：从"瞎猜"改成"不猜"
- 删掉按静音间隔轮换 `说话人一~六` 的假逻辑（`SILENCE_GAP_MS` / `autoSpeakerRef` / `lastFinalAt` / `SPEAKER_IDS`）
- 安卓端固定写 `speaker: 'unknown'`，文稿只按停顿分段，不再编号
- 详情页常驻说明「本机模型不分说话人，只按停顿分段」；实况头改「本机离线识别 · 不分说话人」
- 删掉 `（推测）` 后缀
- 桌面端 CAM++ 声纹路径不动

**能力边界**：本机 Paraformer 流式模型只做 ASR，不带说话人分离。真要声纹得另挂 CAM++ / 3D-Speaker 聚类模型，这一版没做，也没有伪装成支持。

### 课堂提纲：配置从录音页搬进「我」
- `AiOutline.tsx` 重写：未配置时只留一句说明 +「去设置里接模型」，无任何输入框
- `ProfilePage.tsx` 新增 `AiSettings`（服务器地址 / 模型名 / 密钥可切明文 / 保存），入口「我 → 课堂提纲模型」
- `config` 每次渲染现读 `loadAiConfig()`，设置改完切回立即可用
- 测试断言：录音页渲染结果不得含「服务器地址」「模型名」「127.0.0.1」

### Word 文档：白屏改成正常渲染
- `FormatReader.tsx` 的 docx 分支由 `docx-preview` 换为 `mammoth/mammoth.browser` 的 `convertToHtml`
- 新增 `.docx-html` 排版（h1–h4 / p / ul / ol / table / td / img，52rem，15px / 1.75）
- 空内容给明确提示，不再白屏装死
- 离线实测三份真实 docx：3817 / 4659 / 37223 字全部通过

### 真题社区：补「打开」，不再只有下载
- `materialFileName()`：无 `fileName` 时按标题 + kind 补后缀
- 新增 `onOpenMaterial`，`App.tsx` 实现 `openForeignFile()`：构造 `DocumentRecord` → 落库 → 选中 → 重载书架 → 提示「已加入书架」
- 主列表与收藏区均加「打开」按钮，仅存在 blob 时显示

### 移动端：新增 `Mobile.css`（最后加载，桌面端零影响）
- 阅读器 `position: fixed; inset: 0` 全屏，顶栏精简为返回 / 标题 / 完成，左侧竖排栏隐藏
- PDF 缩略图默认收起（`showThumbs` 按 `innerWidth > 760` 初始化），点按钮从底部升起横滑
- 顶部工具条压到 40px 一行；缩放按钮隐藏
- 底部工具条改悬浮药丸、单行横滑，工具键 42×42、色块 24×24；页码与粗细滑块收起
- 手机端隐藏左右翻页箭头（避免压字）
- 真题卡片按钮抬到 38–44px；设置输入框 44px / 16px

### 门禁
`tsc -b` 0 错误 · `vitest run` 54 测试全过 · `oxlint src` 0 error

---

## 0.8.15 — 补上缺失的 onnxruntime，手机识别引擎第一次真正启动

### 改了什么（安卓）
- APK 里补进 `lib/arm64-v8a/libonnxruntime.so`（onnxruntime-android 1.17.1，16,035,920 字节）
- 出包脚本新增闸门：`libapp_lib.so` / `libsherpa-onnx-jni.so` / `libonnxruntime.so` 三个必须都在 APK 里且 STORED，缺一个直接中断出包
- `build.gradle.kts` 在 sherpa 依赖处写明这个 `.so` 不能省

### 根因
`sherpa-onnx.aar` 里的 `libsherpa-onnx-jni.so` 是**动态链接** onnxruntime 的（`DT_NEEDED` 里有 `libonnxruntime.so`），
而这个 AAR 本身不带这个库。出包脚本每次 `Remove-Item jniLibs -Recurse` 后只重建了 `libapp_lib.so`，
所以 0.8.5 引入本机识别以来，`libonnxruntime.so` 从来没进过 APK。

真机 logcat（一加 13 / Android 17 / arm64-v8a）：

```
nativeloader: Load .../libsherpa-onnx-jni.so : dlopen failed:
  library "libonnxruntime.so" not found: needed by .../libsherpa-onnx-jni.so
Rejecting re-init on previously-failed class com.k2fsa.sherpa.onnx.OnlineRecognizer:
  java.lang.UnsatisfiedLinkError
  at System.loadLibrary → OnlineRecognizer.<clinit> → LocalAsr.c()
AudioRecord: set(): inputSource 6, sampleRate 16000, frameCount 32000
```

采集正常、引擎必死，界面于是恒为「本机识别没起来，这轮只存录音」。
0.8.14 修的线程模型和 tokens 压缩是必要但不充分——引擎压根没加载过。

### 真机验证（0.8.15）
覆盖安装后进录音页，徽标变「本机离线识别」；用电脑 TTS 对着手机念三句，
文稿出字、断句正确、带说话人推测和时间戳，第三句「这个功能终于可以用了。」一字不差；录音正常落盘（00:33，7 条记录）。

## 0.8.14 — 手机点开始就录音，不再先干等模型

### 改了什么（安卓）
- 点「开始」麦克风立刻开、音频立刻录；模型加载挪到解码线程，加载完再从队列里补识别，开头一个字不丢
- 采集和解码拆成两条线程：解码慢只会让字晚出，不会再把音频冲掉
- 进录音页就预加载模型（`warmup`），到点开始时多半已经就绪
- 采集缓冲 400ms → 2s；解码线程数按核数给（八核四线程）
- `tokens.txt` 在包里不再压缩（和 onnx 一样 STORED）
- 界面如实显示「本机识别加载中 · 正在录音」，不再写「系统识别」

### 根因
`LocalAsr.runSession` 先 `ensureRecognizer()` 再开 `AudioRecord`：模型 237MB，手机上首次要好几秒到十几秒，
这段时间既没录到音频也没识别；之后解码和采集挤在同一条线程，手机慢一点 `AudioRecord` 缓冲就溢出。
用户看到的就是：点了开始、对着手机说话、一个字不出、录音还缺开头。

## 0.8.13 — 雨课堂连接状态机

- 新增 `src/services/yuketang.ts` 与 `src/lib/yuketangState.ts`，端口/端点/错误类型收口，轮询不再把 connecting 打回 disconnected
- Rust 新增 `rain_connector_alive` / `rain_connector_restart`，引擎离线时按钮变「启动雨课堂引擎」
- 详见 `D:\资料哭\测试问题记录.md` 0.8.13 段

## 0.8.12 — 侧边栏不再单独换一套

### 改了什么
- 删掉资料库页专属的侧边栏覆盖：那条规则会在点进资料库时藏掉分组标题和「我的书架」
- 顺带删掉「工作空间」这个分组标题，品牌下面直接就是导航
- 九个页面现在共用同一套侧边栏，点哪儿都一样

### 根因
`ReferenceRefresh.css` 里有一条 `.page-documents .nav-caption, .page-documents .shelf-caption, .page-documents .shelf-nav { display: none; }`，
外加改背景、改品牌行间距、改导航项高度四条，专门只对资料库页生效。

## 0.8.11 — 长江雨课堂的等待

### 改了什么
- 雨课堂整条链路换成四步确定性进度：连接账号 → 读取课堂 → 筛选课件 → 下载入库，做完一步打一个勾
- 新进度线走快起慢收的缓动（GitHub 那条顶栏的手感），不是匀速爬
- 批量下载能看见真实字节：`已完成 3 / 12 份 · 某课件 2.4 MB`，靠流式读取累加
- 秒表 + 卡过 25 秒给一句安抚，不再让人以为死机
- 三处无限转圈删掉

### 为什么
无限转圈在长任务里最伤人。已知阶段就该给确定性进度，未知时才用转圈。

## 0.8.10 — 加载动画

### 新增
- 统一加载组件 `Loading`：ring（双环错相缩放，呼吸感）/ dots（三点波浪）/ book（书页翻动），纯 CSS、零依赖、跟随 currentColor
- 三档尺寸 sm / md / lg，带 `prefers-reduced-motion` 降级

### 接入
- PDF 打开：字符 `⌁` 硬旋转 → 书页翻动
- 导入进度、扫码筛选课件、AI 提纲生成、幻灯片渲染：统一成 ring / dots
- 社区「加载更多」：按钮内三点
- 书单页：补骨架屏

### 清理
- 删掉 4 处重复的 `rotate(360deg)` 关键帧（page-turn / ai-spin / import-spin / spin）

## 0.8.9 — 前端体验收口

### 字体
- 内嵌 MiSans（Regular / Medium，112 个 woff2 切片共 3.7MB），Windows 与安卓不再回退到微软雅黑
- 字体栈收口到 `theme.css` 唯一真源，删掉 App / LibraryRefresh / ReferenceRefresh 三处抢 `:root` 的声明

### 视觉
- 字号下限提到 12px，全站 117 处过小字号统一抬升
- 圆角收敛到 6 / 10 / 16 / 22 四档，138 处越界值归一
- 删掉把胶囊按钮压回 6px 的四条 `!important`
- 主按钮 44px，侧栏导航项 37px → 44px（对齐 `--wr-tap`）

### 加载
- 新增 `Skeleton` 骨架屏（grid / list / post / text 四种），CSS 延迟 120ms 出现，快接口不闪
- 首页启动接骨架，并加 1.2 秒兜底：本地库打不开也不会一直转圈
- 社区动态接骨架，不再先闪一下「还没有动态」

### 工具
- 新增 `scripts/loop/ux-audit.mjs`：7 项硬指标审计，支持 `--fix` 自动修字号与圆角
- `npm run audit:ux` / `npm run audit:ux:fix`
## 0.8.8 — 2026-12-04

你截图里指出的 6 条界面毛病，逐条修完了。这一版只动界面与容错，不改数据格式，可以直接覆盖装。

- **点「资料库」侧边栏不再变窄**（B06）：`ReferenceRefresh.css` 里有一条只对资料库页生效的 `width: 188px`，其他页是 224/228px，所以一切页整块内容就左移。现在删掉这条覆盖，跟随全局宽度。
- **筛选条右侧的上下箭头没了**（B02/B05）：`.reference-category-tabs` 只写了 `overflow-x: auto`，浏览器把另一轴也当成 auto，容器高度差 1px 就长出竖向滚动条（Windows 上显示成上下箭头）。补 `overflow-y: hidden`。
- **封面不再被切断**（B03/B04）：`.real-document-cover` 原来是 `object-fit: cover`，A4 竖版首页塞进 0.69 比例容器必然左右裁掉，「物 理」只剩一半、底部课程信息挤在一起。改成 `contain` + 白底，首页完整显示。
- **录音记录不再像输入框**（B01）：`.recorder-item` 继承了卡片的 1px 边框和圆角，跟外层容器重复。改成列表行 + 分隔线。
- **React 只打一份**：`vite.config.ts` 加 `resolve.dedupe: ['react','react-dom']`，防第三方包（pdf.js 等）带进第二份 React 导致 hooks 报错。
- **重模块不再整页白屏**：新增 `ErrorBoundary.tsx`，「课堂录音」和「PDF 阅读器」各包一层。崩了只坏那一块，显示「加载失败 + 重试 / 刷新页面」卡片。
- **浏览器原生实时转写（实验，未接主界面）**：新增 `src/useSpeechRecognition.ts` + `src/SpeechCapture.tsx`。不支持的环境（iOS Safari / 安卓 WebView / 打包后的 WebView2）只显示提示、不渲染按钮、不崩溃。注意 Chrome 这条链路需要联网，离线请用本机 sherpa-onnx 引擎。
- 门禁：`tsc` 0 错误、`oxlint` 0 error、单测 38 → 44 条全过、`vite build` 通过、UX 巡检文案违规 0 / 视觉红线 0。

## 0.8.7 — 2026-12-03

一次「把查出来的毛病集中修掉」的版本，14 条里修了 12 条，剩 2 条在服务端。

- **笔记不再互相覆盖**（A01）：新建笔记原来用的是空 id，所有新笔记都写进同一条记录、后一条盖掉前一条；现在没有 id 才生成。
- **双页 / 连续滚动撤销删对页**（A02）：原来撤销永远按左页取记录，右页写的字撤不掉、反而删掉左页最后一笔；现在按最后落笔的那一页删。
- **录音保存失败不再卡死**（A03）：保存出错时界面停在「正在保存」且无法重试；现在会提示失败并给「重试保存」，录音先留在内存里等重试。
- **标记读完后书架进度不再退回 0**（A08）：回写书架时用旧记录覆盖了刚更新的进度；现在先取最新记录再改，进度与书架互不打架。
- **改过的文稿能搜到新内容**（A09）：录音详情里改字只存了整段文本，提纲仍按改前的行生成；现在按时间戳重新切句，改完立刻生效。
- **「我的投稿」能打开附件**（A10）：原来只有标题和状态；现在有文件的按钮直接下载/打开，网盘链接点开原页。
- **书单页签切换后收藏心还在**（A13）：切到「公开书单」后收藏集合被清空，心形显示未收藏；现在登录就查收藏。
- **退出登录后社区残留内容清空**（A05）：管理员看过的隐藏帖不再留在屏幕上（可见性本身由服务端规则决定，见下）。
- **手机批注按钮够大了**（A11）：批注工具 40×40、色块 26×26，触屏点得中。
- **语音服务遇坏请求回 400 不再 500**（A14）：请求体非数字长度、非 UTF-8、非法 JSON、超 8MB 都回 400 并写明原因。
- **重新登录不再被慢抓取卡住**（A06）：雨课堂连接器以前在持锁状态下发网络请求，登录失效点重登会等一次刷新结束；现在计算不持锁，清缓存只抬缓存代号，旧结果不会写回。
- **恶意网页不能再悄悄注销登录**（A07）：本机连接器的写接口只接受资料哭自己的页面，其它来源一律 403。
- 连接器单测 26 → 40 条，前端 34 → 38 条；`tsc` / `oxlint` / `vitest` / `vite build` / UX 巡检全绿。
- **两条没修（服务端）**：A04 隐藏帖的评论仍能被看到、A12 管理员没有删除他人评论的入口，都在 Supabase 的行级权限和策略里，客户端改不了。

## 0.8.6 — 2026-12-02

录完课终于能直接看提纲要点了，不用再从头读逐字稿。

- **课堂提纲（AI 学习第一块）**：录音详情里点「生成提纲」，文稿交给任意 OpenAI 兼容模型（LM Studio / Ollama / 云端都行），拿回分节要点。要点右侧是时间戳按钮，点一下跳回原话。行号引用越界会被丢掉，模型只依据文稿作答，不许编。
- 模型地址 / 模型名 / 密钥只存本机（`localStorage`），没配模型时这块就是空面板，不影响录音与阅读。
- 一次最多送 400 行，超出截断并在提示词里写明。
- 新增 `src/lib/aiNotes.ts`（提示词、请求、解析、导出）与 `src/AiOutline.tsx`；测试从 23 条加到 34 条，含一条真起本地 HTTP 服务的链路测试。
- 这是源码版本：还没出安装包，也还没填真模型点过界面。

## 0.8.5 — 2026-12-02

两件事：手机录音真的能用；空状态文案改回人话。

- **安卓录音不再依赖系统语音服务**（这是 0.8.4 及之前手机版录音等于废掉的根因）：
  - 旧实现走系统 `SpeechRecognizer`，国产 ROM 没有 Google 语音服务时 `isRecognitionAvailable()` 直接 false，界面只显示「无系统语音服务」，既不转写也录不到音
  - 新增 `LocalAsr.kt`：把桌面版同一套 sherpa-onnx 流式 paraformer 模型（`encoder.int8.onnx` / `decoder.int8.onnx` / `tokens.txt`）打进 APK `assets/asr`，自己开 `AudioRecord` 采 16k 单声道 PCM，一路喂识别、一路用 `MediaCodec` 编成 AAC/m4a，麦克风只有一个占用者，不会再出现「被其他应用占用」
  - 停止时把最后半句定稿再封音频文件，通过 `audio` 事件把路径交给前端，前端按 512KB 分块取回拼成 Blob 落库（`readNativeAudio`），取完删掉原生那份
  - 支持真正的暂停 / 继续（系统识别只能停了再开）；模型缺失时才退回系统 `SpeechRecognizer`
  - 代价：APK 从 23MB 变成约 250MB（模型 226MB）。换来的是不联网、不挑 ROM、和桌面版同一套模型
- **空状态文案改回人话**：0.8.4 把每个空状态都写成「状态 + 一句收益广告」（「整节课录下来自动成文，复习时搜一句就能找到原话」「删掉的资料会先留在这里，随时能恢复」「电子书、讲义和图片收在一处，读到哪都记得」），这是广告不是界面。本轮全部删掉第二行，只留一句状态：`还没有录音` / `最近删除是空的` / `书架还没有书` / `还没有笔记` / `还没有错题` / `还没有书单` …
- **巡检规则本身改掉**（广告腔就是旧规则逼出来的）：`ux-patrol.mjs` 原来要求空状态必须两行、第二行 ≥8 字，现在改成「只说状态、单句 ≤16 字」，并新增营销腔黑名单（考前只 / 一次找齐 / 收在一处 / 随时能恢复 / 省去 / 一键 …），正文、提示、报错里出现即判违规
- 报错与提示同步收短：「需要麦克风权限」「没听到声音」「本机识别没起来，这轮只存录音」，不再写「桌面版可离线实时转写」这种跨端推销

## 0.8.4 — 2026-12-02

UX 自动化巡检：按六条设计红线把全项目文案与布局扫了一遍并逐条修掉，新增 `ux` 门禁（列入出包红线）。

- **删掉假入口**：侧栏「个人资料库 / 本地工作区」是个没有任何 `onClick` 的空按钮（照着工作区切换器的样子画的，但这个 App 没有账号也没有云端，根本没有第二个库可切）。本轮直接删除，相关 CSS 与手检脚本一并清掉，不再留只有 UI 没实现的控件
- **文案红线**（`scripts/loop/ux-patrol.mjs`，逐字符解析 JSX，区分正文 / 按钮 / 提示属性）：
  - 正文里的操作指令清零：「Windows 设置 → 系统 → 声音 → 输入」「请重新打开应用」「点击给这个说话人改名」「在资料上点删除」等 8 条麦克风报错与多处提示，改成「限制 + 收益」两句话，动作只留在按钮上
  - 空状态全部两行：第一行状态、第二行用户收益。覆盖书架 / 资料库 / 课程 / 笔记 / 本页笔记 / 最近删除 / 书单 / 真题 / 收藏 / 错题 / 录音 / 雨课堂课件 / 侧栏书架
  - 机器视角与自证文案清零：「社区服务尚未接入」「当前版本没有反馈通道」「内置示例题（非 AI 生成）」「演示版」「引擎实例 … pid …」「占着端口的孤儿进程」等
- **布局红线**（`scripts/loop/ux-layout.mjs`，真 Chrome 430×932，注入 34px 安全区实测）：
  - `--safe-bottom` 以前写死 `0px`，带 home indicator 的机型上底部导航会紧贴屏幕底边；改成 `env(safe-area-inset-bottom)`，`--safe-top` 改成 `max(30px, env(...))`
  - 底部四个入口触控区 105×47（≥44），图标与文字间距 2px → 4px
- **视觉与动效红线**（`scripts/loop/ux-style.mjs` + `src/UxMotion.css`）：粗黑边框扫描 0 命中；换页同组滑动 / 跨组淡入淡出；录音文稿 blur→清晰的水墨渐显、相邻句错开 40ms；计时计数等宽数字；拖拽态 `transition: none`、点赞收藏用 overshoot 曲线回弹；`prefers-reduced-motion` 下全部关掉
- **雨课堂连接器打包后必崩（本轮真机启动抓到）**：`start_owner_watchdog` 里只写了 `from ctypes import wintypes`，没有 `import ctypes`，下一行 `ctypes.windll` 直接 `NameError`，整个连接器起不来（弹窗 "Failed to execute script 'yuketang_connector'"）。单元测试原来没覆盖这条路径，所以一直是绿的。已补 `import ctypes`，并加了 `OwnerWatchdogTests` 用本进程 pid 真跑一遍 Windows 分支（Python 单测 25 → 26 条）
- **侧栏空书架文案排版**：新加的两行空状态在侧栏里挤成一行（`还没有书架按课程分好…`），补 `display: block` 与行距
- 门禁 R66：`unit / typecheck / lint / web / visual / spec / ux / formats / recorder / recorder-e2e / pdf-reader / patrol / mobile-ui` **13/13 全绿**（录音端到端 19/19、PDF 8/8、手机与桌面巡检 0 错误）

## 0.8.3 — 2026-12-02

全项目质量审计 + 自主迭代修复。审计清单与每一项的证据见 `docs/20-全项目质量审计清单.md`。

- **录音转文字（P0）重做并真机验证**：以前 0.8.2 及之前的时间戳全是 00:00（前端把录音时间轴除了两次 16000）、保存后播放器 0:00/0:00（没给播放器音频地址）、主程序退出后语音引擎残留占着端口（下次启动引擎起不来）、录音界面头部重叠。现在：
  - 真应用端到端门禁 `recorder-e2e` 19/19 通过：真 sidecar + 真模型 + 中文合成语音，字错率 0%（整句）、第一句 9 秒内定稿、暂停计时停住、继续后第二句完整接到、第三句说到一半按结束也能把半句落下来、时间戳 00:00 / 00:13 / 00:24 单调递增、点时间戳跳到 13.7s、音频 mp4 已保存且播放器读到时长、强杀后引擎 15 秒内全部自退、重启后录音记录还在、页面只访问本机、控制台 0 错误
  - sidecar：主程序看护（主程序一死引擎自退）、实例号、`/asr/flush`（按暂停/结束时把嘴里的半句立刻定稿）、逐句句首时间戳（能量判句首 + 最小值噪声底 + 兜底）、说话人自动聚类（**实验性**：合成语音上不可分，真人效果待验证）
  - 前端：去掉把低音量语音当噪声丢掉的 `gateNoise`；引擎没就绪时音频照录、就绪后接着转写；mp4a 容器（WebView2 读得到时长）；每 20 秒落草稿，异常退出后可恢复；说话人标签点击可改名
- **PDF 阅读器**：双页 / 连续滚动以前只是换了个 class 名（页面纹丝不动），现在真的实现（双页各自带批注层；连续滚动滚到附近才渲染、滚远卸掉，不攒内存）；记住上次读到的页码 / 布局 / 缩放；输入框里敲空格不再翻页。新门禁 `pdf-reader` 8/8
- **文案如实**：真题社区去掉「24 小时审核 / 稿费提现 / 运营补标」、刷题去掉「AI 变式题」、笔记去掉「自动保存」——这些功能都没有，统一改成「只存本机 / 社区服务尚未接入」
- **资料库**：搜索框现在真的会过滤笔记（以前只过滤资料名）；删笔记先确认；导入选择器补全 csv / json / yaml / webp / gif / xlsx / epub 等阅读器能读的格式；阅读页 blob 地址不再每次渲染泄漏
- **安卓**：不再一打开 App 就索要麦克风权限（点开始录音才申请）；系统语音识别优先离线；录音页文案如实（系统识别可能需联网、音频默认不留存）
  - 上一轮改权限时机时在嵌套类里写了 `this@MainActivity`（Kotlin 嵌套类拿不到外部实例标签），**整个安卓工程编不过**——本轮出包时抓到并修掉；APK 版本号现在由构建脚本按 `tauri.conf.json` 强制写入并校验（以前绕过 tauri CLI 直接 gradle，APK 会显示旧版本号）；关掉 Kotlin 增量编译（镜像在 D 盘、tauri 插件源码在 C 盘 cargo registry，增量缓存算相对路径必崩）
- **录音重采样兜底是个静音 bug**（单元测试抓出来的）：设备给不出 16k 采样率时走的降采样路径，把 -1..1 的浮点直接 `Math.round` 成 0/±1，等于送给引擎一片静音。现在正确映射到 int16；单测 `resampleTo16k` 48k→16k 钉死
- **测试体系进门禁**：新增 `unit` 门禁（vitest 23 条前端纯逻辑 + Python 连接器 25 条 unittest，秒级），列入出包红线；`npm run test:unit`。覆盖：PCM 转换 / 重采样 / sidecar 请求体 / MIME 嗅探 / 导入过滤器 / 本地存储工具 / PCM 解码 / 会话时间轴 / 噪声底 / 句首兜底 / 说话人兜底
- **构建脚本修复**：`connector:build` 以前裸调 PATH 上的 `python`，本机 PATH 上那个没有 PyInstaller，`npm run bundle` 第一步就挂；现在 `scripts/build-connector.mjs` 自动选带 PyInstaller + requests 的解释器
- 门禁新增 `unit`、`recorder-e2e`、`pdf-reader`，均列入出包红线；构建带源码指纹（`/health` 回报 build / source）
- 应用名「资料哭 0.8.3」

## 0.8.2 — 2026-12-01

- **自动巡检找出来的两个真问题，已修**：
  - 阅读页点「移入最近删除」以前直接删掉，连确认都没有，手滑就进回收站；现在先弹确认框，说清「可在「我 → 最近删除」恢复」
  - 写完笔记在阅读页侧栏永远显示「还没有笔记」——侧栏是写死的空态，根本没读笔记数据；现在按当前资料列出真实笔记
- **新增巡检门禁 `patrol`**：真 Chrome 从导入 → 打开 → 收藏 → 删除 → 回收站恢复 → 写笔记 → 新建书架 → 视图切换 → 四个入口 → 录音，手机 430 和桌面 1440 两套视口各走一遍，任何报错/乱码/白屏/控件缺失都直接判红，红了不许出包
- 应用名「资料哭 0.8.2」

## 0.8.1 — 2026-12-01

- **修「导入照片显示一屏乱码」**：类型判定改成「扩展名 → 文件头嗅探 → 最后才看系统声明」。安卓相册/文件管理器常把照片报成 octet-stream，以前就落进文本分支被当二进制打印；现在 PNG/JPEG/GIF/WEBP/BMP/TIFF/HEIC/AVIF 一律按图片渲染，HEIC 这类浏览器解不了的给明确提示 + 其他应用打开，不再出乱码
- 封面缩略图同步修：只按 MIME 判定会丢掉照片的封面，改成「名字或类型任一说是图就当图」
- **手机录音真的能用了**：安卓 WebView 之前没有 `onPermissionRequest`，网页根本拿不到麦克风，报的却是「被其他应用占用」。现在原生放行麦克风、启动时申请录音权限，并把「没授权 / 没麦克风 / 真被占用」分开提示，用户照着设置就能解决
- 录音页那句「系统语音引擎占用麦克风」其实是正常状态，文案改成「正在用系统语音引擎实时转写」
- **Loop 补上硬约束**：新增 `docs/LOOP.md`，写明 gather → act → verify → repeat 五阶段、四条停止条件（目标达成 / 迭代上限 / 预算 / 无进展）和出包红线——`typecheck / web / spec / formats / recorder / mobile-ui` 任一没绿，脚本直接判定「不许出包」
- **新增两条自动门禁**：`formats`（真 Chrome 塞真文件，照片必须解码成图、不许出现二进制文本）和 `recorder`（假麦克风点一遍，计时必须真的走、不许出现「占用」字样）
- 应用名「资料哭 0.8.1」

## 0.8.0 — 2026-12-01

- **录音页重做**：开始前先选场景——语音速记（最长 2 小时）/ 多人会议 / 课堂录音 / 手机内录（最长 5 小时），选中的场景决定录音标题和说话人切分灵敏度，会记住上次选择
- **录音中整屏就是转写**：顶部只留状态 + 场景标签 + 开始时间 + 大计时；中间转写流占满整屏、新句子上屏自动滚到底；底部只有「标记 / 大暂停 / 结束」三个控件，不再被录音记录、说话人校准、图片转文字这些面板挤在下面
- **自动区分说话人**：手机版没有声纹模型，改为按停顿切分——两句之间停顿超过阈值（多人会议 1.2 秒、课堂 1.5 秒、速记/内录 2.5 秒）就换下一个说话人，说话人一 → 二 → 三 → 一 循环；转写流里每句带说话人小标签和左侧细线，保存的文稿格式为「[00:12] 说话人一：内容」
- 说话人校准、图片转文字、重点知识点面板从手机版移除（校准依赖桌面端声纹引擎，手机上一直是摆设）；桌面端仍保留本地声纹识别
- 录音中「系统语音引擎占用麦克风」是正常路径，不再单独显示一行灰色提示
- 应用名「资料哭 0.8.0」

## 0.7.8 — 2026-12-01

- **根因修复**：此前 0.7.3–0.7.7 的 APK 里 .so 内嵌的前端一直是镜像目录里凌晨 3 点的旧 dist，所以装了新版打开仍是 0.7.2 界面、更新日志仍写 0.6；现在 cargo build 之前把源码最新 dist 同步进镜像
- **出包门禁新增硬校验**：.so 里必须按字节包含 dist/index.html 原文和主入口 JS 文件名，不一致直接禁止出包——这类"装了等于没装"以后进不了包
- 应用名「资料哭 0.7.8」；首启弹版本自检（界面版本 / 安装包版本 / 包名）
## 0.7.7 — 2026-12-01

- 应用名改为「资料哭 0.7.7」：桌面图标直接区分新旧版，避免点错旧图标
- 每次换版本首次启动弹「版本自检」：并排显示界面版本、安装包版本、包名；不一致标红并可一键清缓存重启
- 原生在版本变化时再清一次 WebView 缓存并重载，防止首次加载抢在缓存设置生效前
## 0.7.6 — 2026-12-01

- 修「装完 0.7.5 打开还是 0.7.2」：安卓 WebView 会缓存旧的 index.html，覆盖安装后界面仍读旧包；启动时改为禁用资源缓存 + 清一次缓存
- 「我」页新增安装包自检行：界面版本 / 安装包版本 / 包名，一致才算通过；不一致会标红并给「清除旧缓存并重启界面」按钮
- 原生新增 BuildInfo 诊断桥：读取真实 versionName、versionCode、安装时间，避免只看界面猜版本
## 0.7.5 — 2026-12-01

- 修「麦克风被占用」误报：安卓端系统语音引擎本身占着麦克风，之前同时再开 MediaRecorder 必然失败；现在转写优先，有原生识别时不再重复抢麦，提示改为「保存转写文稿」
- 语音引擎每次会话重建实例，报 audio/busy 错误时先彻底释放再续，避免上一次录音把麦克风卡住
- stop / cancel 后延迟销毁 recognizer，下一次开始录音不会再立刻撞上占用
- 0.7.4 已修的四项继续生效：4 入口导航、手机安全区、更新日志读 package.json、版本单源
## 0.7.4 — 2026-12-01

- 修「更新日志写 0.6」：删掉写死的 `APP_VERSION`，页面与更新弹窗统一读 `package.json`
- 底部导航从 6 个收敛到 4 个（书架 / 真题 / 录音 / 我）：资料库回到首页入口，刷题改到真题页头部
- 手机安全区真正落地：安卓把状态栏与挖孔区高度传给前端 `--safe-top`，首页、录音、阅读器、侧栏全部下移；底部手势条同步让位
- 手机端内容顶格与前置摄像头遮挡问题修复，首页首个控件距顶 ≥34px（门禁实测 49px）
- Loop 新增 `spec` 门禁：版本号 / 更新日志 / 4 入口 / 默认落地页 / 安全区一次校验，缺一项直接红

所有版本按 `package.json` 的 version 出包；每次构建 versionCode 必须 +1。

## 0.7.3 — 2026-12-01

- 界面换成微信读书风：纯白底、单一强调蓝 `#2E7BE9`、hairline 分隔、三列 3:4 封面，取消渐变与卡片投影
- 底部导航收敛为 4 个入口：书架 / 真题 / 录音 / 我；资料库、刷题、社区改为页内入口，不再挤 6 个 tab
- 手机端安全区：状态栏与挖孔区高度由安卓原生传入 `--safe-top`，内容不再顶到前置摄像头下；底部手势条同步留白
- 更新日志与「我」页版本号改为读取 `package.json`，不再出现页面写死 0.6.0 的情况
- 书架改成文件夹式叠纸封面，替换原来的彩色色块与假书条
- 修掉 3 处测试脚本自身的假失败（阅读器流程顺序、分类入口定位、真题下载旧文案）

## 0.7.2 — 2026-11-29

- 手机端全量 UI 测试第一轮：错题本刷新为空、点赞不可取消、笔记空态按钮语义错位、录音计时不归零等 15 项修复
- 安卓语音桥 `NativeAsr` 落地：本机录音 + 实时转写 + 时间点标记；音频与文稿只存本机

## 0.7.1 — 2026-11-20

- 新增 Loop 自动化闭环框架（typecheck / lint / web / mobile-ui / android / device 门禁 + 问题台账）

## 0.7.0 — 2026-11-12

- 首个可安装的安卓 debug 包；书架、阅读器、真题社区、刷题、课堂录音五大模块打通








