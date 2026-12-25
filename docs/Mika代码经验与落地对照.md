# Mika 代码经验研读与资料哭落地对照（1.9.0 待测）

> 日期：2026-12-23
> 状态：**源码已实现、测试全绿、待真机与云端实测；未出包、未部署生产服务器。**
> 研读对象：**`wangzan101/Mika`**（Kotlin，Android 个人 Agent，本地研读副本 `D:\tmp\mika-src`）。
> 同名区分：`senara-solutions/mika` 是另一个 Rust 同名项目，与本文的 Android Agent 架构无关；`proactive.ts` 早期注释里提到的「senara/mika 预算门禁」已核对以 `wangzan101/Mika` 的 `core/model/usage/ProactiveBudget.kt` 为真实依据。
> 借鉴边界：**只吸收架构思路与规则设计，按资料哭自身技术栈（TypeScript 纯函数 + Tauri + Android Kotlin）重写实现，不复制 Mika 源文件代码，遵循原仓库 LICENSE。**

---

## 1. 源码勘误（防后续模型照抄错误文件名）

研读过程中用 `Grep` 对 `D:\tmp\mika-src` 全仓（排除 `build/`）实地检索，先纠正几条不实的二手记忆：

| 常见说法 | 实地核查结论 | 真实对应源码 |
|---|---|---|
| `core/` 里有 `RunGate`、`RunIdempotency.kt`、`pausedInstanceId` | **全仓 0 匹配，不存在** | Mika 防误放行靠 `core/safety/gate/ConfirmationGate.kt` 的 `Permit.Mismatch` + 同意内容绑定 + 任务结束 `reset()`。我们的 `epoch` 是**资料哭自己的实现命名**（为解 React 异步确认框迟到问题而加），不能写成 Mika 原文件 |
| `ApprovalStore.kt` 在 `core/`，实现三级放行白名单 | **路径错、机制也错**：文件在 `app/src/main/java/com/wangzan101/mika/settings/ApprovalStore.kt`，内容只是持久化一个 `autonomous: Boolean` 开关（`MutableStateFlow` + JSON，损坏/缺省回 `true`，`AtomicFiles` 先写临时文件再改名原子落盘） | 真正的风险分级与放行逻辑在 `core/action/Approval.kt`（`ActionRisk` / `Risk.taskWide` / `ConfirmChoice`）+ `core/safety/gate/ConfirmationGate.kt` + `core/action/RiskJudge.kt` |
| `ProactiveRuntime.kt`、`ProactiveLockPolicy.kt` 在 `core/` | **路径在 `app/`**：`app/src/main/java/com/wangzan101/mika/proactive/` 下 | 同目录配套：`NoticeDedup.kt` 在 `core/proactive/`，`ProactiveBudget.kt` 在 `core/model/usage/` |

---

## 2. 核心经验逐项对照（全部经源码核实）

包根缩写：`core/` = `core/src/main/kotlin/com/wangzan101/mika/core/`，`app/` = `app/src/main/java/com/wangzan101/mika/`。

| # | Mika 真实文件与机制 | 源码要点 | 资料哭落地位置与适配 | 状态 |
|---|---|---|---|---|
| 1 | `core/tool/AgentTool.kt` — `Risk { Read, Write, External }` | Read 只读可直接做；Write 改变屏幕/页面/沙箱只能经执行入口；External 可能发送、付款、提交，**是否不可逆要看目标元素** | `src/lib/agent/tools.ts`：19 个工具逐个声明 `risk: 'read' \| 'write' \| 'external'`（新增 2.5 `read_material_content` 也是 read）。评论/发帖等外发动作归为 `external` | ✅ 已落地 |
| 2 | `core/safety/gate/ConfirmationGate.kt` + `core/action/Approval.kt` | ① 用户同意**绑定申报内容**（前台 App、动作类型、目标文字、应付金额匹配才 `Allowed`，否则 `Mismatch` 且本次同意作废）；② **下一次要问的操作无论对不对得上都消耗掉同意**，不可复用刷操作；③ 只在**一次任务内有效**，任务起止 `reset()`；④ 只有 `Risk.taskWide` 为真的类型才允许「这次任务内同类都允许」；⑤ `Declined`：本任务拒绝过同类操作不再反复问；⑥ 读写加锁防多线程竞争 | `src/lib/agent/approvalGate.ts` + `agentLoop.ts`：<br>- `read` 免确认；`write` 支持 `once / task / session`；**`external` 永远每次确认、禁止 session 放行**<br>- 放行签名校验（工具名+规范化参数），签名不符即拒绝本次调用<br>- 自增 **`epoch` 代数**（取消/开新轮即递增），挂起期间用户点了旧确认框，恢复时校验 `epoch` 不一致直接作废，防止「点 A 批了 B」<br>- 本任务拒绝过的调用签名缓存，不重复弹窗；UI 明示当前是「放行一次 / 本任务同类放行 / 本次会话同类放行（仅限非外部）」 | ✅ 已落地（epoch 为我们的强化） |
| 3 | `core/agent/CompactionPolicy.kt` + `HistoryPruner.kt` | 上下文压缩状态独立记账，折叠力度没变化不重复上报；超长重发前先检查压缩后尺寸**确实变小**才重发 | `src/lib/agent/contextCompactor.ts`：<br>- 工具结果超 6000 字截断；折叠旧 `tool` 正文与无工具调用的长 assistant 文本，**不删除任何消息**，保住 `assistant.tool_calls` 与 `role=tool` 的 `tool_call_id` 配对（避免 OpenAI 接口报 orphan tool_call_id）<br>- 收到 HTTP 400 context length / token limit 时最多做一次 aggressive 折叠重发，且折叠后字符数必须变小 | ✅ 已落地 |
| 4 | `core/agent/EachLoopDetector.kt` + `TaskProgress.kt`（`NewDataTracker`）+ `StopRules.kt` | 重复动作/连续无新数据（`stale` 计数）触发守卫叫停；步数耗尽、守卫叫停、模型出错走不同 `Closeout` 收尾路径，**结局说明给用户看不发给模型、不谎报已完成** | `src/lib/agent/agentLoop.ts`（`ToolLoopGuard`）：<br>- 工具名+参数签名按周期 1..3 重复时先注入提醒、再犯即 `loop_guard` 叫停<br>- `max_steps` / `loop_guard` / `cancelled` 均发起一次**不带 `tools` 的 closeout 请求**让模型基于已有工具结果交总结；closeout 本身失败也如实返回对应 `stopReason`，不假称 `completed` | ✅ 已落地 |
| 5 | `core/learn/memory/SensitiveFilter.kt` | 命中就不存：<br>- NFKC 归一化全角字符，`compact` 去空白再查一遍（抓「验证码 1 2 3 4」）<br>- API Key / Token 正则脱敏命中即拒<br>- 18 位身份证做**国标加权校验位验证**（`ID_WEIGHTS` + `10X98765432`），不误伤普通长数字<br>- 银行卡号做 **Luhn 校验**（允许单个空格/连字符分组）<br>- 密码关键词（密码/口令/验证码/pin/otp/cvv 等）与秘密串之间只允许短连接词（`是/为/:/is`）；`pin`/`otp` 必须跟 ≥4 位数字才算，不误伤 `pinned`/`hotpot`；支持带符号密码与引号包裹密码<br>- **明确放行手机号、地址、生日、家人称呼**（注释原话：它们是办事常用的事实） | `src/lib/agent/sensitiveFilter.ts` + `sensitiveFilter.test.ts` + `memoryStore.ts`：<br>- 逐条移植以上规则（含 Luhn、身份证校验位、NFKC、分组空格密码）<br>- `MemoryStore.remember` 无论用户明确要求还是模型自动提取，命中 `api_key / id_number / card_number / password` 一律抛 `MemoryError('sensitive', …)` 并给出中文原因；测试验证「手机号可存、密码绝不存」 | ✅ 已落地 |
| 6 | `core/learn/memory/MemoryIndex.kt`、`MemoryStore.kt`、`MemoryExtractor.kt` | 记忆写入、索引与检索解耦；模型可见记忆来源；记忆条数与体量有界 | `src/lib/agent/memoryStore.ts`：<br>- 本地持久化（仅本机，不同步密码与云端 token；不进 `.zlkpack` 备份）<br>- 关键词/类别加权召回，`recall` 返回记忆条目；`agentLoop.ts` 收集并在结果里返回 **`usedMemoryIds`（本轮参考了哪条）** 与 **`wroteMemories`（本轮新记住了什么）**，`AgentPage.tsx` 在回复卡片下方明示，杜绝「偷偷记东西」 | ✅ 已落地（本地子集；云端用户画像不做） |
| 7 | `core/proactive/NoticeDedup.kt` + `core/model/usage/ProactiveBudget.kt` + `app/proactive/ProactiveRuntime.kt`、`ProactiveLockPolicy.kt` | 通知去重键哈希化持久化（重启不重复轰炸）；主动任务有预算门禁（预算耗尽拦截并留诊断原因，`ProactiveBudgetTest` / `ProactiveRetryBudgetTest` 独立验证）；锁屏/绑定状态机与诊断页（`ProactiveDiagScreen.kt`）把「为什么没触发」摊开给用户看 | `src/lib/agent/proactive.ts` + `RadarPage.tsx`（主动跟进卡）：<br>- **默认关闭**，用户显式开启才运行<br>- 拦截原因枚举化返回（`skippedBy`: disabled / quiet_hours / daily_budget / cooldown / duplicate），UI 直接显示「当前没推的原因」<br>- 静默时段支持跨午夜（默认 22:30–07:30）；晨报、临期、晚间跟进、课醒各自独立冷却窗口与去重键哈希；每日主动条数预算封顶<br>- App 定时评估走**本地规则**（不偷跑模型、不花 Token），有结果尝试调安卓 `ZlkWidget.notify` 发本地通知 | ✅ 已落地 |
| 8 | `core/action/OutwardPacing.kt` | 同一网站/App 连续做不可逆动作（发送、提交、删除、下单）之间插随机间隔：首段 8–20s，窗口内每多做一次上下限各加 0.5–1s，封顶 30s；**从上次做完算起，只补没用完的时间**；纯逻辑与时钟解耦，`Off` 供测试 | **有意未照搬 8–30s sleep**：资料哭 Agent 目前唯一 `external` 工具是社区发帖，且每次都必须用户在弹窗手动点确认，不存在模型连续秒发的路径。未来若接「多步自动外发」（如批量提交、自动回复）再按 `OutwardPacing` 加节流器。 | ⏸ 暂不适用（已说明原因） |
| 9 | `AgentTool.kt` — `Entry { Opens, Alone }` + `core/assembly/DeskToolIndex.kt` | 工具很多时不一次全塞给模型：标 `Opens` 的入口工具被调用后才展开该组子工具；`Alone` 单用即够不展开，节省工具 schema 上下文 | 当前 19 个工具 schema 体积可控（远小于上下文预算），暂一次性下发。**后续工具数超过 ~40 个时**按 `Entry.Opens` 做「资料组 / 教务组 / 云端组」分组展开。 | 🔵 记录在案，后续优化 |
| 10 | `core/action/ActionRecorder.kt` + `core/safety/verify/EvidenceLedger.kt` + `Verifier.kt` | 动作留痕、证据账本；回答须能对得上真实执行结果，不凭空编事实 | `agentLoop.ts` 返回 `toolTrace`（工具名、成败、结果预览），`AgentPage.tsx` 展示可展开的工具调用步骤卡；系统提示强制要求涉及课表、截止、余额、资料内容时必须以工具返回为准，不得编造 | ✅ 已落地（简化版） |

---

## 3. 与 Mika 产品形态的边界差异

- **Mika 是手机操作型 Agent**：核心大量篇幅在无障碍读屏（`Observation` / `UiElement`）、屏幕手势、各 App 界面适配、防误触守卫（`OffScreenGuard` / `NumericKeypadEditing`）。**资料哭是学习资料库 + 学习助手**，不模拟人手指点第三方 App，因此屏幕类工具一概未移植，工具面收敛在「课表 / 考试 / 待办 / 资料正文 / 笔记 / 复习 / 记账 / 记忆 / 雷达 / 云端发帖」。
- **服务端 2.0 是自研，非来自 Mika**：Mika 本身没有这套面向学生资料库的账号/社区/云盘/人工转账审核/模型中转/雨课堂中转后端。资料哭的 `server/`（Node 内置 `node:http` + `node:sqlite`）为独立实现。

## 4. 验证证据（截至 2026-12-23 收尾实测）

- `npx tsc -b`：exit 0。
- `npm run test:unit`：**75 个测试文件、581 个用例全部通过**（含 `sensitiveFilter.test.ts`、`memoryStore.test.ts`、`approvalGate.test.ts`、`agentLoop.test.ts`、`contextCompactor.test.ts`、`proactive.test.ts`、`deadlineRadar.test.ts`、`tools.test.ts`、`cloudSync.test.ts`、`widgetBridge.test.ts`、`designTokens.test.ts`、`releaseNotes.test.ts` 等）。
- `npm run lint`：**0 error**（168 warnings 为存量 `App.tsx` 等旧文件 React hooks 提示，未顺手改无关代码）。
- `npm run build`（Web 产物，非安装包）：成功。
- 后端 `node --test server/test/cloud.test.mjs`：**8/8 通过**（注册登录、越权拦截、同步 push/pull 幂等、社区与评论、付费解锁人工确认与退款幂等、模型中转配额与未配置 503、雨课堂推送脱敏、声纹上游未配置 503）。
- Android `./gradlew :app:compileArmDebugKotlin :app:testArmDebugUnitTest`：**BUILD SUCCESSFUL**，JUnit `DiarModelLogicTest` 3 测 + `WidgetLogicTest` 2 测全过（0 跳过）。
- **未做项（如实声明）**：未连接真机（`adb devices` 无设备）、未部署生产云服务器、未出 NSIS/APK 包（遵守「未说出包不出包」）、未打 `-stable` 标签。

---

## 5. 追加（2026-12-24）：为什么 Mika 回答简洁 + 人格/温度怎么调（已落地 4.1.7）

| Mika 的做法（代码出处） | 结论 / 资料哭落地 |
|---|---|
| `prompts/roles/front_desk.md`：`Say what the moment needs and no more ... Complete answer, as long as it needs to be, never padded.` | 简洁的第一来源：主提示词就要求「说完该说的就停，不加铺垫」。资料哭主提示词原本已是简短直白路线 |
| `core/prompt/PersonaStyle.kt` + `prompts/persona/style.md`：基础风格 默认/干练/友好/活泼、表情 少/默认/多、回答篇幅 更短/默认/更详细、进度 简短/默认/详细，每项对应一句固定英文短句 | 简洁的第二来源：选「干练」「更短」只是把固定句子拼进人格层；全默认时一句不加（层为 null，系统提示词不变）→ `src/lib/agent/persona.ts` |
| `PersonaPrompt.kt`（layer 固定头尾，指令 ≤4000 字符、token 上限 3000、按顺序截断）+ `PersonaStore.kt`（选项点击即存，指令失焦/切后台保存，只留 1 个人格） | `buildAgentPersonaLayer()` 对齐：人格只改说话方式，永不授权工具/权限/对外操作；`</persona>` 样标签转义；`cleanPersonaInstruction` 去控制符/bidi、4000 字截断 |
| `core/model/OpenAiCompatModel.kt` 请求体：`model / max_tokens / reasoning_effort / messages / tools / stream`，**不发 temperature、top_p**（只有模型目录 `supported_parameters` 文本里出现过） | Mika 根本不调温度——简洁不是温度调出来的。资料哭 4.1.6 及以前同样不发 temperature；4.1.7 在人格页加「温度」可选覆盖（默认=不传，用服务商默认；可手调 0–1.5，0.2–0.4 更稳更短）→ `modelClient.ts` 的 `temperature` 选项 |
| `PersonaStore.allowsStyle` / 界面「只改 Mika 怎么说话，从下一条消息起生效」 | 资料哭 Agent 页右上角「人格」面板同一句文案；保存后同步到完整 Agent、App 内悬浮球，并经 `FloatingBallBridge.setAgentPersona` 写入原生 prefs 给安卓系统悬浮球用（原生原先温度写死 0.6，现在有覆盖就用覆盖值） |

验证（4.1.7）：`persona.test.ts` 7 例 + `modelClient.test.ts` 温度覆盖 1 例；headless Edge 411×905 实测「小卡片拖到左上角 (8,8) → 点放大后卡片 rect=(8,8)–(395,788) 完整在视口内、不裁左不裁顶」；AI 气泡 `white-space: pre-wrap`，`今日课表 · 0 节段\n· 今天没有课（或未设置课表周次）` 分两行显示。

## 6. 2026-12-25 追记：方向改问「手机操控 Agent」

用户明确：要的是 Mika 同款「能直接操控手机的 Agent Phone」+ 资料库壳（大学生场景：QQ 群消息总结、网课自动看/刷课、课表→推考试→主动提醒）。第 5 节的人格/温度只是说话层，手机操控层才是主体。全量能力清单与资料哭差距另见 `docs/Mika手机操控Agent能力清单与资料哭差距.md`；需求登记见 `docs/CURRENT_REQUIREMENTS.md` 第 8 节。
