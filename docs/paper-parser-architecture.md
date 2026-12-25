# 试卷解析架构（1.1.16）

> 目标：解决「认不出来题 / 46 题全判简答 / 选项答案糊在题干」的根因，而不是继续补正则。

## 1. 调研：GitHub 与社区怎么做

| 方案 | 做法 | 为什么不直接搬 |
| --- | --- | --- |
| [jz315/chinese-exam-question-regions](https://github.com/jz315/chinese-exam-question-regions) | 中文试卷切题数据集（2360 页、12431 个题目框、9 科），YOLO 标签做区域检测 | 需要视觉模型推理环境，WebView 装不下 |
| [DovikN-913/PaperCutter-VL](https://github.com/DovikN-913/PaperCutter-VL) | PaddleOCR-VL + PP-DocLayoutV2 出 Markdown，再调 OpenAI 兼容大模型按 schema 抽题 | Python + 大模型 + 联网，和离线壳/零带宽成本路线冲突 |
| [janklyf/quiz-system](https://github.com/janklyf/quiz-system) | MinerU 自动解析试卷 | MinerU 是重量级 Python 栈（[mineru](https://pypi.org/project/mineru/2.6.5/)） |
| [ligaoc/exam-paper-parser](https://github.com/ligaoc/exam-paper-parser) | Electron/JS 从 DOCX/PDF 提取题目 | 思路同为 JS 文本层，但没有处理坐标/两栏/选项缩写 |
| [xyxk2000-max/examcut-pdf-segmentation-notes](https://github.com/xyxk2000-max/examcut-pdf-segmentation-notes) | PDF 切题技术笔记 | 只到题号切分，字段抽取不完整 |
| 社区 pdf.js 版面还原（[hashnode](https://ultimatetools.hashnode.dev/extracting-text-from-a-pdf-in-next-js-server-side-api-route-with-pdfjs-dist-node-js-polyfills-and-line-reconstruction)、[dev.to](https://dev.to/unzipworld/building-a-pdf-to-word-converter-that-runs-entirely-in-the-browser-20no)） | `getTextContent()` 的 items 带 `str / transform / width / height / hasEOL`，按 y 聚类成行、行内按 x 排序、可见间距补空格 | 直接采用（浏览器端、零依赖） |

**结论**：轻量离线 WebView 不能塞 MinerU / PaddleOCR-VL / YOLO；采用「pdf.js 坐标版面还原 + 确定性切题 + 现有桌面 OCR 连接器兜底」的混合架构。扫描件才需要 OCR（桌面 `127.0.0.1:18766`），文字层 PDF 纯前端离线。

## 2. 分层管线

```
PDF file ──pdf.js getTextContent()──▶ 文本项(坐标)
                                          │
       paperText.layoutPdfPageItems ◀─────┘   y 聚类成行 / x 排序 / 字距补空格 / 上下标 / 两栏判定
       paperText.orderOcrLines                OCR box 排序（扫描件）
       paperText.cleanPageFurniture          页码、第X页共Y页、密封线、跨页重复卷头、正文中校名页眉
       paperParser.normalizePaperText        全角数字/字母/标点半角化，去零宽/控制符；全角句点保留给题号
       paperParser.expandInline              答案/解析/大题标题/行内选项（≥2 字母顺序）/行内题号（带标志才拆）
       paperParser.parseLines                大题标题（不限字数）→ 多语法题号 → 顺序扫描选项 → 答案/解析
       paperParser.scanNumberedSegments      兜底：1→2→3 严格顺延题号扫描（整卷压成一行）
       0 题 → 空卷 + report.warnings（不再伪造一道简答题）
```

### 关键设计

- **题号语法**：`1.` `1、` `1．` `1)` `第1题` `第一题` `(1)` `①`；小数 `3.14` / 年份 `2024.` 不认（仅半角句点后紧跟数字排除）。
- **题号递增校验**：期望 `n+1`；允许 ±3 跳号；没有大题标题时允许回到 1 重新编号（已出过 ≥3 题才认）。已有阿拉伯题号时 `(1)(2)` 视为小问，不再误切。
- **选项顺序扫描**：从 A（或已有选项的下一字母）逐字母找 `A→B→C→D`，断号即停；只认边界（前一字符非 ASCII 字母数字），`A.甲B.乙` 无空格能拆，`C. R. A. Lindeman` 里的人名缩写不被当分隔符；小写 `c.` 也认。
- **折行/跨页**：已有选项时的续行并回上一个选项（`D. A. G.` + `Tansley` → `D. A. G. Tansley`）；其余续行接题干。
- **答案/解析**：`【答案】`、`答案：`、`答案 A`、`答：`；`解析：`、`详解：`、`【解析】`；单独一行 `解析：` 后面不再吞掉下一行题号（行尾只吃横向空白）。
- **答案表**：`1. A`、`1.AB 2.ACD`、`1-5 A AB BCD C BD`、`1-5 ABCDA` 回填已有同号题；多字母答案自动归 `multi`；OCR 掉大题序号的独立行「多项选择题 / 不定项选择题」也能开新大题。
- **扫描件 OCR 兜底**：文字层 < 10 字符 → pdf.js 渲染页面到 canvas（宽约 1400px）→ 安卓走 `window.ZlkOcr.recognize`（ML Kit 内置中文模型，离线），桌面 `POST /ocr`（最多 24 页）；手机端支持一次多选多张照片或连续拍照合并出卷，原生桥报错会把真实原因抛给界面。
- **可诊断**：`ParsedPaper.report = { strategy: 'lines' | 'number-scan' | 'empty', questionCount, warnings }`；`PaperImport` 去掉 `MIN_QUESTIONS = 3` 硬门槛，只要 ≥1 题就入库，0 题显示具体原因。

## 3. 这次顺手修掉的旧问题

| 编号 | 问题 | 状态 |
| --- | --- | --- |
| B043 | 选项全局正则误切人名缩写 | 已修 1.1.16（顺序扫描） |
| B044 | 无空格 `题干A.甲B.乙` 不拆 | 已修 1.1.16 |
| B045 | 只认阿拉伯数字题号 | 已修 1.1.16（括号/中文/第N题/①） |
| B046 | 不认 `答案 A` 变体 | 已修 1.1.16 |
| B047 | 大题标题限 24 字 | 已修 1.1.16 |
| B048 | 0 题伪造一道简答 | 已修 1.1.16（空卷+诊断） |
| B055 | 页眉页脚粘进题干 | 已修 1.1.16（版面清洗 + 粘贴文本过滤页码行） |
| B056 | 小写选项字母 | 已修 1.1.16（大小写不敏感 + 顺序约束） |
| B057 | 全角归一散落 | 已修 1.1.16（入口统一） |
| B059 | 括号全/半角混用 | 已修 1.1.16（归一到半角） |

## 4. 验证

- 单测/属性：`paperParser.structure.test.ts` 28 条（版面聚行/两栏/上下标/OCR 排序/docx/页眉清洗/全角/粘行/跨页断题/答案表/折行选项/兜底），`paperParser.property.test.ts` 7 条（新增全角化 150 例、前后空白 120 例），既有 `paperParser.test.ts` 5 条。全仓 39 文件 298 条全绿。
- 真实 PDF spike：用 Chrome `--print-to-pdf` 打一份 2 页 A4 试卷（校名页眉、页码页脚、`1．` 全角题号、跨页折行的 `D．A. G. / Tansley`、判断+答案+解析），经新 `extractPdfText` 同款管线得到 5 题 / 2 个大题，选项 `D. A. G. Tansley` 完整，题干无页眉无页码，答案/解析归位。
- `tsc -b` + `npm run build` 通过。

## 5. 已知边界

- 桌面扫描件走本地 OCR 连接器；安卓 1.1.18 起走 ML Kit bundled 中文识别（离线）。
- 公式/手写/竖排/图片型选项仍是文本层盲区（需要视觉模型，不在本轮范围）。
- 超 24 页 OCR 的截断提示见 1.1.17 修复记录（B052）。
- 英文行尾连字符软换行已在 1.1.17 合并（B060 已修）。
## 可插拔 OCR 与版面还原（1.1.17）
- 安卓原生桥约定：注入 window.ZlkOcr.recognize(dataUrl)，返回 JSON 字符串或数组，形如 {"lines":[{"text":"...","score":0.9,"box":[[x,y],...]}]}；ox 用于 orderOcrLines 的两栏/通栏标题阅读顺序还原。
- 安卓端 1.1.18 已在 MainActivity 注册 LocalOcr.Bridge（window.ZlkOcr），使用 com.google.mlkit:text-recognition-chinese:16.0.1 内置离线模型，返回带 boundingBox 的行坐标；大图先读尺寸再按 inSampleSize 降采样，避免手机原图整张解码 OOM；返回 error 时前端直接展示失败原因。未注入桥且无模型时提示「扫描件需要 OCR 模型」，有桥但没认到字时提示换清晰图片。
- 桌面端仍走本地 127.0.0.1:18766/ocr sidecar，返回带 box 的行同样进入版面还原。



