# 课表 JSON 格式（ziliaoku.timetable v1）

资料哭自己的课表交换格式，用于备份、换机和同学之间互传。纯文本、UTF-8、无网络请求。

## 顶层结构

```json
{
  "schema": "ziliaoku.timetable",
  "schemaVersion": 1,
  "exportedAt": "2026-12-21T08:00:00.000Z",
  "term": { "startDate": "2026-09-07", "totalWeeks": 18 },
  "courses": [
    {
      "id": "b1",
      "name": "高等数学",
      "teacher": "张老师",
      "weekday": 1,
      "startSlot": 1,
      "endSlot": 2,
      "room": "A101",
      "weeks": "1-16"
    }
  ]
}
```

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `schema` | string | 是 | 固定为 `ziliaoku.timetable`，否则拒绝导入 |
| `schemaVersion` | number | 是 | 当前固定为 `1`，不认识的版本直接拒绝 |
| `exportedAt` | string | 导出时总有 | ISO 8601 导出时间；导入时忽略 |
| `term.startDate` | string | 否 | 第一周周一，`YYYY-MM-DD`；不合法按空串处理 |
| `term.totalWeeks` | number | 否 | 1–40，越界/非法回退 18 |
| `courses[].id` | string | 否 | 缺省自动生成 `import-<序号>`；重复自动加后缀 |
| `courses[].name` | string | 是 | 课程名，去首尾空白、压缩空白、截断 60 字；空名课程跳过 |
| `courses[].teacher` | string | 否 | 截断 40 字 |
| `courses[].weekday` | number | 是 | 1=周一 … 7=周日 |
| `courses[].startSlot` | number | 是 | 开始节次 1–12 |
| `courses[].endSlot` | number | 是 | 结束节次（含），`startSlot ≤ endSlot ≤ 12` |
| `courses[].room` | string | 否 | 截断 40 字 |
| `courses[].weeks` | string | 否 | 周次范围，如 `1-16`、`1-8,10-16`；空串表示每周都上 |

## 导入规则

- 只接受 UTF-8 JSON，单文件 ≤ 1 MB、≤ 500 条课程。
- 单条不合法只跳过该条并提示跳过数量；全部不合法才整份失败。
- 导入按「同课名 + 同星期 + 同节次 + 老师兼容」去重合并，不会清空已有课表（复用 `mergeBlocks`）。
- 本地没设开学日时采用文件里的 `term`；本地已有开学日时保留本地学期，避免被旧备份覆盖。
- 未知字段忽略，方便以后加字段不破坏旧版。