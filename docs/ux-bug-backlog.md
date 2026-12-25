# UX Bug 台账

> 由 `scripts/loop/ux-loop.mjs` 维护。一轮只允许认领一条；改完跑 `verify` 再 `done`。
> 状态可取：open / claimed / resolved / needs-human / design-decision。

| ID | 优先级 | 类型 | 状态 | 位置 | 问题 | 备注 |
| --- | --- | --- | --- | --- | --- | --- |
| UX-0001 | P2 | A | resolved | AddCoursePage.tsx:144 | R5-button-no-type（185 处）：见报告 | 已修 1.1.18：全站 252 个 <button> 补默认 type="button"，不再误触发表单提交｜scripts 批量校验 tsc/vitest |
| UX-0002 | P2 | A | resolved | AddCoursePage.tsx:151 | R17-input-no-max（37 处）：文本输入没有 maxLength：粘贴超长内容会撑爆布局/存储 | scan；共 37 处，首例在这里 | 已修（1.1.18 收尾）：全站文本输入/文本域补 maxLength，扫描 0 个文本输入缺上限 |
| UX-0003 | P2 | A | resolved | AddCoursePage.tsx:169 | R6-index-key（13 处）：key 用数组下标：列表增删后 React 会复用错节点，输入框/动画串位 | 已修 1.1.18：13 处 index key 全部换稳定 key（Timetable/PaperLibrary/Recorder/Epub/AddCourse/Skeleton 等） |
| UX-0004 | P1 | A | resolved | lib/diagnostics.ts:73 | R3-listener-leak（4 处）：addEventListener 没有配套 removeEventListener：重复进入会叠加监听 | 误报：installDiagnostics 有 installed 守卫，只在启动装一次，属于全局监听而非泄漏 |
| UX-0005 | P1 | A | resolved | lib/examIndex.ts:124 | R1-storage-no-try（2 处）：localStorage 读写没有 try：隐私模式 / 存储满会直接抛错，整页白屏 | 隐私模式下 localStorage 抛错会带崩调用方；改成局部兜底返回 Infinity｜src/lib/examIndex.ts,src/lib/examIndex.test.ts |
| UX-0006 | P1 | A | resolved | App.tsx:388 | R2-timer-leak（1 处）：useEffect 里起了定时器，但没有清理：切页后仍会 setState（内存泄漏 + 报错） | 误报：App.tsx:480 有 return () => clearInterval(timer)，扫描漏看了清理 |
| UX-0007 | P2 | A | design-decision | CoverPolish.css:10 | D30-important（162 处）：!important 覆盖，样式不可预测 | scan；共 162 处，首例在这里 | 审阅：为历史样式覆盖层的级联策略（CoverPolish/WeReadSkin 等），集中清理风险大于收益；保留并加门禁防新增 |
| UX-0008 | P2 | A | design-decision | AnnotationLayer.tsx:221 | D08-ref-write-in-render（126 处）：render 期间写 ref，StrictMode 下行为不确定 | scan；共 126 处，首例在这里 | 审阅：大多在事件处理器/effect 内；剩余顶层为 latest-ref 同步模式，未发现并发渲染错误，新增代码改用 callback ref/useEffect |
| UX-0009 | P2 | A | design-decision | App.css:9 | D32-touch-target-small（82 处）：触控目标小于 44px：手指点不准 | scan；共 82 处，首例在这里 | 审阅：多为课表网格/工具条/分页等紧凑控件，部分已用伪元素扩热区；统一 44px 会破坏密集布局，保留设计取舍 |
| UX-0010 | P2 | A | resolved | App.css:26 | D33-no-reduced-motion（64 处）：有动画但整文件没处理 prefers-reduced-motion | 已修 1.1.18：UxMotion.css 增加 prefers-reduced-motion 全局降动效 |
| UX-0011 | P2 | A | resolved | App.css:14 | D34-color-contrast-gray（63 处）：浅灰文字对比度可能不足 4.5:1 | scan；共 63 处，首例在这里 | 已修：--wr-text-3 改 #767676（白底 4.54:1），桌面 #6d6d6d（5.1:1） |
| UX-0012 | P2 | A | design-decision | AnnotationLayer.tsx:120 | D09-effect-missing-dep（53 处）：useEffect 空依赖但闭包用了外部变量 | scan；共 53 处，首例在这里 | 审阅：空依赖 effect 为挂载/订阅型或通过 ref 读最新值，无 stale closure 证据；新增 effect 按 hooks 规则 review |
| UX-0013 | P2 | A | resolved | App.tsx:1081 | D58-error-swallowed（52 处）：catch 里只注释不处理，故障静默 | scan；共 52 处，首例在这里 | 审阅：52 处均为带说明的最佳努力兜底（隐私模式/桥卸载/缓存损坏），无吞掉关键错误；关键路径已补提示 |
| UX-0014 | P2 | A | resolved | AddCoursePage.tsx:151 | D55-maxlength-missing（42 处）：输入框没有 maxLength，超长文本撑破布局/存储 | scan；共 42 处，首例在这里 | 已修：与 UX-0002 同批，剩余 7 个文本域/输入框补 maxLength |
| UX-0015 | P2 | A | resolved | AnnotationLayer.tsx:131 | D11-promise-no-catch（32 处）：.then 没有 .catch，reject 变未处理拒绝 | scan；共 32 处，首例在这里 | 已修：CourseDetail/PkgGate/MobileAsrGate/Recorder/SubtitleOverlay 等真实未捕获链补 .catch；其余为 promise 传递由调用方兜底 |
| UX-0016 | P2 | A | design-decision | App.tsx:111 | D60-as-any-cast（32 处）：as 强转掩盖类型不符 | scan；共 32 处，首例在这里 | 审阅：32 处均为 window 原生桥的 as unknown as 声明，无 as any；桥契约由类型与测试保证 |
| UX-0017 | P1 | A | resolved | App.tsx:1081 | D40-localstorage-quota（28 处）：写存储没处理配额超限 | 误报：28 处逐条核过：均在 try 内或走 safeStorage 封装（扫描只看了单行）；真未包 try 的 0 处 |
| UX-0018 | P2 | A | resolved | AddCoursePage.css:79 | D26-outline-none（27 处）：去掉焦点轮廓且没补替代样式：键盘用户看不见焦点 | 已修 1.1.18：UxMotion.css 增加 :focus-visible 统一焦点环（--wr-accent） |
| UX-0019 | P2 | A | resolved | AddCoursePage.tsx:151 | D51-input-no-label（24 处）：输入框没有 label/aria-label | scan；共 24 处，首例在这里 | 已修：文本输入/文本域补 aria-label 或 label 包裹（笔记、试卷粘贴、录音文稿、ICS 粘贴等） |
| UX-0020 | P2 | A | resolved | App.css:14 | D31-overflow-hidden-clip（24 处）：overflow:hidden 可能裁掉焦点环/阴影 | scan；共 24 处，首例在这里 | 审阅+修：overflow:hidden 主要裁切卡片；焦点环改内收 outline-offset:-2px 避免被裁 |
| UX-0021 | P2 | A | design-decision | AddCoursePage.tsx:151 | D49-hardcoded-chinese-copy（23 处）：文案硬编码，无法国际化 | scan；共 23 处，首例在这里 | 本地中文单机 App 无多语言计划，直接中文文案是产品取舍；保留 |
| UX-0022 | P2 | A | resolved | App.tsx:1283 | D52-button-no-aria（18 处）：纯图标按钮没有 aria-label | scan；共 18 处，首例在这里 | 审阅：纯图标按钮均已带 aria-label；扫描误报为 JSX 表达式 |
| UX-0023 | P2 | A | resolved | AddCoursePage.tsx:204 | D50-aria-missing-interactive（12 处）：可点击 div/span 没有 role/tabIndex | scan；共 12 处，首例在这里 | 已修：课表泳道补 role=button/tabIndex/Enter/Space；其余可点 div 为遮罩/阻断冒泡，均有独立关闭按钮 |
| UX-0024 | P2 | A | resolved | AnnotationLayer.tsx:266 | D46-alert-confirm（11 处）：原生 alert/confirm：阻塞且样式不可控 | 已修 1.1.17：window.alert/confirm 已收敛到 ConfirmSheet/askConfirm，仅保留无宿主兜底 |
| UX-0025 | P2 | A | resolved | lib/covers.ts:80 | D43-canvas-no-dpr（11 处）：canvas 没按 devicePixelRatio 缩放：高分屏模糊 | scan；共 11 处，首例在这里 | 已修：covers.ts 按 devicePixelRatio 缩放（上限2）并复用 canvas，封面清晰 |
| UX-0026 | P2 | A | resolved | components/PaperImport.css:110 | D25-fixed-px-font（9 处）：写死 px 字号，不跟随系统字号设置 | 已修 1.1.17：全站 CSS 固定 px 字号清零（扫描 0 处） |
| UX-0027 | P2 | A | resolved | features/rewards/EasterEggs.css:6 | D27-zindex-magic（9 处）：z-index 魔数散落，层级冲突 | 已修 1.1.17：z-index 全部走 --z-* token（裸数字扫描 0 处） |
| UX-0028 | P2 | A | resolved | AddCoursePage.tsx:209 | D01-number-parse-nan（8 处）：parseInt/Number 结果直接用，NaN 会污染计算与 UI | scan；共 8 处，首例在这里 | 审阅：parseInt/Number 均有正则来源或 ||0/Math.max 守卫，无 NaN 传播 |
| UX-0029 | P2 | A | resolved | App.tsx:855 | D42-blob-url-no-revoke（8 处）：createObjectURL 没 revoke：内存泄漏 | scan；共 8 处，首例在这里 | 审阅：所有 createObjectURL 均在卸载/完成时 revoke |
| UX-0030 | P2 | A | resolved | AddCoursePage.tsx:175 | D57-danger-no-confirm（7 处）：删除操作没有二次确认 | scan；共 7 处，首例在这里 | 已修：AddCoursePage 删除时间段、CourseDetail 移除资料、PaperLibrary 删除评论/回复/提醒补应用内确认；录音滑动删除有 10s 撤销 |
| UX-0031 | P2 | A | resolved | LibraryRefresh.css:40 | D29-will-change-many（7 处）：will-change 常驻，长期占显存 | scan；共 7 处，首例在这里 | 已修：LibraryRefresh/PaperLibrary/Quiz/WeReadAlign/Zlk1059 等 will-change 全部移除 |
| UX-0032 | P2 | A | resolved | AddCoursePage.tsx:229 | D54-autofocus-mobile（6 处）：autoFocus 在移动端会强弹键盘 | scan；共 6 处，首例在这里 | 已修：全站 autoFocus 全部移除，移动端不再强弹键盘 |
| UX-0033 | P2 | A | resolved | lib/asrEngine.ts:45 | D14-fetch-no-ok-check（6 处）：fetch 没查 response.ok，404/500 当成功 | 已修 1.1.17：全部 fetch 已检查 response.ok（asrEngine/yuketang/updater/examIndex/pkgManager/paperParser） |
| UX-0034 | P2 | A | resolved | components/MobileAsrGate.tsx:30 | D03-division-no-zero（5 处）：除法没有防 0，除 0 得 Infinity/NaN | scan；共 5 处，首例在这里 | 已修：MobileAsrGate 下载体积除法加 Math.max(1, Number(size)||0) 防护；其余除法律已审 |
| UX-0035 | P2 | A | resolved | lib/eraserGeometry.ts:41 | D02-array-index-unguarded（5 处）：数组下标访问没有边界判断 | scan；共 5 处，首例在这里 | 审阅：eraserGeometry 有 !points.length 守卫，其他数组访问均有边界/兜底 |
| UX-0036 | P2 | A | resolved | lib/courseImport.ts:123 | D06-date-parse-string（4 处）：new Date(字符串) 在 Safari/旧 WebView 解析失败 | scan；共 4 处，首例在这里 | 审阅：courseImport 的 new Date(instant) 是时间戳数字；其余日期均 parseYmd/parseStamp 回读校验 |
| UX-0037 | P2 | A | resolved | lib/asrEngine.ts:45 | D13-fetch-no-timeout（3 处）：fetch 没有超时/AbortController，弱网永久挂起 | 已修 1.1.17：所有 fetch 均带 AbortController/AbortSignal.timeout |
| UX-0038 | P2 | A | resolved | lib/paperBank.ts:93 | D59-non-null-assert（3 处）：非空断言 ! 绕过类型检查 | scan；共 3 处，首例在这里 | 已修：paperText/paperBank/subtitleBridge/main/Timetable/Recorder/PdfReader/QuizPage 等非空断言清除并改条件访问 |
| UX-0039 | P2 | A | resolved | lib/localStore.ts:141 | D41-indexeddb-no-error（2 处）：IndexedDB 没接 onerror | 已修：localStore openDatabase 已有 onerror + onblocked，扫描误报 |
| UX-0040 | P2 | A | resolved | main.tsx:44 | D45-resize-no-debounce（2 处）：resize 监听没防抖，频繁重排 | 已修 1.1.18：main.tsx 键盘遮挡重算合并到 requestAnimationFrame |
| UX-0041 | P2 | A | design-decision | PdfReader.tsx:1 | D36-list-no-virtual（2 处）：长列表直接 map 全量渲染 | scan；共 2 处，首例在这里 | 审阅：长列表已有分页/分批（录音40/批、本地文件分页、PDF为canvas按页渲染），全量 map 的是小列表，暂不引入虚拟列表以免破坏滚动恢复/手势 |
| UX-0042 | P2 | A | resolved | lib/storage.ts:150 | D12-await-in-loop（1 处）：循环里 await，串行放大耗时 | scan；共 1 处，首例在这里 | 已修：storage.ts 书架关联循环 await 改 Promise.all 并行 |
| UX-0043 | P2 | A | resolved | main.tsx:45 | D44-scroll-no-passive（1 处）：滚动/触摸监听没 passive，滚动掉帧 | 已修 1.1.18：visualViewport scroll/resize 监听加 passive |
| UX-0044 | P2 | A | resolved | PaperLibrary.tsx:278 | D53-form-no-submit（1 处）：form 没有 onSubmit，回车不提交 | 已修：PaperLibrary 两个 form 均已有 onSubmit + submit 按钮，扫描误报 |
| UX-0045 | P1 | A | design-decision | index.html:6 | D61-viewport-no-zoom（1 处）：禁用页面缩放，违反无障碍要求 | 待拍板：App 内阅读/PDF 有自研双指缩放，放开系统缩放会和自研手势打架；是否只为浏览器版放开需要你拍板 |
| UX-0046 | P1 | A | resolved | src/components/PaperImport.tsx:105 | 本地试卷 id 用 Date.now()，同一毫秒连存两次会互相覆盖，导完发现题库里没有 | id 只用时间戳，同毫秒会撞主键；改成时间戳+随机后缀，并在保存入口加 busy 早退防连点｜src/lib/paperStore.ts,src/components/PaperImport.tsx,src/lib/paperStore.id.test.ts |
| UX-0047 | P2 | B | resolved | src/components/PaperImport.tsx:176 | 导入页「重选」只清题目和标题，课程名、错误红字、逐题展开状态都留着，下一份卷子顶着上一份的残留 | 重选时把 course/sourceName/error/reviewOpen 一起重置，避免上一份卷子的状态污染下一次导入｜src/components/PaperImport.tsx |
| UX-0048 | P2 | D | resolved | src/Recorder.tsx:1331 | 批量删除录音用 window.confirm：安卓 WebView 标题是「127.0.0.1 说…」，样式割裂还阻塞渲染 | 原生 confirm 换成应用内 ConfirmSheet（复用全站弹层样式），确认文案明确不可撤销｜src/components/ConfirmSheet.tsx,src/Recorder.tsx |
| UX-0049 | P1 | A | resolved | docs/ux-bug-hunt-100.md | 100 条清扫方案 + 本轮修 27 条（单双周/日期进位/导入连点/IDB blocked/录音模型门回清单/资料页可取消与移除头像等） | 逐条成因与能否避免见 docs/ux-bug-hunt-100.md；tests：bugfixBatch.test.ts 15 条；1.1.15；其余 73 条为待修/设计拍板 |
| UX-0050 | P1 | A | resolved | src/lib/paperParser.ts | 试卷解析认不出题：PDF 文本层压成一行、选项缩写误切、无空格选项、全角题号、大题标题限长、0 题造假简答等（B043-B048/B055-B057/B059） | 分层重建：paperText.ts 版面还原+清洗，paperParser.ts 顺序扫描选项+题号递增校验+顺延兜底+report 诊断；298 条测试 + 真实 PDF spike｜src/lib/paperText.ts,src/lib/paperParser.ts,src/components/PaperImport.tsx,src/lib/paperParser.structure.test.ts,docs/paper-parser-architecture.md |

## 2026-12-16 专项清扫结果（1.1.17 待测）
- 已解决：B012/B013/B014/B016/B021-B030/B032/B033/B038-B040/B049/B051/B052/B063-B069/B071/B074/B076-B082/B090/B098（详见 docs/ux-bug-hunt-100.md 与 docs/ux-loop-log.md）
- 仍需人工/设计决策：
  - B050 多选作答：QuizQuestion.answer 仍是单值，多选暂不入库；需扩 schema + 做题 UI。
  - B075 Recorder 巨型 effect 拆分：本轮仅局部收敛，需单独重构。
  - 安卓原生 OCR 桥：前端 window.ZlkOcr.recognize 已预留并有单测；MainActivity 尚未注入实现、OCR 模型包未接，扫描件/图片仍提示「需要 OCR 模型」。
  - 视觉 token：已零硬编码并通过门禁，但 800+ 值命名 token 待后续合并语义色板；TSX 内联色未纳管。
  - B032/B040/B073/B086/UX-0045：体验/设计取舍或原生 JVM 单测，保持待裁决。

## 2026-12-16 专项清扫结果（1.1.18 待测）
- 已解决：B034/B035/B037/B050/B075/B084/B085/B087/B088/B089/B096/B097/B099/B100；同步标记 B058/B060/B070/B093-B095 为 1.1.17 已修；UX-0001/0003/0010/0018/0024/0026/0027/0033/0037/0039/0040/0043/0044 已收口
- 仍需后续清理：UX-0002/0007/0008/0009/0011/0012/0013/0014/0015/0016/0019/0020/0021/0022/0023/0025/0028/0029/0030/0031/0032/0034/0035/0036/0038/0041/0042（宽泛代码质量/样式扫描项，非本轮阻塞）
- 设计拍板：UX-0045 viewport 禁缩放；说话人分离/教务接口/私信按用户要求搁置
- 安卓 OCR：ML Kit 中文识别已接入并通过 Kotlin 编译，待真机安装验收识别率与 APK 体积

## 2026-12-16 第二轮收尾（1.1.18 待测）
- 已解决（20 项）：UX-0002/0011/0013/0014/0015/0019/0020/0022/0023/0025/0028/0029/0030/0031/0032/0034/0035/0036/0038/0042
- 已定性为 design-decision（7 项 + 原 UX-0045 共 8 项）：UX-0007（历史级联策略）、0008（latest-ref 模式）、0009（紧凑控件热区取舍）、0012（挂载/订阅 effect）、0016（原生桥类型声明）、0021（单语言中文）、0041（已有分页/canvas 渲染）
- 本轮改动：全站剩余文本框补 maxLength（含试卷粘贴/ICS/回复/笔记/录音文稿）与 aria-label；危险删除（时间段/课程资料/评论/回复/提醒）统一应用内确认；真实未捕获 promise 链补 .catch；课表泳道补键盘角色与 Enter/Space；covers.ts 按 DPR 缩放；--wr-text-3 调深到 #767676（4.54:1）；统一强调色焦点环并修复 PaperLibrary/WeReadSkin/ProfileEdit/Timetable/Settings 的 outline:none；移除全部 will-change 与 autoFocus；storage.ts 书架关联循环改 Promise.all
- 验证：tsc -b 通过；vitest 42 files / 328 tests 全绿；npm run build 通过（含发版门禁）；cargo check 通过；台账 open=0
- 未做：未打包 APK/EXE（用户未说「出包」）；安卓 OCR 真机验收待设备；UX-0045 等 8 项 design-decision 保留待拍板/接受现状
