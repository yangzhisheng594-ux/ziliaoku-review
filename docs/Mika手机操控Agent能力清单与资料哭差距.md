# Mika 手机操控 Agent（Agent Phone）能力清单 × 资料哭差距

日期：2026-12-25
方向（用户原话）：要 **Mika 那种可以直接操控手机的 Agent Phone，再套一个资料库的壳**。定位大学生，内置操作如：读 QQ 群消息并总结、自动看网课（刷课）。点一句「你自己去找」→ 读课表 → 推断有哪些课要考试、考试时间 → 自己去各课程/网课平台找 → 主动提醒。信息来自手机本身，不靠用户喂（对比豆包 Personal Agent）。

证据源：`D:\tmp\mika-src`（Mika v0.1.72，已补检出 `docs/`、`openspec/`）；`docs/dev/capabilities.md` 第 14–227 行（phone 能力）、`docs/dev/architecture.md`；资料哭代码 `D:\work\ziliaoku-architecture`（4.1.7）。

---

## 0. 一句话结论

资料哭现在**只有「Agent 大脑雏形」**（agentLoop + 19 个本地学习工具 + 三级审批 + 上下文折叠 + 记忆 + 主动），
**Mika 手机操控层 7 大件，资料哭 0 件**：Android 端只有悬浮球 OVERLAY（`FloatingBallService.kt`）和录音用的 MediaProjection（`LocalAsr.kt`），没有 AccessibilityService、没有 VirtualDisplay、没有 shell 助手、没有手势注入。

## 1. 七件对照表

| # | Mika 能力 | Mika 实现（出处） | 资料哭现状 | 判定 |
|---|---|---|---|---|
| 1 | 内置手机助手 | 无线调试配对一次，起 shell 身份（uid 2000）辅助进程 `app_process`；自愈/自动重连/Mika 被杀拉回/无障碍自修（`app/cap/phone/setup/BuiltinShellManager.kt`、`shell/HelperProcess.kt`、`shell/PhoneSetupFlow.kt`） | 无 | ❌ 无 |
| 2 | 虚拟屏 | `AgentDisplay.kt`、`DisplayFrame.kt`、`ShellService.kt`：任务在独立屏跑 App，用户照常用主屏；App 静音（`AppMuter.kt` `PLAY_AUDIO`→ignore + VolumeShaper 兜底）、横竖屏、结束去留（`AppsAfterTask.kt`） | 无（只有主屏上的悬浮球） | ❌ 无 |
| 3 | 读屏 | `app/a11y/MikaAccessibilityService.kt` → `ScreenAccessibility.kt`：无障碍控件树 → `core/screen/uistate/` uistate；`TreeQuality.kt` 判够不够用；不够用 `PhoneOcr.kt`（ML Kit 中文+拉丁）补字并给坐标；`StillFrameRead.kt` 等停稳 | 无 | ❌ 无 |
| 4 | 动手（phone_*） | `core/cap/phone/`、`core/screen/uistate/tools/`：近 40 个 `phone_*` 工具（见 §2.4） | 无（19 个工具全是本地学习数据：待办/考试/课表/笔记/资料/记忆/截止日/账本/云帖） | ❌ 无 |
| 5 | 唯一执行入口 ActionExecutor | 所有动作经 `ActionExecutor`：风险审批、不可逆拦截、动作后核对画面、`hand_to_user` 接管、用户自己开 App 就暂停（`app/task/TaskGate.kt`）、主屏 spill 挪回（`MainScreenSpill`） | 部分：`src/lib/agent/tools.ts` `executeAgentTool` 统一入口 + `approvalGate.ts` 三级风险（read 9 / write 9 / external 1） | 🟡 部分 |
| 6 | 拟人节奏 | `GesturePacing.kt`（抖动/弧线/缓动/随机时长）、`TypingPacing.kt`（分段打字）、`AppPacing.kt` + `AppDwell.kt`（动作间停留）、`OperatingPace.kt`（快/标准/像人）、App 知识 `pace: careful` 防封号 | 无 | ❌ 无 |
| 7 | 任务循环 AgentLoop | 默认不设步数上限；工具两层展开（开局只给入口 `phone_launch_app`/`web_navigate`/`run_command`，用了才展开整组）；无完成」工具，纯文本回复=交付；`end_not_done` 收尾 | 部分：`agentLoop.ts` 339 行，默认 10 步、最多 30 步，停因 `completed/max_steps/cancelled/loop_guard/error`，工具 19 个一次全给 | 🟡 部分 |

## 2. Mika 手机操控层全清单（记档，来源 `capabilities.md` §phone）

### 2.1 内置手机助手
- 无线调试配对一次（自实现 ADB 协议 + TLS 配对，`core/device/adb/`）；`adb tcpip 5555` + `usb-start.sh` 电脑启动备选路径。
- shell 身份（uid 2000）跑 `app_process`；断线指数退避重连；端口探测（缓存→系统属性→mDNS→扫本机端口→用户手填）。
- 看门狗：Mika 被杀后把 Mika 拉起（10 分钟≤3 次）、无障碍被系统摘掉自动修（`AccessibilityRepair`）、用户亲手关掉的不写回。
- 几项默认开的自动能力：替我打开无障碍 / 不受省电限制 / 重启后自动恢复 / 自动打开无线调试。

### 2.2 虚拟屏
- 尺寸与主屏相同；Android 14+ 自己有焦点不抢主屏输入；Android 12/13 主屏焦点可能短暂丢失（设置里提示）；12 以下不能用手机 App 能力。
- 第一次要开 App / 开链接 / 用系统命令 / 事件监听才建屏；只用网页/沙箱的不建屏。
- 目标 App 静音（`AppMuter`）：PLAY_AUDIO→ignore，3 秒核对是否真在出声，不行上 VolumeShaper；按「包+用户」作用（分身单独静）；结束 `AudioMute.restoreAll` 还原。
- 横竖屏（`DisplayOrientationWatch`、`freezeDisplayRotation`）；任务结束 App 去留（`AppsAfterTask`：模型标过的照标，没标且在出声的关，别的挪回主屏后排最后）。

### 2.3 读屏
- 控件树优先；`TreeQuality` 判定（有名字元素够多、无大字空白区）；不够 → OCR 补字（每行 0–999 位置 + 点击中心），树不够用写 `treeQuality` 提示。
- 先等画面停稳（`StillFrameRead`），局部动（动图/光标）照用；防截屏页不 OCR。
- 输入：直接写进输入框；网页类编辑区用剪贴板粘贴，用完还原用户剪贴板；自绘 UI 全选+粘贴（`injectCtrlKey`，只发 Mika 屏）；粘贴后核对前后文字（`UnseenField`）；`no_focus` / `point_not_typed` 报错。
- 手势时限（`SystemCallback`：手势 ≤ 整段+5s，截主屏 ≤5s）。

### 2.4 触控与输入（phone_* 工具，近 40 个）
- 基础：`phone_observe`、`phone_list_elements`、`phone_tap`、`phone_type_text`、`phone_clear_text`、`phone_scroll`、`phone_swipe`、`phone_back`、`phone_press_key`、`phone_launch_app`、`phone_share_text`、`phone_open_link`、`phone_list_apps`、`phone_screenshot`、`phone_diagnose`
- 复合/查询：`phone_query`、`phone_run`（一串有序命令）、`phone_collect`（逐屏读长列表/聊天按重叠合并）、`phone_find`（滚动找目标）、`phone_extract`（可见文字/列表行/表单字段，密码不返回）、`phone_dialog`、`phone_wait`、`phone_event`（窗口/内容/通知事件）、`phone_gesture`（单指/双指路径）、`phone_set_wheel`（滚轮转到指定值）
- 系统动作：`phone_set_alarm`、`phone_set_timer`、`phone_show_alarms`、`phone_add_calendar_event`（走系统 intent，不用一格一格点）
- 其他：`phone_system_command`（shell，10 秒超时，专有工具能做的会被拒绝 `use_phone_tool`）、`phone_present_to_user`、`phone_take_user_app`、`phone_ask_app_ai`、`phone_share_audio/image/video`、`phone_data_read/write`、`phone_calendar_bulk_insert`、`phone_app_after_task`
- 长按（holdMs 500–5000，`ACTION_LONG_CLICK` 或原地按住）；分身 App（`user` 参数、`phone_list_apps` 单列另一份）；设置页（`android.settings.*`）；分享文字（`ACTION_SEND` text/plain）。

### 2.5 唯一执行入口 ActionExecutor
- 每个改动屏幕的动作都走 `ActionExecutor`：执行前问 `Capability.beforeWrite`（停留），执行后 `afterWrite`。
- 审批：默认自主模式不弹；只拦付款、拨号、卸载等；`request_confirmation` 花钱前请用户同意（有确认关卡才有）。
- 不可逆判定（点了发送一类的按钮按点击判）；动作后核对画面（`AndroidScreen.verified`）。
- 用户接管 `hand_to_user`：登录/验证码/付款时发通知 → 用户点「我来处理」→ 虚拟屏上的 App 挪到主屏 → 处理完「处理好了」挪回虚拟屏重读界面再继续；「跳过」不算办成；多个任务接管排队。
- 用户自己在主屏打开任务正在用的 App：任务暂停在「你打开了这个 App，用完点继续」，点继续再挪回（`TaskGate`，`DeviceStateWatcher` 每 0.5 秒看）。
- 主屏保护 `MainScreenSpill`：动作前 `watchMainScreen` 盯主屏 6 秒，冒到主屏上的 App 挪回虚拟屏；登录/付款/验证码类弹窗不挪，报 `onUserScreen`/`needsUser` 请用户处理；系统选择器 `awaitUserPick` 等用户选完。

### 2.6 拟人节奏
- 手势：落指前停 30–120ms；点按 50–120ms（holdMs 长按 500–5000ms）；双击 40–90 / 间隔 80–140ms；点元素落点中心偏一点（≤宽高 1/5、≤12px）；坐标点 ≤3px；滑动走小弧线（≤6%、≤30px），时长 ±8% 随机，短滑松手带速度、慢拖收尾停稳。
- 打字：拉丁 60–170ms/字，中日韩 160–380ms/字（1–3 字一起上屏），标点后偶尔停 0.3–0.9s，最多 40 段、≤6s；受限 App/像人 90–230 / 220–520ms。
- 操作节奏三档：快（默认：不另停、一次写入、不设屏数上限）/ 标准 / 像人。
- `AppPacing`：每个改屏动作前停 0.5–2s（像人 0.9–5s + 按前一屏字数每字 15ms 读的时间），10% 多停 2–5s；慢模式还按 `IdleScroll` 在可滚区中心慢慢划；“限制操作快慢的 App”（App 知识 pace: careful）照慢的那套。
- 屏数上限：默认无（可设 `screenCap`，超出报 `page_limit`）。

### 2.7 手机数据与通知（它怎么“知道课表”）
- `phonedata`：不经界面直接读写短信、通话记录、联系人、日历、媒体、剪贴板、系统设置（权限由内置助手一次授好）。
- `notices_read`：读这两天通知原文 + 各天/周/月的归纳（主动能力开着、机主自己任务才有）。
- `phone_event`：等/收窗口、内容、通知事件。
- `devicefiles` 列手机文件；`phone_screenshot` / `view_past_screens` 看过去屏；`phone_list_apps` 列 App（含分身）；时间/闹钟/日历工具。

### 2.8 任务/座位
- 手机座位 2 个（主任务 + 子任务/检查并行）；任务占用按「包 + 用户」；同时多个任务静同一个 App 时一次收尾才还原。
- 定时任务（无人在场）：等「继续」最多 10 分钟，到点失败收尾。
- 开机自动恢复、`TaskRecovery` 恢复遗留记录。

### 2.9 其他
- ChatGPT Skydive：接 OpenAI 实时操作模型（画面经 WebRTC，它回鼠标键盘指令，Mika 换成触屏执行）。
- 虚拟屏画面：`DisplayFrame` 按方向转正，预览短边限 360 像素。
- 语音、渠道（微信/Telegram/Discord/Slack）、MCP、小应用、主动通知等：属于非手机操控层，本次只记一笔。

## 3. 大脑层（Mika 有 / 资料哭现状）

| 能力 | Mika | 资料哭现状 | 判定 |
|---|---|---|---|
| FrontDesk 前台（只陪聊+派单，不碰工具） | 有（`prompts/roles/front_desk.md`） | 无（AgentPage 直接对话 + agentLoop） | ❌ |
| 工具两层展开 | 开局只给入口工具，用了才展开整组 | 19 个工具一次全给 `openAiToolSpecs()` | ❌ |
| 上下文 4 区 + 缓存分区 / 压缩不调模型 | 有（`ContextBuilder`/`ContextCompressor`） | 部分：`contextCompactor.ts` 折叠 + 溢出重试；无分区 | 🟡 |
| 提示词分层 | `prompts/` 224 份（tools 144 / roles 31 / capabilities 20 / entries 19 / system 4 / persona 3） | 单一 `AGENT_SYSTEM_PROMPT`（`agentLoop.ts`） | ❌ |
| 人格/温度可调 | PersonaStyle + layer.md；默认不传 temperature | 4.1.7 已抄：base/emoji/length/progress + 称呼/指令/温度 | ✅ |
| 长期记忆 | 自动注入 + 沉淀 | `memoryStore.ts`（本地子集，敏感硬拦） | ✅ 部分 |
| 主动 / 定时 | TaskCenter、定时任务、通知归纳 | `proactive.ts`、`nativeProactive.ts`（本地） | 🟡 部分 |
| 知识 / 技能 / 回放 | App 知识 51、网站知识 34、技能 14、回放 | 无 | ❌ |
| 三用途模型（主/看图/轻量）+ thinking 四协议 | 有 | 单一模型；无 thinking 分级 | ❌ |
| 子代理 spawn_agent | 有 | 无 | ❌ |
| Web 浏览器 / Linux 沙箱 / 看图 / 视频 / 语音电话 / MCP | 有 | 无 | ❌ |

## 4. 资料哭已有（防重复造）

- `src/lib/agent/agentLoop.ts`（339 行）：`runAgentTurn`，`maxSteps` 默认 10/上限 30，停因 `completed|max_steps|cancelled|loop_guard|error`，`AGENT_SYSTEM_PROMPT`，`tryLocalShortcut`。
- `src/lib/agent/tools.ts`（291 行）：19 个工具：`add_custom_deadline`、`add_exam`、`add_ledger_entry`、`add_todo`、`complete_todo`、`create_note`、`forget_memory`、`get_deadline_radar`、`get_review_stats`、`get_today_courses`、`list_exams`、`list_ledger`、`list_todos`、`publish_cloud_post`、`read_material_content`、`recall_memory`、`remember_fact`、`reschedule_todo`、`search_library`（read 9 / write 9 / external 1）。
- `approvalGate.ts`（112 行）：once/task/session/deny，风险 read/write/external。
- `contextCompactor.ts`（178 行）：折叠 + 溢出重试 + 工具签名。
- `memoryStore.ts`、`proactive.ts`、`nativeProactive.ts`、`deadlineRadar.ts`、`persona.ts`、`modelClient.ts`、`keqing.ts`。
- Android（`src-tauri/gen/android/app/src/main/java/com/ziliaoku/app/`）：`floating/FloatingBallService.kt`（悬浮球 OVERLAY，含原生悬浮球 Agent）、`widget/*`（桌面小组件）、`proactive/*`、`LocalAsr.kt`（MediaProjection 只用于内录音频）、`Recorder`。
- 无 `AccessibilityService`、无 `VirtualDisplay`、无 shell 助手、无手势注入、无 `dispatchGesture`。

## 5. 缺口路线图（按依赖排，待用户拍板后动工）

- **P0 无障碍服务**：`AccessibilityService` 读控件树 + `dispatchGesture` 手势注入 → 先跑通“读屏 + 点一下”单 App。**→ 4.2.1 已落地（2026-12-25）**：`phone/ZlkAccessibilityService.kt` + `phone/PhoneA11yBridge.kt`（`window.ZlkPhone`）+ `src/lib/agent/phoneControl.ts` + `tools.ts` 6 个工具（`phone_observe/phone_tap/phone_swipe/phone_back/phone_launch_app/phone_list_apps`，属于 P2 的最小竖切）。**没有任何界面入口**（4.2.0 曾在 Agent 页加「手机操控」按钮/面板，用户明确说 Mika 没有这种入口、不要，4.2.1 已整块删除；无障碍只在系统「设置 → 无障碍 → 资料哭 手机操控」里由用户自己开，没开时工具返回 accessibility_disabled，Agent 照提示说）。**尚未真机验证**（出包时无线 ADB 无设备）；读屏只看控件树、没做 OCR/虚拟屏。
- **P1 无线调试 shell 助手 + 虚拟屏**：ADB 协议 / TLS 配对 / `app_process` 起进程；`VirtualDisplay` 建屏；App 静音；横竖屏；结束去留。
- **P2 `phone_*` 工具 + 唯一执行入口**：observe/tap/type_text/scroll/launch_app/query/run/collect/find/extract/wait/event…；ActionExecutor + 审批 + `hand_to_user` + 用户占用暂停。（4.2.0 只做了 observe/tap/swipe/back/launch_app/list_apps；`type_text/scroll/query/dialog/wait/event`、ActionExecutor 动作后核对、`hand_to_user` 未做）
- **P3 AgentLoop 升级**：手机任务不设步数上限、工具两层展开、上下文分区（缓存友好）、`end_not_done` 收尾、长任务前台服务保活。
- **P4 大学生场景（资料库壳的差异）**：课表→推断考试/时间→去网课平台（长江一课堂等）自己找→主动提醒；读 QQ 群消息并总结；网课自动看（刷课）。
- **P5 拟人节奏 / App 知识 / 网站知识 / 技能 / 回放**。
- 备注：Mika 的 `prompts/` 可直接当参照重写资料哭的提示词分层；`docs/dev/capabilities.md` 是每个能力的行为规格书。

## 6. 前端 UI（用户 2026-12-25 点名：丑）

- 用户原话：「不仅这些，我感觉还有很多很多你都没有做好。尤其是你那个前端UI设计界面，丑死了」。
- 已有相关文档：`docs/ux-bug-backlog.md`（UX-0001…，多数已修/设计决策）、`docs/21-UX巡检报告.md`（0.8.3–0.8.5，文案违规 59→0）、`docs/UI改造方案-微信读书风.md`、`docs/UI改造-落地记录-v3.md`、`docs/测试报告-手机端UI-R1.md`。
- 分工（已定）：视觉美学/品牌设计/高保真 UI 与动效打磨交 **Lovart 等专用工具**；本助手不硬做视觉，负责列「丑在哪」的逐页清单（页面/截图/问题/优先级）→ 方案出来按稿实现。
- 待做：全 App 逐页 UI 体检清单（层级/密度/配色/对齐/圆角/间距/图标/空状态/暗色），按 P0 页面优先（首页/课表/资料库/Agent 页/悬浮球/设置）。**→ 4.2.0 已出首版 `docs/UI体检清单.md`**（390×844 扫 22 页空态 + 内置真题示例，截图 `D:\资料哭\_qa\output\4.2.0\ui-sweep\`；满数据态与暗色未覆盖）。
- **→ 4.2.2 个人 Agent 页按 Mika「设置」页重做**（用户原话：Mika 里全是设置，不要聊天框）：`AgentPage.tsx` 改成设置列表——模型（当前模型名）/ 人格（默认）/ 记忆（N 条）/ 主动跟进（已开启·已关闭）/ 悬浮球（已开启·已关闭）/ Deadline 雷达；每行左图标 + 右灰字状态 + ›，点行进二级页（‹ 返回 + 系统返回键先回列表）。聊天框/输入框/审批卡/tabs/页头按钮整块删除；聊天只走悬浮球窗口（`FloatingBallWindow.tsx` 与安卓原生 `FloatingBallService.kt` 的「回到完整版」一并去掉）。
- **→ 4.3.0 个人 Agent 设置树补齐 Mika 同款**（用户：技能/消息渠道/MCP/手机操作/权限/高级/备份与数据/语言与外观/悬浮胶囊「全部弄上去」）：首页 16 行（模型 / 手机操作 / 权限 / 读取通知 / MCP 服务器 / 技能 / 消息渠道 / 让 AI 用资料哭 / 人格 / 记忆 / 悬浮胶囊 / 语言与外观 / 备份与数据 / 高级 / 关于资料哭 / Deadline 雷达）+ 顶部搜索设置 + 权限状态汇总；15 个二级页（数据存 `zlk.agent.mika.v1`，见 `src/lib/agent/mikaSettings.ts`、`src/agentSettings/*`）；强调色/外观三态/背景图/Logo 启动即生效（`mikaAppearance.ts`）；原生 `PhoneA11yBridge` 增 `isAccessibilityEnabled` / `openAccessibilitySettings`。仍只有设置、无聊天框。
- **→ 4.3.1 设置页去丑（用户：继续优化 UI 界面）**：`InfoRow` 改「标题+值一行、说明另起一行占满宽」；`SelectRow` 改整行全宽下拉不再截长选项；去掉重复标题（外观/外观、读哪些 App、连接方式、MCP 服务器、服务目录、消息渠道、备份与数据、悬浮胶囊 等）；模型页去套娃 `np-card` 与页尾重复横幅；主动跟进/后台提醒去套娃；Token 用量 tab 不折行；背景图/Logo 的「换回纯色背景 / 恢复默认」拆独立行；手机操作页/权限页/读取通知页/悬浮胶囊页/关于页文案与状态去重。整页长图 `D:\资料哭\_qa\output\4.3.0\full\*.png`。
- **→ 4.4.0 悬浮胶囊对齐 Mika `capsule/` 源码**（用户 4 点：沙僧头像突出、放大要真全屏、扇形入口学精髓、静置变淡与贴边隐藏）：① 头像换 `public/float-avatar.png` + 原生 `ic_float_avatar.png`（从 `app-icon.png` 裁掉白边、主体放大；球 40dp 内 38dp 圆形头像只留 1dp 白边，面板 28dp 同步）；② 原生 `toggleLargeCard` 改真全屏（`enterFullscreen/exitFullscreen`，窗口 `sw×sh @ 0,0`、去 8dp 留白与 24dp 圆角、隐藏缩放角标、header 让出状态栏 inset、再点还原放大前尺寸；原因：旧版被 `maxW=sw-16dp / maxH=min(816,sh-64) / 外层8dp padding / 24dp 圆角 / y 贴底` 夹成「接近全屏」）；③ 扇形菜单 `openArcMenu`（固定四格 + 隐藏，`capsule_entries` 保存 4 个入口，弧形按钮沿胶囊一侧展开）+ 二级设置页 `CapsuleEntriesPage`（自动出现 / 固定四个 / 长按直接说话 / 入口说明）；入口动作：`问这一屏`（`ZlkAccessibilityService.snapshotJson` → `FloatingBallLogic.screenSnapshotText` → 带屏幕上下文问模型）、`说话`（系统 `SpeechRecognizer`，没权限/不可用自动转打字）、`打字`（展开卡片聚焦输入框）、`常用任务`（三条只读提问弹层）、`新对话`（清历史并展开）、`教资料哭/打开资料哭`（回 App Agent 页）、`隐藏`（收起球并改通知动作「恢复胶囊」）；④ 静置 3 秒变淡到 `capsule_idle_opacity`（默认 40%，Mika `CapsuleFade.IDLE_MS=3000` 同款）；贴边自动收成半圆（`tuckBall/untuckBall`，整窗外移一半）；`FloatingBallBridge.setCapsuleConfig` + `floatingBall.ts syncCapsuleConfigToNative` 把设置从 Web 同步原生（启动与设置页改动都同步）；卡片大小四档按 `cardScaleFactor` 生效。**仍未做（如实）**：`全屏时隐藏胶囊` 的原生跨 App 全屏判定（仅保存设置未用于悬浮球）、`语音通话`、`小应用`、`看进度/看结果` 任务状态弧、常用任务自定义。Mika 源码中原文是「问这一屏」不是「问一问 / 读取此屏」。