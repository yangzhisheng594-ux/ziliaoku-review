# 代码审查说明（给 Claude）

本仓库是资料哭 Android 端 Personal Agent 链路在 2026-12-26 的完整代码快照（版本 **4.4.21**，含 4.4.15–4.4.21 修复）。网关 API Key 已替换为 REDACTED_FOR_REVIEW。

## 链路
手机(OkHttp) → 家里 Windows 电脑网关（7777）→ Basalt 引擎（18080）→ Qwen4-35B-A3B，单 slot，冷启动 28–33 秒。

三个入口（同一网关）：
- 公网 https://aijiayouzhan.com（cloudflared 到 127.0.0.1:7777）
- 局域网 http://192.168.1.101:7777
- 本机 http://127.0.0.1:7777（手机上的 127.0.0.1 是手机自己）

## 重点文件
- src/lib/agent/agentLoop.ts
- src/lib/agent/modelClient.ts
- src/lib/classAi.ts
- src/lib/floatingBall.ts
- src/FloatingBallWindow.tsx
- src-tauri/gen/android/app/src/main/java/com/ziliaoku/app/AiBridge.kt
- src-tauri/gen/android/app/src/main/java/com/ziliaoku/app/floating/FloatingBallLogic.kt
- src-tauri/gen/android/app/src/main/java/com/ziliaoku/app/floating/FloatingBallService.kt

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
