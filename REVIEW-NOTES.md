# 代码审查说明（给 Claude）

本仓库是资料哭 Android 端 Personal Agent 链路在 2026-12-26 的完整代码快照（版本 **4.4.29**，含 4.4.15–4.4.29 修复）。网关令牌/旧 API Key/签名口令均已替换为 REDACTED_FOR_REVIEW。

## 链路
手机(OkHttp / HttpURLConnection) → 家里 Windows 电脑网关（7777）→ Basalt 引擎（18080）→ Qwen4-35B-A3B，单 slot，冷启动 28–33 秒。

三个入口（同一网关，局域网地址构建期可配 `VITE_ZLK_GATEWAY_LAN`，缺省如下）：
- 公网 https://aijiayouzhan.com（cloudflared 到 127.0.0.1:7777）
- 局域网 http://192.168.1.101:7777
- 本机 http://127.0.0.1:7777（手机上的 127.0.0.1 是手机自己）

## 重点文件
- src/lib/agent/agentLoop.ts
- src/lib/agent/modelClient.ts
- src/lib/agent/agentError.ts（4.4.25：结构化错误）
- src/lib/agent/localGateway.ts（网关入口表 / 令牌常量，已脱敏）
- src/lib/agent/tools.ts（4.4.26：按意图裁工具 TOOL_INTENT_GROUPS / openAiToolSpecsForText）
- src/lib/agent/turnRecovery.ts、src/lib/agent/sseChat.ts
- src/lib/agent/gatewayPair.ts（4.4.27：设备配对，8 位配对码换令牌）
- src/lib/classAi.ts
- src/lib/floatingBall.ts
- src/FloatingBallWindow.tsx（4.4.26：失败气泡「重新取结果」按钮）
- src-tauri/gen/android/app/src/main/java/com/ziliaoku/app/AiBridge.kt
- src-tauri/gen/android/app/src/main/java/com/ziliaoku/app/gateway/GatewayTransport.kt（4.4.25：唯一传输层）
- src-tauri/gen/android/app/src/main/java/com/ziliaoku/app/floating/FloatingBallLogic.kt
- src-tauri/gen/android/app/src/main/java/com/ziliaoku/app/floating/FloatingBallService.kt（4.4.26：原生卡停止入口；4.4.29：16ms 逐字流式节拍器 streamTickRunnable / paintStreamDraft，只改草稿那一条 TextView）

## 实测症状
- 同 WiFi 下发一句话：电脑端存档 status=done、elapsed=1.77s；手机端同时显示「还在等电脑上的模型回话… 已等 75 秒」，没出字。
- 反复出现「这一轮没能完成：没连上，稍后再试。」，几乎每轮都要重试。
- 已排除：模型慢、网关不通、Key 错。

## 请回答
1. 发现了哪些问题（具体到文件/函数/行）
2. 有哪些优化方向
3. 现在的问题是什么（当前架构最致命的）
4. 潜在的问题是什么（现在没爆但迟早会爆）
5. 为什么测试时会这么难用（从用户体感倒推技术原因）

每条给代码证据 + 可落地改法 + 验收标准，按优先级排序。

## 4.4.18 新增：全链路追踪（审查时请顺带判断这套打点够不够定位问题）

每次模型调用一个 callId（`src/lib/agent/zlkTrace.ts` 的 `newCallId`，安卓端 `FloatingBallLogic.newCallId` 同规则），日志 tag 统一 `ZlkTrace`，阶段顺序：

| 阶段 | 打点位置 | 记录什么 |
| --- | --- | --- |
| ui-send | FloatingBallWindow.send | 提问字数、历史条数、是否云端 |
| entry | classAi.callRawChatCompletion | host、是否本机网关、stream、tools 数量、turnId |
| post | classAi / AiBridge.sendRequest / FloatingBallService.requestChatOnce | body 字节、连接/读超时 |
| native-recv | AiBridge.request | token、turnId、body 字节 |
| entry（每个候选） | AiBridge / Service 换路循环 | 入口名 + 完整 base 地址 |
| headers | 同上 | HTTP 码、content-type、距发出毫秒 |
| first-chunk | 同上 | 首块距发出毫秒 |
| done-marker | SSE 读到 `[DONE]` | 块数、耗时 |
| stream-end | 流读完 | 块数、是否见到 DONE、总耗时 |
| js-callback / js-recv | classAi 的 `__zlkAiCallback`/`__zlkAiChunk` | 错误标记、字节数、增量条数 |
| render-first / render-done | FloatingBallWindow、FloatingBallService | 首帧字数、整轮 stopReason/steps/总毫秒 |
| step | agentLoop | 每步 callId、toolCalls 数量 |
| error | 全部 catch | 异常类型、message、HTTP 码 |

问题定位方法：`adb logcat -s ZlkTrace:V` 抓一轮，按 callId 排序，看时间断在哪个阶段之间。

已知未打点：原生卡片的「首帧上屏」只到 stream-end 后一次 render-done，没有逐帧记录；网关 `E:\LocalModels\_panel\controller.py` 不在本仓库。
## 4.4.19–4.4.21 已改并真机验收（审查时请判断这些修法是否根治，还是只是绕）

| 版本 | 改动 | 真机证据 |
| --- | --- | --- |
| 4.4.19 | 等响应头 20s 封顶（AiBridge / FloatingBallService / FloatingBallLogic 三处）；拿到头后 readTimeout 恢复 120s | 冷启动 headers 2.5–5.7s，first-chunk 36s 不被误杀 |
| 4.4.20 | SSE 读到 `[DONE]` 即收尾不再等 EOF；保活 `: zlk-wait` 按「无进展」计数 | 长回答 53 chunks、106s、done=true |
| 4.4.21 | 入口顺序改 局域网 → 公网 → 回环；停止/发送/清空按钮补 stopPropagation；取消后原生循环立即 break 不再试下一入口 | 点停止：`stop-tap` → `cancel token=1` → 原生 `cancelled user-stop` → 界面「已停止。」；取消后无多余入口重试 |
| 网关侧（不在本仓库） | 加载期每 2s 发 `: zlk-wait`；客户端断开立即关上游（`CLIENT ABORT`）；面板重启同模型接管不重载 | 客户端断开后 7s 记 CLIENT ABORT，下一问 first-content 1064ms |

仍存在、请重点判断的疑点：
1. 公网隧道在模型加载期会把请求排队（实测请求迟到 125 秒才到网关），这是改成局域网优先的原因；但出门只有公网时，这个排队是否还有更稳的绕法？
2. 取消发生在「已拿到响应头、未出字」时，本轮已加 break；但 WebView 侧 `signal.aborted` 与原生 token 是两套状态，是否应合并成一条取消链？
3. 原生悬浮卡（FloatingBallService）没有用户取消入口，是否必须补？
4. 上下文每次带 21 条历史 + 25 个 tools（约 15KB），冷启动 prefill 8s；是否该做历史裁剪/工具按需下发？

## 4.4.22–4.4.26 已改（对上表疑点的回应；审查时请判断是否根治）

| 版本 | 改动 | 对应问题 |
| --- | --- | --- |
| 4.4.22 | 换入口只在「连接阶段失败（请求肯定没送到）」才重发；失败后凭 turnId 去 `/agent/turn/<id>` 自动取回已算完的结果；停止链路改原生 token | 重复 POST 占单 slot、回包丢了要重问 |
| 4.4.23 | 去掉发消息前探活，配置入口直发（原生候选 局域网 → 公网，仅连接失败才换）；agentLoop 阶段提示；停后旧增量不串新气泡 | 同 Wi-Fi 却锁死公网 |
| 4.4.24 | Android 17 根因：`ACCESS_LOCAL_NETWORK` 运行时权限，启动时弹授权框 | 局域网 1.5s 超时被系统拦 |
| 4.4.25 | ① 网关令牌体系：tokens.json 每令牌 rpm/enabled 热重载，模型接口只认令牌，旧 Key 只留面板并吊销，401 结构化 `error.code`，429+`Retry-After`；客户端令牌构建期注入（不入库，已脱敏）② 结构化错误 `agentError.ts`（kind/http/entry/phase/delivered/retryable）+ 气泡 status/source/errorKind/turnId + 原生 `__zlkAiError` ③ `GatewayTransport.kt` 唯一传输层（AiBridge 与 FloatingBallService 共用）④ callId 幂等+取消：`X-Zlk-Call`、`calls/<id>.json`（done 回放 `zlk_replay`、running 409 `call_running`、cancelled 409 `call_cancelled`、error 502 `call_failed`）、`GET /agent/call/<id>`、`POST /agent/cancel/<callId>` ⑤ systemPrompt 日期改本地（原 UTC 差一天） | 上轮审查 P1-7/P1-8/P2 合并/幂等取消 |
| 4.4.26 | ① 失败气泡「重新取结果」按钮（`retryTurnResult`：done 换答案并补历史 / error / incomplete / pending / missing 各有提示）② 原生悬浮卡停止入口：发送键蓝↑↔红■，点了断连 + `POST /agent/cancel/<callId>`，`cardTurnSeq` 丢弃迟到回包 ③ 按意图裁工具：`TOOL_INTENT_GROUPS` 8 组，`openAiToolSpecsForText(userText)`，没命中回全量 25 个 ④ 去写死 IP：`VITE_ZLK_GATEWAY_LAN` / `BuildConfig.ZLK_GATEWAY_LAN`，任意 `http://主机:7777` 认作局域网并给公网兜底 ⑤ 网关（不在本仓库）：并发上限 `ZLK_INFLIGHT_MAX`（缺省 8）超限 503 `gateway_busy`+`Retry-After`，流式 `: zlk-queue ahead=N` 播报排队位次，`POST /agent/turn/<id>/cancel` 取消别名（`_call_start` 记 turn，别名按 turn 扫 calls/） | 上轮遗留 4 问 + 上轮审查 P2-③/⑤/⑥ |
| 4.4.27 | ① 设备配对下发令牌（换令牌不用重装）：网关面板「手机令牌」卡片生成 8 位配对码（10 分钟一次性，`/agent/pair` 无鉴权但按 IP 5 分钟 20 次失败限速，错码 400 `pair_code_invalid`；领码即 `secrets.token_urlsafe(32)` 落 `tokens.json`，回 `{token,name,rpm}`）；面板新增 `/tokens/pair-code`、`/tokens/set`（启停/rpm）、`/tokens/revoke`（需面板登录）② APK 不再内置令牌：删 `build.gradle.kts` 的 `zlkGatewayKey()`/`BuildConfig.ZLK_GATEWAY_KEY`、`FloatingBallService.DEFAULT_KEY`、`VITE_ZLK_GATEWAY_KEY`；`LOCAL_GATEWAY_API_KEY=''`；未配对时聊天/原生卡/悬浮窗统一提示去「设备配对」③ 手机端 `gatewayPair.ts` + 模型页「设备配对」卡：`normalizePairCode`、`gatewayBaseFromEndpoint`、`deviceNameFromUA`、`pairGatewayDevice` 经原生桥（局域网→公网候选）POST `/agent/pair`，成功写入 `writeClassAiConfig`（原生 `setConfig` 用 Keystore 加密存 `apiKeyEnc`）④ `qwenPreset.ts`：`applyLocalModelPreset` 保留 `apiKey`；`ensureDefaultModelPreset` 无 key/旧内置 key 才清空，只纠回本机/局域网端点、公网地址不动且不动 key | 4.4.26 疑点 1（内置令牌） |
| 4.4.28 | ① 配对设备名：`AiBridge` 新增 `deviceName()`（读系统 `Settings.Global.DEVICE_NAME`，读不到回退 `Build.MANUFACTURER + Build.MODEL`，截 40 字）；`gatewayPair.ts` 新增 `deviceNameFromBridge()`，`pairGatewayDevice` 优先用原生桥名字、其次 UA —— 修 WebView 缩减 UA 认不出型号、配对后设备名一律「手机」的问题（真机配对日志 `PAIR claimed name='志五的一加 13'`）② `FloatingBall.css` 语音 HUD 写死的 rgba/#fff/#FFF1ED/z-index 30/px 字号改 `theme.css` token（新增 `--c-fb-voice-*` 系列、`--z-30`、rem 字号、`--c-fb-white`），观感不变；`designTokens.test.ts` 4/4 过（3 条历史红灯清零，全量单测 744/744） | 上轮遗留「设备名显示手机」+ 历史单测红 |
| 4.4.29 | ① 原生悬浮卡逐字流式：旧实现收 SSE 增量后每 90ms `renderMessages()` 重建整个对话列表（一次画上攒下的 3–6 字，看着一段一段蹦）；改为 `streamReceived`（已收全文）/`streamingText`（已上屏前缀）+ 16ms 节拍 `streamTickRunnable`（`STREAM_TICK_MS`），每拍按 `FloatingBallLogic.typewriterStep(backlog)` 推进：欠账 ≤4 每拍 1 字（≈60 字/秒），欠账多时 `min(12, max(2, backlog/5))` 追赶；`paintStreamDraft()` 只改 `streamDraftView` 一条 TextView（`markdownToSpannable`），不重建列表；折叠时 tick 继续推进、展开由 `renderMessages()` 接着画；停止/结束/新请求 `resetStreamDraft()` 清回调与状态；单测 `typewriterStepKeepsOneCharPaceAndCatchesUp` ② 同提交并入雨课堂 Windows 端改动（见 CHANGELOG 4.4.29）| 原生卡「一段一段蹦」≠豆包逐字 |

仍存在、请重点判断的疑点（4.4.29 之后）：
1. ~~内置令牌~~ 4.4.27 已改成配对码下发 + 面板可吊销/停用/改 rpm（本仓库不含网关 `controller.py`，仅描述协议）；配对接口按 IP 限速（5 分钟 20 次失败），8 位码无字母易混字符，10 分钟一次性 —— 这样的防爆破强度够不够？配对接口走局域网明文 HTTP，同 Wi-Fi 抓包能看到配对码和令牌 —— 是否要接受（家用场景）？
2. 历史仍每次带 21 条（未做历史裁剪），4.4.26 只裁了 tools（没命中意图时仍回全量 25 个）—— 是否该继续做历史摘要/裁剪？
3. 原生卡停止只保证本端立刻落「已停止。」+ 后台发 cancel；没等服务端回执（网络慢时可能只是本地停了）。
4. 网关「排队位次」按同时在飞请求数估算（模型单 slot 的内部队列网关看不到），上限 8 是拍脑袋值 —— 是否合理？
5. `network_security_config.xml` 明文白名单仍写死 192.168.1.101（Android 不支持 IP 段通配）；换局域网 IP 时要手动加该 IP。
6. 4.4.29 逐字节拍每 16ms 对已上屏全文重跑一次 `markdownToSpannable`（长回答 >2000 字时 CPU 开销未压测，是否该做增量 span 或限制重解析范围）；`typewriterStep` 追赶系数 1/5、上限 12 字/拍为拍脑袋值。
