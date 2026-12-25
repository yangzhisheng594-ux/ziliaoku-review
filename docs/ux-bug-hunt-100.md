# 资料哭 100 Bug 清扫方案

日期：2026-12-16 ｜ 基线：1.1.14（分支 fix/1.0.100-review）
规则：每行一个可验证缺陷；「状态」= 已修 1.1.15 / 待修 / 设计拍板。级别 P1 影响数据或主流程，P2 影响体验或边界，P3 细节。

## A. 数据 / 存储 / 状态机（22）

| 编号 | 级别 | 位置 | 问题 · 为什么会造成 | 以后能避免吗 | 状态 |
|---|---|---|---|---|---|
| B001 | P1 | src/lib/timetable.ts:72 | `parseWeeks` 不认单/双周：「1-16单周」每个 chunk 都变成 NaN 被 `continue`，整串解析不出→返回 null→被当「每周都上」，单周课显示在双周。根因：只写了「范围 + 单值」两种语法，没给解析器做语法用例。 | 能：解析器按语法表写白盒用例 + 属性测试 | 已修 1.1.15 |
| B002 | P1 | src/lib/timetable.ts:120 | `parseDate` 直接 `new Date(y,m-1,d)`，2026-02-30 自动进位成 3-2，开学日和后继周次全错。根因：JS Date 构造器宽松，代码没做回读校验。 | 能：日期一律「构造后回读三段」 | 已修 1.1.15 |
| B003 | P1 | src/lib/courseImport.ts:83 | `parseStamp` 同 B002：DTSTART 里的 20260230 会进位。同一坑复制了三份。 | 能：抽公共 `makeStrictDate` | 已修 1.1.15 |
| B004 | P1 | src/lib/courseImport.ts:336 | `parseYmd` 同上（X-ZLK-TERM-START 脏日期进位，整学期错位）。 | 能：同上 | 已修 1.1.15 |
| B005 | P1 | src/lib/courseImport.ts:235 | `FREQ=DAILY/MONTHLY/YEARLY` 的 RRULE 走 `step=0` 单次分支，被静默当成一节课，没有 warning。根因：只写了 WEEKLY 分支，else 拿来当「无规则」。 | 能：else 分支显式区分「无规则」和「不支持」 | 已修 1.1.15 |
| B006 | P1 | src/lib/localStore.ts:139 | `openDatabase` 没挂 `onblocked`：版本升级被另一标签页/旧连接占住时 Promise 永不 settle，录音/题库页永远停在加载态，也没有报错。 | 能：IDB 封装必须处理 onblocked | 已修 1.1.15 |
| B007 | P2 | src/lib/storage.ts:67 | `requestResult` 建事务同步抛错时 db 未 close（同坑在 localStore 也有一份 B020）；storage 的 openDatabase 已挂 onblocked，但异常路径漏了释放连接。 | 能：try/catch close 后 rethrow | 已修 1.1.15 |
| B008 | P1 | src/lib/localStore.ts:151 | `requestResult` 每次 put 都 `openDatabase()` 新开连接；导一份 100 题的卷子并发开 100+ 连接，低端机直接 blocked。 | 能：批量写走单事务 | 已修 1.1.15 |
| B009 | P2 | src/lib/paperStore.ts:65 | `syncLocalPaperQuestions` 先 `Promise.all(remove)` 再 `Promise.all(put)`，两个阶段不同事务；杀进程/报错会留下「卷子在、题没了」。 | 能：同事务「先清后写」 | 已修 1.1.15 |
| B010 | P2 | src/lib/localStore.ts:276 | `filterSensitive` 用小写 includes 但没归一：加空格「加 微 信」、全角「ｖｘ：」都能绕过。 | 能：匹配前归一化（去空白 + 全角转半角） | 已修 1.1.15 |
| B011 | P2 | src/App.tsx:1941 | 阅读计时 `(byDoc[id] \|\| 0) + delta`：存储被写脏成字符串时 `+` 变拼接，数据越写越坏。 | 能：先 `Number(...)` + `Number.isFinite` 守卫 | 已修 1.1.15 |
| B012 | P2 | src/App.tsx:155 | `pageHistory` 每次 setPage push、从不封顶，长时间用数组无限长。 | 能：保留最近 N 条 | 已修 1.1.17 |
| B013 | P2 | src/App.tsx:178 | `viewMode` 不持久化，冷启动永远回 'cover'，用户选的列表/网格每次都丢。 | 能：和书架顺序一样存 prefs | 已修 1.1.17 |
| B014 | P2 | src/App.tsx:1952 | `reading-seconds` 按天累积永不裁剪，一年 365+ 个键。 | 能：只留最近 90 天 | 已修 1.1.17 |
| B015 | P2 | src/lib/timetable.ts:186 | `loadTerm.totalWeeks` 只判 `>0`，不取整不设上限；手改 1.5 / 999999 会直接生效，周导航失控。 | 能：按天数封顶（1–40） | 已修 1.1.15 |
| B016 | P2 | src/PdfReader.tsx:720 | `saveProgress` 写了 `mode`，加载时只恢复 `zoom`，mode 是死数据；类型/注释/行为三处不一致。 | 能：要么读回、要么从类型删掉 | 已修 1.1.17 |
| B017 | P3 | src/App.tsx:142 | `formatSize` 只有 B/KB/MB，≥1GB 显示「1536.0 MB」。 | 能：补 GB 分支 | 已修 1.1.15 |
| B018 | P3 | src/lib/userProfile.ts:37 | `clean` 不剔换行/控制字符，昵称写「a\nb」会把「我」页单行撑断。 | 能：控制字符统一替换成空格 | 已修 1.1.15 |
| B019 | P2 | src/ProfileEditPage.tsx:92 | 性别/年级胶囊点中后不能再点取消（只能改选不能清空）；已有头像无「移除头像」入口。 | 能：再点一次取消 + 加移除按钮 | 已修 1.1.15 |
| B020 | P2 | src/lib/localStore.ts:151 | `requestResult` 里 `db.transaction` 同步抛错时不 close db，连接泄漏。 | 能：try/catch close 后 rethrow | 已修 1.1.15 |
| B021 | P2 | src/App.tsx:390 | 资料导入页 800ms 轮询只在页面隐藏时跳过，没有待导入任务也不停。 | 能：无任务/连续空转后降频 | 已修 1.1.17 |
| B022 | P2 | src/lib/paperStore.ts:48 | `tags` 由 sectionTypes 映射，未知题型产出 undefined 混入 `string[]`。 | 能：过滤空值 | 已修 1.1.17 |

## B. 课表 / ICS 导入（18）

| 编号 | 级别 | 位置 | 问题 · 为什么会造成 | 以后能避免吗 | 状态 |
|---|---|---|---|---|---|
| B023 | P2 | src/lib/courseImport.ts:145 | `endSlotFromTime` 用 `< minutes + 5` 判结束，恰好在上课前 1 分钟结束的课会少算一节。 | 能：按「结束时间过整点后边界」判定 | 已修 1.1.17 |
| B024 | P2 | src/lib/courseImport.ts:135 | `slotFromTime` 只在课前 35 分钟内认；07:00 早课整门被跳，只留一条 warning。 | 能：放宽首节前置窗口 | 已修 1.1.17 |
| B025 | P2 | src/lib/courseImport.ts:303 | `mergeBlocks` 同 key 合并只保留先到的 teacher/room，换教室后仍显示旧教室。 | 能：同 key 以「后到」覆盖地点 | 已修 1.1.17 |
| B026 | P2 | src/lib/courseImport.ts:243 | 无 COUNT/UNTIL 的 RRULE 固定生成 400 次，远超学期周数，weeks 字符串被拉爆。 | 能：上限取 totalWeeks | 已修 1.1.17 |
| B027 | P2 | src/lib/courseImport.ts:294 | EXDATE 只按 SUMMARY 归类，同名的两门课停课会串到另一门。 | 能：先按 UID 再退 SUMMARY | 已修 1.1.17 |
| B028 | P2 | src/lib/courseImport.ts:236 | 不处理 `STATUS:CANCELLED` / `RECURRENCE-ID`，教务取消的课照样导进来。 | 能：跳过 CANCELLED，RECURRENCE-ID 覆盖 | 已修 1.1.17 |
| B029 | P2 | src/lib/courseImport.ts:83 | DTSTART 的 `TZID` 参数被忽略，直接按本机时区造 Date；手机不在国内时课次全偏。 | 能：用 Intl 按 TZID 换算 | 已修 1.1.17 |
| B030 | P2 | src/lib/timetable.ts:94 | `runsInWeek` 每次调用都重解析 weeks 字符串并 new Set；78 格渲染每格扫全表 = 几百次解析/帧。 | 能：按 blocks 建一次缓存 Map | 已修 1.1.17 |
| B031 | P2 | src/TimetablePage.tsx:115 | `blocks` 初值 `[]`，mount 后 effect 再 `setBlocks`；首帧渲染空态「还没有课」再跳成课程，视觉闪一下。 | 能：`useState(() => loadBlocks())` | 已修 1.1.15 |
| B032 | P2 | src/TimetablePage.tsx:102 | 返回键拦截清单没覆盖拖拽/预览态：拖到一半按返回留下脏态。 | 能：把 dragging 纳入返回处理 | 已修 1.1.17 |
| B033 | P2 | src/TimetablePage.tsx:166 | `maxWeek` 最低 18：16 周学期永远能翻到 2 周空白页。 | 能：下限取 max(实际周, 当前周, 1) | 已修 1.1.17 |
| B034 | P2 | src/lib/timetable.ts:219 | `matchCourseName` 用 contains：「英语」会命中「大学英语（四）」，同名短课错配。 | 能：全等优先 + 最短长度阈值 | 已修 1.1.18（待测） |
| B035 | P3 | src/lib/timetable.ts:147 | `weekSchedule` 对 weekday 越界静默丢弃，脏数据不报错。 | 能：过滤时计数并回报 | 已修 1.1.18（待测） |
| B036 | P3 | src/lib/timetable.ts:195 | `isBlock` 不校验 `endSlot ≥ startSlot`，坏数据算出负高度卡片。 | 能：补一条范围校验 | 已修 1.1.15 |
| B037 | P3 | src/lib/timetable.ts:72 | `parseWeeks` 的 `null` 同时表示「没写周次」和「写错了」，调用方无法区分，垃圾输入静默变每周。 | 能：改为返回 `{weeks, invalid}` 结构 | 已修 1.1.18（待测） |
| B038 | P3 | src/TimetablePage.tsx:139 | 导入多条 warning 只展示 `warnings[0]`，其余静默。 | 能：展示「N 条提示，点开看」 | 已修 1.1.17 |
| B039 | P3 | src/courseImport.ts:303 | 合并 key 不含教师，同一时间同一地点两位老师（单双周）会被并成一条丢老师。 | 能：key 纳入 teacher 或 weeks 互补判断 | 已修 1.1.17 |
| B040 | P3 | src/TimetablePage.tsx:656 | 「导入课表说明」还是一个带长说明的弹窗（「不爬教务系统，用 ICS 文件导进来」），属于用户明令禁止的教程文案。 | 能：文案契约测试覆盖所有 guide 弹窗 | 已修 1.1.17 |

## C. 试卷 / 解析 / 题库（20）

| 编号 | 级别 | 位置 | 问题 · 为什么会造成 | 以后能避免吗 | 状态 |
|---|---|---|---|---|---|
| B041 | P1 | src/components/PaperImport.tsx:93 | 粘贴识别没有 ref 硬锁：`setBusy(true)` 还没重渲染时连点两次，会 `persist` 两次，题库出现两份同卷。 | 能：所有异步提交入口统一 ref 锁 | 已修 1.1.15 |
| B042 | P1 | src/components/PaperImport.tsx:45 | `ingest` 同样可重入（busy 期间重选文件 / PkgGate onDone 回灌），并发两份 persist。 | 能：同上 | 已修 1.1.15 |
| B043 | P2 | src/lib/paperParser.ts:63 | `splitInlineOptions` 全局匹配 `A.`–`H.`，选项文字里出现「B. 」样式（化学式、人名缩写）会被误切。 | 能：要求候选字母递增 + 行首/空白边界 | 已修 1.1.16 |
| B044 | P2 | src/lib/paperParser.ts:84 | `expandInline` 拆行内选项要求前面有空白；PDF 抽出「题干A.甲B.乙」不拆，整题退化成一道简答。 | 能：补无空格边界规则 + 回归样例 | 已修 1.1.16 |
| B045 | P2 | src/lib/paperParser.ts:14 | `QUESTION_RE` 只认阿拉伯数字，中文「第一题」「（1）」题号不识别。 | 能：题号语法表补中文数字/括号 | 已修 1.1.16 |
| B046 | P2 | src/lib/paperParser.ts:16 | `ANSWER_RE` 不认「答案 A」「答案:A」变体，答案被并进题干。 | 能：补白盒用例 | 已修 1.1.16 |
| B047 | P2 | src/lib/paperParser.ts:13 | 大题标题限 24 字，带分值说明的长标题认不出，整段 fallback 成简答。 | 能：放宽长度 + 按「大题/题号」结构判定 | 已修 1.1.16 |
| B048 | P2 | src/lib/paperParser.ts:206 | 一个题都没认出来时把整份文本塞成一道简答题（连页眉页码一起），等于造假题。 | 能：0 题时明确报「没识别出题目」 | 已修 1.1.16 |
| B049 | P2 | src/lib/paperStore.ts:37 | 本地 txt/图片导入的卷子 `format` 被三元写成 `'pdf'`（只分了 docx / 其他），详情页来源格式错误。 | 能：类型扩成 `'word' \| 'pdf' \| 'txt'` 并如实标注 | 已修 1.1.17 |
| B050 | P2 | src/lib/paperStore.ts:90 | `answerIndex` 取答案首字符：多选「AB」只认 A，答案写「选C」直接 -1。 | 能：解析字母集合 + 支持「选C」 | 已修 1.1.18（待测） |
| B051 | P2 | src/lib/paperStore.ts:100 | `byLetter` 用 `option.startsWith(letter)`：选项文本自身以 A 开头（无字母前缀）时误判。 | 能：仅认「A.」「A、」「A 」前缀 | 已修 1.1.17 |
| B052 | P2 | src/lib/paperParser.ts:217 | `extractPdfText` 最多 80 页，超出部分静默截断；200 页真题只进前 80 页且无提示。 | 能：截断时回传「已截断到 80 页」 | 已修 1.1.17 |
| B053 | P2 | src/components/PaperImport.tsx:116 | 文件框 `accept` 含 `image/*`，但手机端点图片必报「手机版不支持图片 OCR」——入口允许、结果拒绝，反直觉。 | 能：手机端 accept 去掉图片 | 已修 1.1.15 |
| B054 | P2 | src/components/PaperImport.tsx:70 | 报错文案「到电脑版导入，或粘贴文字」是教程式说明，用户明令 APP 不写这类话。 | 能：文案契约测试覆盖 | 已修 1.1.15 |
| B055 | P3 | src/lib/paperParser.ts:196 | 题干合并多行直接 `join('\n')`，PDF 页眉页脚「第 3 页 共 5 页」会粘进题干。 | 能：合并时过滤页码/页眉行 | 已修 1.1.16 |
| B056 | P3 | src/lib/paperParser.ts:53 | 人名缩写只认大写字母，小写 `c. R. A.` 会被 `OPTION_RE` 误当选项切走。 | 能：选项判定加「前一个字母/后一个选项」约束 | 已修 1.1.16 |
| B057 | P3 | src/lib/paperParser.ts:14 | 全角数字「１．」题号要先经半角归一才认，归一顺序散落在多处，漏一处就断题。 | 能：入口统一归一一次 | 已修 1.1.16 |
| B058 | P3 | src/lib/paperStore.ts:100 | 判断题答案写「对/错/√/×」之外（如「正确」）返回 -1，判分为「未作答」。 | 能：判断题答案词表补全 | 已修 1.1.17 |
| B059 | P3 | src/lib/paperParser.ts:206 | 题干里保留「（ ）」「（  ）」全/半角混用，做题页显示不统一。 | 能：渲染时统一归一 | 已修 1.1.16 |
| B060 | P3 | src/lib/paperParser.ts:196 | 解析不改写原文本，PDF 里的连字/软换行残留「-」破词。 | 能：行尾连字符合并规则 | 已修 1.1.17 |

## D. 录音 / 转写（16）

| 编号 | 级别 | 位置 | 问题 · 为什么会造成 | 以后能避免吗 | 状态 |
|---|---|---|---|---|---|
| B061 | P1 | src/Recorder.tsx:1629 | 录音就绪清单里点「下载模型」→ 关掉模型弹窗（以后再说/关闭）后，RecordReady 已被 `setReady(null)` 关掉，用户面对空白页，得重新点一次录音。`modelDeclinedRef` 写了但全文件从没读过（死代码）。 | 能：关掉模型门后按当前状态重开清单；删死 ref | 已修 1.1.15 |
| B062 | P1 | src/Recorder.tsx:1610 | 模型下载完成 `onDone` 后同样不回到清单（`ready` 为 null），文案还写着「重新打开录音页就能用」——逼用户退出重进。 | 能：onDone 后 `setReady(readReady())` 回到清单 | 已修 1.1.15 |
| B063 | P2 | src/Recorder.tsx:369 | 清单打开时 1.2s 轮询无超时：用户停在清单页锁屏/放一夜，interval 一直打原生桥。 | 能：页面隐藏暂停、30s 后降到 5s | 已修 1.1.17 |
| B064 | P2 | src/Recorder.tsx:423 | 桌面 sidecar 探测 60s 未就绪就自动 `setPkgGate(true)`，用户在看别的会被突然弹窗打断。 | 能：改成行内提示 + 手动按钮 | 已修 1.1.17 |
| B065 | P2 | src/Recorder.tsx:461 | 相邻重复句去重比较原文整句，引擎重复回吐只差标点就漏掉，转写里出现双句。 | 能：去标点/空白后再比 | 已修 1.1.17 |
| B066 | P2 | src/Recorder.tsx:405 | 草稿恢复把 `elapsedMs` 直接当 `durationMs`，没按最后一行时间戳兜底，崩溃录音可能显示 0 秒。 | 能：`max(elapsedMs, lastLineOffset)` | 已修 1.1.17 |
| B067 | P2 | src/Recorder.tsx:102 | `loadSpeakerNames` 不校验 JSON 形状，存进数组/对象会被当字符串读出乱码。 | 能：同 userProfile 一样做 normalize | 已修 1.1.17 |
| B068 | P2 | src/Recorder.tsx:728 | 草稿 20s 定时器签名只看数量；同一位置改一个错字（不改条数）不触发落盘，强杀后丢修改。 | 能：签名纳入文本内容哈希 | 已修 1.1.17 |
| B069 | P2 | src/Recorder.tsx:1617 | 模型门「以后再说」的按钮文案（用户原话是「稍后再说」）与 RecordReady 引导重复，又是二次弹窗。 | 能：清单内联显示下载项，不另起弹窗 | 已修 1.1.17 |
| B070 | P2 | src/Recorder.tsx:712 | 到达单次上限自动结束的判断在 200ms 定时器里；`stopRef.current` 落库失败时已加闸门，但界面无任何「保存失败」提示。 | 能：失败走 error 栏 | 已修 1.1.17 |
| B071 | P2 | src/Recorder.tsx:435 | 卸载只 revoke `audioUrlRef` 当前一个 URL，之前播放过的 blob URL 泄漏到页面关闭。 | 能：URL 集合逐个 revoke | 已修 1.1.17 |
| B072 | P3 | src/Recorder.tsx:881 | 系统识别回退时提示「系统语音识别这一轮不保存音频」只在开始时闪一次，结束页没有标记，用户会以为音频在。 | 能：列表条目加「无音频」标记 | 待修 |
| B073 | P3 | src/Recorder.tsx:1648 | 模式卡 desc 与标题语义重叠（「最长 5 小时」等），字号小且 4 张卡里只有选中卡有勾，扫读成本高。 | 能：视觉层收敛，交 Lovart 出方案 | 设计拍板 |
| B074 | P3 | src/Recorder.tsx:1610 | 移动端模型门里 `onDone` 事件可能被订阅重复触发（ready 回调无幂等），下载完可能连进两次。 | 能：onDone 走 ref 幂等闸门 | 已修 1.1.17 |
| B075 | P3 | src/Recorder.tsx:391 | 大 effect 把加载、草稿恢复、引擎探测混在一起，依赖 `[load, refreshEngine, applyEngine, isAndroid]`，任一变化全部重跑。 | 能：拆成 3 个 effect | 已修 1.1.18（待测） |
| B076 | P3 | src/components/MobileAsrGate.tsx:66 | 提示文案「下不动就换 Wi-Fi 或过会儿重试；主源失败会自动换镜像源。」是教程式长句。 | 能：删到只留一句 | 已修 1.1.17 |

## E. 导入 / 文件 / 原生桥（14）

| 编号 | 级别 | 位置 | 问题 · 为什么会造成 | 以后能避免吗 | 状态 |
|---|---|---|---|---|---|
| B077 | P1 | src-tauri/../MainActivity.kt:471 | `importPaths` 整个 for 循环包在一个 try 里，一个文件抛异常就停掉后面全部文件（`acceptFiles` 却是逐个 try）。 | 能：循环体内单文件 try/catch | 已修 1.1.17 |
| B078 | P2 | MainActivity.kt:405 | MediaStore 的 `DATA` 列 Android 11+ 可能为 null，`consider` 里 `file.length()<=0` 会跳过，仍落回慢目录扫描。 | 能：用 `openFileDescriptor` 判大小 | 已修 1.1.17 |
| B079 | P2 | MainActivity.kt:425 | 只有 `found.size < 50` 才补扫目录；用户文件在 50–200 之间时部分新文件扫不到（用户反馈的「只能显示 800 个文件」同源）。 | 能：始终按 mime 扫 MediaStore 全量 | 已修 1.1.17 |
| B080 | P2 | MainActivity.kt:481 | 文件名 `.takeLast(180)` 按 UTF-16 code unit 切，可能切在 emoji/代理对中间产出乱码名。 | 能：按 codePoint 截断 | 已修 1.1.17 |
| B081 | P2 | MainActivity.kt:520 | 同上另一处文件名截断。 | 能：同上 | 已修 1.1.17 |
| B082 | P2 | src/lib/links.ts:8 | `NETDISK_URL` 是 `https://pan.baidu.com/` 占位，点网盘链接跳百度首页。 | 能：链接配置化并加 lint 禁占位 | 已修 1.1.17 |
| B083 | P2 | src/components/PaperImport.tsx:20 | `persist` 成功后先 `onClose()` 卸载组件，再在 `finally` 里 `setBusy(false)`，卸载后 setState。 | 能：先完成 state 收尾再回调 onClose | 已修 1.1.15 |
| B084 | P2 | src/lib/filetypes.ts | 文件类型判定与 accept 字符串在多处手写、各写各的（`PaperImport`/书架/资料库），加一种类型要改 N 处，已经出现手机端接收图片却拒绝识别。 | 能：收口到 filetypes 单一真源 | 已修 1.1.18（待测） |
| B085 | P2 | src/lib/localDocs.ts | 导入资料只遍历一层目录/忽略隐藏文件规则分散，路径分隔符 Windows `\` 与 POSIX `/` 混用，前端只按 `/` split。 | 能：统一 `normalizePath` | 已修 1.1.18（待测） |
| B086 | P3 | MainActivity.kt | `FilesBridge.scan()/acceptFiles()/importPaths()`、LocalAsr、悬浮字幕服务全部零 JVM 单测，只能真机点。 | 能：加 Robolectric/JVM 测试（需装依赖，等拍板） | 设计拍板 |
| B087 | P3 | src-tauri/src/lib.rs | Rust 命令层没有对路径越界/空文件做统一校验，错误信息原样透传英文给前端。 | 能：统一错误码 + 中文文案映射 | 已修 1.1.18（待测） |
| B088 | P3 | src/lib/storage.ts | 存储读写的 `JSON.parse` 各自 try/catch，有些返回 null 有些返回默认值，行为不统一。 | 能：收口 `readJson(key, fallback)` | 已修 1.1.18（待测） |
| B089 | P3 | src/lib/localDocs.ts | 0 字节文件/超大文件没有前置提示，导入后才失败。 | 能：选择前判大小 | 已修 1.1.18（待测） |
| B090 | P3 | src/App.tsx:341 | `importLocalDocs` 的 10s 兜底 `setTimeout` 没保存 id，组件卸载后仍可能触发 setState。 | 能：存 timer id 并在 cleanup 清掉 | 已修 1.1.17 |

## F. UI / 文案 / 无障碍 / 视觉系统（10）

| 编号 | 级别 | 位置 | 问题 · 为什么会造成 | 以后能避免吗 | 状态 |
|---|---|---|---|---|---|
| B091 | P2 | src/App.css:1031 | 1.1.11 新加的 `.view-switch button.active` 写死了 `#e9f0ea/#4e7b59`，违反「禁止新硬编码色值」，也偏离全站唯一强调色。 | 能：改用 `--wr-accent-weak` / `--wr-accent` token | 已修 1.1.15 |
| B092 | P2 | src/ProfileEdit.css | `.profile-avatar-cam` 写死 `#fff`，暗色主题下不跟随主题。 | 能：用 `var(--wr-on-accent)`（新增在 theme.css） | 已修 1.1.15 |
| B093 | P2 | src/theme.css | 全站 CSS 仍有 1284 个 hex + 162 个 rgba 硬编码（最重的 ReferenceRefresh.css 256 hex、App.css 240 hex），没有 token 门禁，每次新写样式都在加债。 | 能：加 stylelint 门禁 + 分批收敛 | 已修 1.1.17 |
| B094 | P2 | src/*.css | z-index 出现 22 个散值（0…9999），没有层级 token，弹窗被盖/盖错只能一个个试。 | 能：定 `--z-*` 阶梯并替换 | 已修 1.1.17 |
| B095 | P2 | src/*.css | 69 处固定 `font-size: Npx` 不随系统字号缩放，老人模式/大字模式无效。 | 能：收敛到 `--wr-fs-*` + rem | 已修 1.1.17 |
| B096 | P2 | src/TimetablePage.tsx:574 | 列表 key 用 index；增删课程后 React 复用错行，勾选/动画状态串行。 | 能：用稳定 id | 已修 1.1.18（待测） |
| B097 | P3 | src/components/PaperLibrary.tsx:705 | 同 B096：列表 key=index 共 13 处（EasterEgg/AddCourse/Epub/PaperLibrary/PdfReader/Recorder/Skeleton/Timetable）。 | 能：统一 key 规则并进 review 清单 | 已修 1.1.18（待测） |
| B098 | P2 | src/Recorder.tsx:1644 | `hint` 用 `role="status"` 但提示一闪而过无停留，视障读屏和普通用户都来不及看。 | 能：保留 4s 或重要提示改 alert | 已修 1.1.17 |
| B099 | P3 | src/components/ConfirmSheet.tsx | 确认弹层没有焦点陷阱，Tab 能跑到背后页面；关闭后焦点不回触发按钮。 | 能：统一 Dialog 基座 | 已修 1.1.18（待测） |
| B100 | P3 | src/App.tsx:81 | `RELEASE_STATUS='待测'` 靠手动改，发版脚本不校验，容易把待测包当稳定版发出去。 | 能：打包脚本读 releaseNotes 状态并阻断 | 已修 1.1.18（待测） |

---

## 1.1.15 已修批次（共 27 条，含 tests：bugfixBatch.test.ts 15 条）

- **解析正确性**：B001 单双周、B002–B004 日期回读校验、B005 非 WEEKLY 警告、B015 totalWeeks 封顶、B036 isBlock 校验
- **存储可靠性**：B006/B007 onblocked、B008/B009 单事务整卷替换、B020 连接释放、B010 敏感词归一
- **交互竞态**：B041/B042/B083 导入卷硬锁与卸载后 setState
- **数据与格式**：B011 阅读计时守卫、B017 formatSize GB、B018 clean 控制字符
- **录音引导**：B061/B062 模型门关闭/完成后回到就绪清单，删死代码
- **文案与视觉**：B053/B054 手机端图片入口与报错、B031 课表首帧闪空、B019 资料页取消/移除头像、B091/B092 CSS token

## 为什么这些 bug 会反复出现（系统层总结）

1. **解析器只写「常见格式」不做语法表**：单双周、中文题号、TZID 都是同一类——没先列语法，写一半就上线。→ 以后解析器先写语法用例表 + 属性测试。
2. **异步提交没有硬锁**：靠 `busy` state 防连点，state 更新是异步的，双击必穿透。→ 所有提交入口用 ref。
3. **存储封装没有失败态**：onblocked / 事务抛错 / 先删后写，都是「正常路径能跑」但异常路径挂死。→ IDB 封装补 blocked/abort 两个门。
4. **文案没有契约测试**：教程式说明写完就进包了。→ 已有 `uxCopyContract.test.ts`，继续往里加。
5. **样式没有 token 门禁**：手写 hex 一次两次看不出来，累积 1284 个。→ 新写样式必须变量，lint 拦。

