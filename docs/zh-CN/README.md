# zakruor 简体中文说明

[English](../../README.md) · [简体中文](README.md)

zakruor 是一个可审计、本地优先的日历数据互操作引擎。它精确读取 iCalendar，
保留原始字节可恢复，明确区分"已理解"与"仅保留"的数据，并在不凭空造数据的前提下
转换为 jCal。

**v0.1.0 · Genesis** · Apache-2.0 · 在线工作台 https://styayur.github.io/zakruor/

## v0.1.0 已实现

- ICS 结构解析（CRLF/LF、折行、带引号参数、UTF-8 校验）与字节级原始恢复（SHA-256）
- 时间语义：DATE、浮动时间、带 TZID 的时区时间、UTC、数字偏移；不为浮动/时区时间
  推断 UTC 时刻
- VEVENT / VTIMEZONE / VALARM 检查；未知属性与未知组件原样保留并标注
- DAILY / WEEKLY 重复事件预览（INTERVAL、COUNT、UNTIL、BYDAY、WKST、RDATE、
  EXDATE、覆盖实例、已取消实例），超出声明限制时明确提示
- ICS ⇄ jCal（RFC 7265 子集）转换，带结构化校验；有损转换默认阻断
- Purqiek Discovery Bundle（`purqiek-discovery/1`）导入、校验与可审查的 ICS 生成
- CLI：inspect / validate / convert / roundtrip / import-discovery，退出码有文档
- 浏览器工作台：拖放、样例、诊断、转换下载、原始文件恢复、Bundle 导入
- 测试：Vitest、真实 Chromium E2E、Python `icalendar` 独立解析交叉验证

## 明确不做

CalDAV、OAuth、云同步、JSCalendar 转换、IANA 时区数据库、VALARM 触发求值，
以及任何后端、遥测或分析。VTIMEZONE 仅保留，不跨 DST 展开。

完整支持矩阵见 [docs/SCOPE.md](../SCOPE.md)。"保留"不等于目标日历"理解"该数据。

## 本地开发

```bash
npm ci
npm run typecheck
npm test
npm run build
python -m venv .venv && .venv/Scripts/python -m pip install icalendar
npm run test:crosscheck
npx playwright install chromium
npm run e2e
```

所有文件仅在本地处理。网页构建不发起任何网络请求。
