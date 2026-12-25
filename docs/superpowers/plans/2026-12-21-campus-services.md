# 校园服务功能包（1.4.0）实施计划

> **For agentic workers:** 按任务顺序执行，每步验证后再进入下一步。用户已授权直接开工，不再逐项确认。

**Goal:** 把抖音高校自研校园 App 里今天能离线落地的校园功能装进资料哭：取件码（已有）+ 网课入口、考试信息、馆藏入口、校园攻略。

**Architecture:** 新增一个「校园服务」页（`campus` 路由），四个分段页签：网课 / 考试 / 馆藏 / 攻略。网课与馆藏只做官方链接外跳（`openExternal`），考试信息完全本地保存（`safeStorage`），攻略是本地内置文案；不登录、不抓教务/学习通/图书馆账号、不引新依赖。

**Tech Stack:** React + TypeScript + Vite + Vitest + lucide-react；Android 走现有 Tauri 壳与 `ZlkOpenLink` 桥。

**Spec:** 用户 2026-12-21 要求 + `D:\资料哭\抖音高校校园App功能盘点-2026-12-21.md`（C6 已落地，B7/D3/E2 取轻量入口版）+ ADR `docs/adr/0001-campus-services-local-first.md`。

## Global Constraints

- 只用 `src/theme.css` 的品牌 token：`--wr-accent:#2e7be9`、白底、无渐变无投影、不写死 hex/rgb/hsl 与 px 字号。
- 不新增权限、不新增第三方依赖、不接账号/后端。
- 版本号 1.4.0 同步 `package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、`src-tauri/gen/android/app/build.gradle.kts`（含两处兜底）。
- 必须过 `npm run cave:verify` 全部门禁（含真机安装）才算完成；坏门禁不装手机。
- 本地与 GitHub 双保留：提交、推 `feat/campus-quick-tools`、合 `explore`、打 tag `v1.4.0` 推送；`main` 不动。

## Review Focus

- 手机 360/390 宽下四个页签与考试表单不横向溢出，按钮触控高 ≥44px。
- 考试记录空标题、非法日期、时间格式、超长文本、50 条上限都被拒绝或清洗，且不崩。
- 同一天多场考试排序稳定；已过考试不顶到前面。
- 攻略展开/收起状态与页签切换不丢；外链打不开时给出中文提示而不是静默失败。
- 导入/旧数据不受影响：不覆盖 1.3.0 的取件码、倒数日、课表 JSON 契约。

## Tasks

### Task 1: 校园服务纯逻辑与测试

**Files:**
- Create: `src/lib/campus.ts`、`src/lib/campus.test.ts`

**Interfaces:**
- Produces: `CAMPUS_ONLINE_PLATFORMS`、`CAMPUS_LIBRARY_LINKS`、`CAMPUS_GUIDES`、`ExamItem`、`sanitizeExams`、`upsertExam`、`removeExam`、`sortExams`、`examDaysLabel`、`examCountdownTitle`、`loadExams`、`saveExams`。

- [ ] 写失败测试：数据条数/HTTPS 校验、考试增改/校验/排序/天数/清洗/上限。
- [ ] 实现 `campus.ts`，跑 `npx vitest run src/lib/campus.test.ts` 通过。

### Task 2: 校园服务页与路由

**Files:**
- Create: `src/CampusPage.tsx`、`src/CampusPage.css`
- Modify: `src/App.tsx`

- [ ] 实现四个页签、考试表单与「加入倒数日」、外链打开提示；接进 App 导航/标题/返回白名单/`__zlkOpenPage`。
- [ ] `npx tsc -b` 通过；单测全量通过。

### Task 3: 版本号、更新说明与验收脚本

**Files:**
- Modify: 5 个版本文件、`src/data/releaseNotes.ts`、`CHANGELOG.md`、`VERSIONING.md`、`scripts/loop/cave-verify.mjs`

- [ ] 版本统一 1.4.0；更新说明与 CHANGELOG 覆盖取件码/倒数日/课表 JSON/校园服务。
- [ ] `cave-verify.mjs` 契约与真浏览器探针增加校园服务四页签、考试真实新增、攻略展开、360 宽溢出检查。

### Task 4: 自动验收与出包装机

- [ ] 局部跑 `--gates typecheck,lint,unit,web,cave-ui,spec,visual` 全绿。
- [ ] 跑 `E:\zlk-build\build-android-current.ps1` 出 1.4.0 APK。
- [ ] 跑 `npm run cave:verify` 全量（含真机安装 + 版本自检）通过。

### Task 5: 版本记录与 GitHub 同步

- [ ] 更新 `D:\资料哭\版本记录.md`（APK 大小、SHA-256、验证结果）。
- [ ] 提交、push 分支、合入 `explore` 并推送、打 `v1.4.0` 推送。