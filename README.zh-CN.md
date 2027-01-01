# zakruor

在工作台打开 iCalendar 文件，预览重复事件，区分已解析的字段与仅原样保留的字段。可在 ICS 与 jCal 支持的子集之间转换，并保留原始字节供恢复。

[在线工作台](https://styayur.github.io/zakruor/) · [下载稳定版 v1.0.0](https://github.com/styayur/zakruor/releases/tag/v1.0.0) · [English](README.md)

## 检查日历

拖入 ICS，按标题、地点或 UID 搜索。可预览日、周、月、年重复规则，检查时区和例外，也可审阅 Purqiek Discovery Bundle 后生成 ICS。

部分字段只会原样保留。工作台不会把浮动时间或带时区的时间自动当作 UTC 时刻，默认也会阻止有损转换。需要原件时，在工作台选择 **Original**，或在 SDK 中调用 `restoreOriginal`。重新序列化可能改变文件字节。

不同日历程序对时区、带类型的值和部分重复规则的解释仍有差异。转换前可查阅[字段对照记录](docs/acceptance/rc2/z13-adjudication.md)。

[支持范围与迁移](docs/engineering/candidate.md) · [数据契约](docs/engineering/data-contract.md)

## SDK

SDK 可在浏览器和 Node.js 中运行。下载发行版中的 SDK，在本地安装。示例中的 `file` 是浏览器的 `File` 对象。请保留原始字节并将其传给 `restoreOriginal`。解析成功时可从结果中取得字节副本和哈希值。从 jCal 转回 ICS 无法保证逐字节还原。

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

const restored = restoreOriginal(bytes);
if (restored.ok && restored.bytes) {
  console.log(restored.bytes.length, restored.sha256);
} else {
  console.warn(restored.diagnostics);
}
```

## 命令行

使用 Node.js 20.19 或更高版本。解压 CLI，在 `zakruor.js` 所在目录用自己的文件运行。默认拒绝覆盖输入文件，除非明确传入 `--force`。

```bash
node zakruor.js inspect event.ics
node zakruor.js validate event.ics --json
node zakruor.js convert event.ics --to jcal --output event.json
node zakruor.js roundtrip event.ics
node zakruor.js import-discovery bundle.json --to-ics reviewed.ics
```

退出码 `0` 表示成功，`1` 表示校验出错，`2` 表示命令用法有误，`3` 表示转换或导入被阻止，`4` 表示程序内部错误，`5` 表示读写出错。

## 本地开发

在仓库根目录运行 `npm ci` 和 `npm run build`。构建会生成 SDK、命令行工具及 `dist-web/` 静态站点。浏览器测试需要这个站点，独立解析器交叉检查需要 SDK。详见[贡献指南](CONTRIBUTING.md)。

## 隐私与许可

打开站点时，浏览器会下载工作台。日历的解析和转换都在本地完成。工作台不会上传日历文件，也不收集遥测数据。项目采用 [Apache-2.0](LICENSE)。

[架构](ARCHITECTURE.md) · [安全](SECURITY.md) · [贡献](CONTRIBUTING.md)
