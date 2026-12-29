# Zakruor

在工作台打开 iCalendar 文件，预览重复事件，区分已解析的字段与仅原样保留的字段。可在 ICS 与 jCal 支持的子集之间转换，并保留原始字节供恢复。

[在线工作台](https://styayur.github.io/zakruor/) · [下载稳定版 v1.0.0](https://github.com/styayur/zakruor/releases/tag/v1.0.0) · [English](README.md)

## 检查日历

拖入 ICS，按标题、地点或 UID 搜索。可预览日、周、月、年重复规则，检查时区和例外，也可审阅 Purqiek Discovery Bundle 后生成 ICS。

保留字段并不意味着理解其语义。浮动时间和带时区的时间不会被自动推断为 UTC 瞬间。默认阻止有损转换。需要原件时请选择 Original 或使用 `restoreOriginal`，重新序列化可能改变字节。

[支持范围与迁移](docs/engineering/candidate.md) · [数据契约](docs/engineering/data-contract.md)

## SDK

下载发行版中的 SDK，在本地安装。示例中的 `file` 为浏览器 File 对象。

```bash
npm install ./zakruor-sdk-v1.0.0.tgz
```

```ts
import { inspectCalendar, convertCalendar, restoreOriginal } from "zakruor";

const bytes = new Uint8Array(await file.arrayBuffer());
const inspection = inspectCalendar(bytes);
console.log(inspection.events.length, inspection.diagnostics);

const converted = convertCalendar(bytes, { to: "jcal" });
if (converted.ok && converted.verification.equivalent) {
  console.log(converted.output);
}

const restored = restoreOriginal(bytes); // original bytes, same SHA-256
```

## 命令行

解压 CLI，在 `zakruor.js` 所在目录用自己的文件运行。默认拒绝覆盖输入文件，除非明确传入 `--force`。

```bash
node zakruor.js inspect event.ics
node zakruor.js validate event.ics --json
node zakruor.js convert event.ics --to jcal --output event.json
node zakruor.js roundtrip event.ics
node zakruor.js import-discovery bundle.json --to-ics reviewed.ics
```

## 隐私与许可

工作台在浏览器本地处理文件，无后端或遥测。项目采用 [Apache-2.0](LICENSE)。

[架构](ARCHITECTURE.md) · [安全](SECURITY.md) · [贡献](CONTRIBUTING.md)
