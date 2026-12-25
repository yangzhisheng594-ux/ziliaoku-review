# 代码审查说明（给 Claude）

本仓库是资料哭 Android 端 Personal Agent 链路在 2026-12-25 的完整代码快照（版本 4.4.17，含尚未提交进主仓库的 4.4.15–4.4.17 修复）。网关 API Key 已替换为 REDACTED_FOR_REVIEW。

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