# 资料哭 · 给 AI 助手的接手说明

先读本文件，再读 `当前状态.md`。只改点名的范围，别的 bug 只列不修。

## 这是什么
面向大学生的离线学习资料库（Windows NSIS + Android arm64），Tauri 瘦壳，语音引擎按需下载。

## 唯一工作副本
`D:\work\ziliaoku-architecture`。其他地方再出现同名目录都是过期副本，不要读不要改。

## 目录速查
- `src/` 前端（React + TypeScript），`src-tauri/` Rust 宿主、连接器与资源
- `scripts/` 构建与自动化脚本，`scripts/loop/` 是自查脚本
- `docs/` 规格与记录，`VERSIONING.md` 版本规范（改版本必读）
- `tests/` 单元测试

## 常用命令
- 前端构建：`npm run build`
- 类型检查 + 构建一体，单独检查用 `npx tsc -b`
- 单元测试：`npm run test:unit`
- Lint：`npm run lint`
- Rust 检查：`cd src-tauri; cargo check`
- 打包只在用户说「出包」后做：`npm run bundle` / `npm run android:build`

## 版本规则（详见 VERSIONING.md）
- 公开稳定版：`1.0.43-stable`。之后的版本一律标「待测」并写明新增内容
- 版本号 = 主版本.功能批次.修订号；1.0.x 是修订线，1.1.0 只留给新功能包
- 一次改版本必须同步四处：`package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`、`src-tauri/gen/android/app/build.gradle.kts`（versionName 兜底值），安卓 versionCode 防撞车
- 没经过真机关键路径验证（启动、导入、开 PDF、翻页、返回）不许叫稳定版
- 只有用户明确说「出包」才打包

## 硬规矩
- 提交前 `git status`，只 `git add` 明确改过的文件，禁止 `git add -A`
- 构建产物、临时脚本、安装包（exe/apk/idsig）、`node_modules`、`dist`、`target` 不入库
- 提交信息说清一件事，一个提交只做一件事
- 不许顺手改无关代码、注释、格式；发现无关死代码只提一句
- 不假设：有歧义先列出解释再问；能验证就验证，没验证不说完工
- 改完必须给出：改了哪些文件 + `npx tsc -b` 与 `npm run test:unit` 的实际输出结果 + 真机检查情况
- 每接一个新活，回答开头先写一句「这活最适 X，因为……」
- 视觉/品牌/高保真设计不硬做，交给专用工具

## Agent skills

### Issue tracker

Issues live in this repo's GitHub Issues, managed with the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: root `GLOSSARY.md` + `docs/adr/`. See `docs/agents/domain.md`.