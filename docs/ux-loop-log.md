# UX Loop 记录

> 每轮追加一条：处理了什么、根因、改了什么、门禁结果、下一条建议。

## UX-0004 · 判为误报 · 2026-12-14
- 位置：lib/diagnostics.ts:73
- 判定：installDiagnostics 有 installed 守卫，只在启动装一次，属于全局监听而非泄漏
- 处理：不改代码，台账关单

## UX-0006 · 判为误报 · 2026-12-14
- 位置：App.tsx:388
- 判定：App.tsx:480 有 return () => clearInterval(timer)，扫描漏看了清理
- 处理：不改代码，台账关单

## UX-0005 · 2026-12-14 22:29
- 处理：R1-storage-no-try（2 处）：localStorage 读写没有 try：隐私模式 / 存储满会直接抛错，整页白屏
- 位置：lib/examIndex.ts:124
- 根因：隐私模式下 localStorage 抛错会带崩调用方；改成局部兜底返回 Infinity
- 改动：src/lib/examIndex.ts,src/lib/examIndex.test.ts
- 验证：typecheck + 单测通过（typecheck=ok / unit=ok）
- 熔断：正常

## UX-0017 · 判为误报 · 2026-12-14
- 位置：App.tsx:1081
- 判定：28 处逐条核过：均在 try 内或走 safeStorage 封装（扫描只看了单行）；真未包 try 的 0 处
- 处理：不改代码，台账关单

## UX-0046 · 2026-12-14 22:38
- 处理：本地试卷 id 用 Date.now()，同一毫秒连存两次会互相覆盖，导完发现题库里没有
- 位置：src/components/PaperImport.tsx:105
- 根因：id 只用时间戳，同毫秒会撞主键；改成时间戳+随机后缀，并在保存入口加 busy 早退防连点
- 改动：src/lib/paperStore.ts,src/components/PaperImport.tsx,src/lib/paperStore.id.test.ts
- 验证：typecheck + 单测通过（typecheck=ok / unit=ok）
- 熔断：正常

## UX-0045 · 转设计决策 · 2026-12-14
- 位置：index.html:6
- 问题：D61-viewport-no-zoom（1 处）：禁用页面缩放，违反无障碍要求
- 待定：App 内阅读/PDF 有自研双指缩放，放开系统缩放会和自研手势打架；是否只为浏览器版放开需要你拍板

## UX-0047 · 2026-12-14 22:39
- 处理：导入页「重选」只清题目和标题，课程名、错误红字、逐题展开状态都留着，下一份卷子顶着上一份的残留
- 位置：src/components/PaperImport.tsx:176
- 根因：重选时把 course/sourceName/error/reviewOpen 一起重置，避免上一份卷子的状态污染下一次导入
- 改动：src/components/PaperImport.tsx
- 验证：typecheck + 单测通过（typecheck=ok / unit=ok）
- 熔断：正常

## UX-0048 · 2026-12-14 22:40
- 处理：批量删除录音用 window.confirm：安卓 WebView 标题是「127.0.0.1 说…」，样式割裂还阻塞渲染
- 位置：src/Recorder.tsx:1331
- 根因：原生 confirm 换成应用内 ConfirmSheet（复用全站弹层样式），确认文案明确不可撤销
- 改动：src/components/ConfirmSheet.tsx,src/Recorder.tsx
- 验证：typecheck + 单测通过（typecheck=ok / unit=ok）
- 熔断：正常

## UX-0049 · 2026-12-15 06:44
- 处理：录音页点「以后再说」后，每次点开始录音又弹整层模型下载；麦克风没授权还去触发系统权限框——用户看到的就是「闪一下、闪一下」
- 位置：src/Recorder.tsx start()、src-tauri/gen/android/.../MainActivity.kt PowerBridge
- 根因：模型弹层无「本次会话已拒绝」记忆；进原生录音前没查 RECORD_AUDIO
- 改动：src/Recorder.tsx（modelDeclinedRef、recordPermission 门控）、MainActivity.kt（recordPermission()）
- 验证：tsc ok / vitest 210 通过 / build ok
- 熔断：正常

## UX-0050 · 2026-12-15 06:48
- 处理：课表同节次两门课绝对定位互相覆盖，后渲染那门直接盖掉前一门，用户以为课丢了；浮动「切回本周」压着网格右下角
- 位置：src/TimetablePage.tsx:559、src/Timetable.css:106
- 根因：网格用 absolute + 同 top/height 渲染，没有重叠分列；回本周是 fixed 悬浮按钮
- 改动：src/lib/timetableOverlap.ts（新增）、src/TimetablePage.tsx、src/Timetable.css
- 验证：tsc ok / vitest 214 通过（新增 4 条重叠回归）/ build ok
- 熔断：正常

## UX-0051 · 2026-12-15 06:52
- 处理：删除资料集/彻底删除/删书架/删笔记/批量移入回收站共 6 处还在用 window.confirm，安卓 WebView 顶着「127.0.0.1 说…」
- 位置：src/App.tsx removeCollection/purgeDocument/DocumentsShelf/NotesPage onDelete/runBatchTrash×2
- 根因：全局没有可复用的确认入口，只能各自调原生 confirm
- 改动：src/lib/uiConfirm.ts（新增，Promise 化的全局确认入口）、src/components/ConfirmHost.tsx（新增宿主）、src/App.tsx
- 验证：tsc ok / vitest 218 通过 / build ok
- 熔断：正常

## UX-0052 · 2026-12-15 06:54
- 处理：试卷详情 header 写「47 题」，主按钮写「开始复习 20 题」，用户以为少题
- 位置：src/PaperLibrary.tsx:139/147
- 根因：header 用原卷总题数、按钮用本次可练题数，两个口径没说清
- 改动：src/PaperLibrary.tsx（题数不一致时补「可练 N 题」，按钮改「本次 N 题」）
- 验证：tsc ok / build ok
- 熔断：正常

## UX-0053 · 2026-12-15 06:55
- 处理：底部导航写死 #129bcd/#74787d/#fff/#f0f1f2，和全站 token 两套色
- 位置：src/LibraryRefresh.css:67
- 根因：历史页面自成一派，没接 theme.css
- 改动：src/LibraryRefresh.css（底色/分隔线/未选中文字/选中主色全部收 --wr-page/--wr-line/--wr-text-2/--wr-accent）
- 验证：tsc ok / build ok
- 熔断：正常（选中色由青转全站蓝，属可见变化，用户可否决）

## UX-0054 · 2026-12-15 06:56
- 处理：课表空状态只有「课表还是空的 / 还没有课程」，没有下一步
- 位置：src/TimetablePage.tsx:699
- 根因：空态只报状态没给动作
- 改动：src/TimetablePage.tsx（导入课表/手动加课两个按钮）、src/Timetable.css（.tt-empty-actions）
- 验证：tsc ok / vitest 218 通过 / build ok
- 熔断：正常

## UX-0055 · 2026-12-15 07:02
- 处理：剩 3 处原生弹窗——清空批注、清空阅读时长、教程视频打不开、阅读器导出失败
- 位置：src/AnnotationLayer.tsx:266、src/SettingsPage.tsx:155、src/PrivacyPage.tsx:118、src/App.tsx:1982
- 根因：子组件没有确认入口可复用；提示类只想到 window.alert
- 改动：前两处接 askConfirm；视频失败改按钮下红字链接；导出失败改阅读器内提示条（.reader-export-error）
- 验证：tsc ok / vitest 222 通过 / build ok；全仓已无 window.confirm/alert（ConfirmSheet 兜底除外）
- 熔断：正常

## UX-0056 · 2026-12-15 07:04
- 处理：没下语音模型时提示写「这台手机没有语音识别」，把原因甩给手机，用户不知道该下模型
- 位置：src/Recorder.tsx:872
- 根因：降级分支复用了别的分支文案
- 改动：src/Recorder.tsx（改成「没下语音模型，这轮只保存音频；要转文字，停录后在弹窗里下载」）
- 验证：tsc ok / build ok
- 熔断：正常

## UX-0057 · 2026-12-15 07:06
- 处理：1.0.100 旧解析器导入的卷子已存坏（46 题全简答），修了解析器也救不回来，详情页却没有任何说明
- 位置：src/PaperLibrary.tsx:127、src/lib/paperSanity.ts（新增）
- 根因：坏数据落库后与正常数据同形，只能靠特征识别后提示重导
- 改动：paperSanity.looksLikeLegacyParse（全卷简答 + 30% 题干含选项且含答案）+ 详情页提示条 + 4 条回归
- 验证：tsc ok / vitest 222 通过 / build ok
- 熔断：正常

## UX-0058 · 2026-12-15 07:08
- 处理：examIndex 那条测试在机器忙时偶发 5s 超时，被当成真失败
- 位置：src/lib/examIndex.test.ts:8
- 根因：动态 import 连带加载题库 JSON，默认 5s 不够；属测试基础设施问题，不是逻辑回归
- 改动：src/lib/examIndex.test.ts（超时放宽到 20s + afterEach 还原 stub）
- 验证：单跑 704ms 通过；全量 222 通过
- 熔断：正常

## UX-0059 · 2026-12-15 13:10
- 处理：录音前置项原来分三次弹（模型层 → 麦克风 → 电池），用户点来点去；每层只说一件事，不说怎么操作
- 位置：src/Recorder.tsx start()/startAndroid()、src/components/StartGuard.tsx（删）
- 根因：每类前置条件各自守一个门，被拆成三个弹窗；文案只讲「为什么」不讲「点哪里」
- 改动：新增 components/RecordReady.tsx（麦克风/电池/通知/模型四项一屏，逐项按钮 + 顶部一行操作说明）、PkgGate.css 清单样式；Recorder 改成首次开始弹一次清单，切回前台自动刷新勾选；麦克风仍没开时给准确设置路径；原生新增 requestRecordPermission() 直接拉系统授权框；删除 StartGuard 及其测试
- 验证：tsc ok / vitest 222 通过（RecordReady 4 条）/ build ok
- 熔断：正常

## UX-0060 · 2026-12-15 14:30
- 处理：资料库/书架工具栏四个纯图标（书=封面、田=网格、三横=列表、对勾=多选）没文字，用户看不懂对勾和书
- 位置：src/App.tsx L1453（reference-library-tools）、L1476（collection-toolbar）
- 根因：视图切换只靠 title/aria-label 传达含义，手机上既没 hover 也没读屏，图标语义不成立；同类工具在 1.0.86 就存在
- 改动：两处 view-switch 换成文字按钮「封面 / 网格 / 列表 / 选择」，role=group；App.css 增两条按钮宽度自适应（min-width 34px、字号 var(--fs-s)）
- 验证：tsc ok / vitest 222 通过 / npm run build ok；APK 解包命中「排列与选择」于 index-CAliV4ZX.js；versionCode 1111
- 熔断：正常

## UX-0061 · 2026-12-15 14:35
- 处理：录音「手机内录」卡片写「需系统授权 · 最长 5 小时」，把系统机制当卖点讲
- 位置：src/Recorder.tsx L113
- 根因：说明文字进产品界面，用户只关心能录多久
- 改动：desc 改为「最长 5 小时」
- 验证：tsc ok / vitest 222 通过 / build ok；APK 解包 index-DbCfZkf3.js 已无「需系统授权」，versionCode 1112
- 熔断：正常

## UX-0062 · 2026-12-15 15:05
- 处理：新增「我的资料」页，点头像/名字进入，可换头像、姓名、昵称、性别、年级、专业、简介
- 位置：新增 src/ProfileEditPage.tsx、src/ProfileEdit.css、src/lib/userProfile.ts；改 src/ProfilePage.tsx 头像与名字为入口
- 根因：我页头像和名字是写死的静态展示，用户没有任何可编辑入口
- 改动：白卡片 6 行 + 头像 88px；文本类走底部输入弹层（带字数与上限），性别/年级走胶囊选项；头像读图缩到 256px jpeg 再存，避免写爆 localStorage；脏数据在 normalizeProfile 清洗（非 data:image 头像、超长文本、越界性别年级）；弹层 createPortal 到 body，绕开页面切换动画的 transform 包含块（否则被 tabbar 盖住，已实拍复现）
- 验证：tsc ok / vitest 229 通过（新增 7 条 userProfile）/ build ok；真实 Chrome 390×844 截图：6 行、性别弹层完整可见、填昵称后行内回显、「我」页名字同步；APK 解包命中「我的资料」，versionCode 1113
- 熔断：正常

## UX-0063 · 2026-12-15 15:40
- 处理：把这几轮被挑出的毛病固化成属性测试 + 界面契约，不再靠「下次注意」
- 位置：新增 src/lib/propertyTestUtils.ts、paperParser.property.test.ts、scheduleLabels.property.test.ts、userProfile.property.test.ts、gridDensity.property.test.ts、uxCopyContract.test.ts、docs/ux-property-tests.md；课表文案收敛到 src/lib/scheduleLabels.ts
- 根因：此前只有样例式单测，覆盖不到「任意脏输入」；文案与交互决策只活在对话里，改一次退一次
- 改动：mulberry32 固定种子 + forAll（失败打印 seed/case）；四组不变量（解析/课表/资料/列数）；8 条源码契约（禁教程文案、排列按钮必须汉字、录音前置一张清单、「非本周」单一出口、日期不许 slice）；Timetable 改用 formatWeekLabel/formatDayTitle
- 真 Bug：clean() 先 trim 后截断，截断点落在空格会留尾空格，保存回读不相等 → 改为截断后再 trimEnd
- 验证：tsc ok / vitest 37 文件 253 条全绿（新增 24 条属性与契约）/ build ok；APK versionCode 1114
- 熔断：正常

## UX-0064 · 2026-12-16 01:20
- 处理：100 Bug 清扫——先写方案（每条给成因、能否避免、修法），再修本轮 27 条（docs/ux-bug-hunt-100.md）
- 位置：src/lib/timetable.ts、courseImport.ts、localStore.ts、storage.ts、paperStore.ts、userProfile.ts、src/App.tsx、TimetablePage.tsx、ProfileEditPage.tsx、ProfileEdit.css、App.css、theme.css、Recorder.tsx、components/PaperImport.tsx
- 根因：解析器只写常见格式不列语法（单双周/日期进位）；异步提交靠 state 防连点被穿透；IDB 封装没有 blocked/abort 门；文案与 token 没有门禁
- 改动：parseWeeks 支持单/双周；parseDate/parseStamp/parseYmd 构造后回读校验；非 WEEKLY 的 RRULE 给 warning；loadTerm 周数取整封顶 40；isBlock 校验 weekday 与 endSlot；localStore/storage 挂 onblocked、事务抛错关连接、新增 replaceQuestions 单事务先删后写；filterSensitive 归一全角/空白；阅读计时 Number 守卫；formatSize 补 GB；userProfile.clean 清控制字符；资料页已选项可再点取消、可移除头像；课表 blocks 惰性初始化不闪空态；PaperImport 加 ref 硬锁、先收尾再关弹层、手机端不放图片入口并删教程文案；Recorder 模型门关闭/完成后回到就绪清单并删死 ref；view-switch/头像角标改用主题 token（新增 --wr-on-accent）
- 验证：tsc ok；vitest 38 文件 268 条全绿（新增 bugfixBatch.test.ts 15 条）；npm run build ok；真实 Chrome CDP 复核资料页：性别再点一次显示「未填写」、重选回「男」；APK 解包 versionCode 1115，命中「只支持每周重复」「移除头像」，无「到电脑版导入」
- 产物：Windows 21,695,938 B（SHA256 28F19FD2…EAA1）；Android 70,301,971 B（versionCode 1115，SHA256 2C7549AA…7F7B）
- 熔断：正常

## UX-0065 · 2026-12-16 01:55
- 处理：试卷解析架构重建（docs/paper-parser-architecture.md）——调研 GitHub/社区后不再补正则，改分层管线：pdf.js 坐标聚行（两栏/上下标/字距）/ OCR box 排序 / 页眉页脚清洗 / 全角归一 / 顺序扫描选项 / 题号递增校验 / 题号顺延兜底 / 0 题诊断
- 位置：新增 src/lib/paperText.ts；重写 src/lib/paperParser.ts；src/components/PaperImport.tsx 去掉 MIN_QUESTIONS 硬门槛、0 题显示 report 原因
- 根因：旧 extractPdfText 把一页 text item 直接 join(' ')，坐标换行全丢；纯行级正则在压扁文本上只能猜；属性测试抓到 expandInline 行尾 \s* 把下一行题号吞进解析行、单 A. 开头题干被吞空
- 改动：layoutPdfPageItems（y 聚类/x 排序/字距补空格/上下标/两栏）；cleanPageFurniture（页码/密封线/跨页重复卷头/正文校名页眉）；normalizePaperText；expandInline 重写（答案/解析/大题粘行/行内选项/行内题号仅带标志才拆）；parseOptionLine 顺序扫描（大小写不敏感、A.甲B.乙 无空格、人名缩写不误切）；matchQuestionStart 支持 1./1、/1．/1)/第N题/中文第N题/(1)/①；acceptCandidate 递增校验 + 括号小问不切题；答案表回填；折行选项续行并回上项；扫描件文字层为空时渲染页面走 18766 OCR 兜底（≤24 页）；ParsedPaper 加 report
- 验证：tsc -b + npm run build ok；vitest 39 文件 298 条全绿（新增 paperParser.structure.test.ts 28 条 + property 全角化 150 例 / 前后空白 120 例）；Chrome --print-to-pdf 打 2 页真实 A4 试卷 spike：5 题 2 大题全对，D. A. G. / Tansley 折行还原，页眉页码不粘题干
- 熔断：正常

## 2026-12-16 专项清扫（1.1.17 待测）
- 处理：B023-B030 / B032-B033 / B038-B040 / B049 / B051 / B052 / B063-B069 / B071 / B074 / B076-B082 / B090 / B098 + 视觉 token 化 + 性能杂项
- 根因：OCR 结果转纯文本时丢了坐标框，orderOcrLines 只按 y 排序导致两栏串行；安卓导入用已废弃 DATA 列且单文件异常冒泡打断整批；ICS 先展开再收 EXDATE 且时区/取消状态未参与；课表 16 周被硬算到 18 周且拖拽未纳入返回键；录音模型下载另起弹窗、桌面探测超时自动弹窗、提示不消失；CSS 散落 800+ 硬编码色值。
- 改动：paperText/paperParser 栏分离与 OCR 坐标、ZlkOcr 桥；MainActivity 单文件隔离/全量扫描/safeFileName；courseImport 全量 VEVENT 归并；TimetablePage cancelSlide/importWarnings/精简弹层；Recorder 行内下载/去重/草稿签名/URL 回收；theme.css token + designTokens 门禁；App/PdfReader 状态与轮询优化。
- 验证：vitest 42 files（含 designTokens/paperVisual/courseImportFixes）全绿；npm run build 通过；Android :app:compileArm64ReleaseKotlin BUILD SUCCESSFUL。
- 遗留：B050 多选作答 schema、B075 巨型 effect 拆分、B040/B073/B086/B032 的 needs-human/design 项另记 backlog。

## 2026-12-16 专项清扫（1.1.18 待测）
- 处理：多选/不定项全链路（B050）；安卓 OCR 闭环（ML Kit bundled 中文识别 + LocalOcr.kt/ZlkOcr）；B034/B035/B037/B075/B084/B085/B087-B089/B096/B097/B099/B100；UX-0001/0003/0010/0018/0040/0043 等可访问性/健壮性项
- 根因：选择题 schema 只有单值 answer；安卓 OCR 只有前端桥占位没有原生实现；课表匹配用 contains、周数 null 语义混用；列表 key 用 index；导入前不校验空文件/尺寸且路径分隔符混用；确认框无焦点管理；发版状态手工常量
- 改动：paperBank/localStore/paperStore/paperParser/QuizRunner/QuizPage/PaperLibrary 多选全链路 + 测试；Android build.gradle.kts 加 ML Kit 中文识别、LocalOcr.kt、MainActivity 注册 ZlkOcr；timetable.ts 修短名匹配/parseWeeksDetail/sanitizeBlocks；filetypes.ts 收口 PAPER_ACCEPT/ICS_ACCEPT/docFamily/checkImportFile；localDocs.ts normalizePath/baseNameOfPath；App.tsx 导入前置拦截与路径/扩展名统一；Rust import_cached_file 空文件/尺寸/id/中文报错；storage.ts readJson；ConfirmSheet 焦点陷阱/Esc/焦点恢复；releaseStatus.ts + scripts/check-release.mjs + build-web 门禁；Recorder 大 effect 拆 3 个；全站 button 默认 type、focus-visible、prefers-reduced-motion、rAF 键盘监听、passive scroll
- 验证：vitest 42 files / 328 tests 全绿；tsc -b 通过；npm run build 通过（含发版门禁）；cargo check 通过；此前 Android :app:compileArm64ReleaseKotlin BUILD SUCCESSFUL
- 产物：未打包（用户未说「出包」）；版本号 1.1.18 待测
- 剩余：真机验证 ML Kit OCR 识别与 APK 体积/安装；UX 台账中宽泛扫描项（!important、as 强转、长列表虚拟化、contrast、缺 label/maxLength 等）仍需后续清理；UX-0045 viewport 缩放待拍板
- 熔断：正常

## UX-0066 · 2026-12-16
- 本轮处理：剩余 27 项 UX 欠账收尾（20 项修复 + 7 项定性为 design-decision）
- 根因：扫描项混杂真实缺口（输入上限/标签、静默失败、焦点环被覆盖、高分屏封面）与历史样式/类型声明模式；之前只标记未逐项处置
- 改动：App/PaperLibrary/QuizRunner/Recorder/PaperImport/TimetablePage 补 maxLength/aria-label；AddCoursePage/CourseDetail/PaperLibrary 删除补 askConfirm；CourseDetail/PkgGate/MobileAsrGate/Recorder/SubtitleOverlay 补 .catch；TimetablePage 泳道 role/tabIndex/Enter；covers.ts DPR 缩放；theme.css 提高 text-3 对比度；UxMotion/index/ReferenceRefresh/PaperLibrary/WeReadSkin/ProfileEdit/Timetable/Settings 统一焦点环；移除 will-change/autoFocus；storage.ts 改 Promise.all
- 验证：tsc -b 通过；vitest 42 files / 328 tests 全绿；npm run build 通过；cargo check 通过；docs/ux-bug-backlog.md open=0（design-decision=8）
- 下一条建议：无 P0/P1/P2/P3 open；安卓真机安装验收 OCR 与完整 APK 体积；用户明确「出包」后再打 1.1.18
- 熔断状态：正常

## OCR 出卷与多选闭环加固 · 2026-12-16
- 调研：ML Kit bundled 中文模型（官方文档 + Ente Photos 等社区方案对比 PaddleOCR ONNX），确认离线可用、无需 Play 服务下载；未动用 REA 抄代码，现有原生桥方案已满足离线壳成本约束。
- 修复：OCR 中文/全角标点按字拆空格自动去空格；原生桥 error 不再吞成「没认出来」；手机端支持多选/拍照多张试卷照片连续 OCR 合并出卷；大图两段式解码防 OOM。
- 多选/不定项：答案表支持压扁多题 `1.AB 2.ACD 3.BD`、范围 `1-5 A AB BCD C BD`、压缩 `1-5 ABCDA`；OCR 掉大题序号的「多项选择题」「不定项选择题」独立标题可正确开大题；练习题写错题本 id 与题库同步 id 统一（修复刷题结果对不上错题本/复习）。
- 验证：vitest 42 files / 334 tests 全绿（新增 6 条多选/OCR/ID 回归）；tsc -b 通过；npm run build 通过；Android Kotlin 编译 BUILD SUCCESSFUL。
- 未做：未出包（用户未明确说「出包」）；真机 OCR 识别率与安装包体积待设备验收。

## 二次自检（完美主义复查） · 2026-12-16
- 补修：独立大题标题正则收紧（必须带「题」或名词解释，避免正文「分析/计算」误开大题）；多选答案 token 上限扩到 A-H 全 8 项；无标准答案的客观题不再被当错误判分（只能看答案背题，不计入答对/答错与错题本）；PaperImport 支持 Esc 关闭且识别中防误关。
- 回归：新增 8 选项全选、无答案不可判分测试；全量 vitest 336 条通过，tsc/build 通过。
