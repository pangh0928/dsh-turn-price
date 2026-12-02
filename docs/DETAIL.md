# 本轮花费（dsh-turn-price）

每轮对话结束后，在该轮操作行上方显示一行金额，靠右对齐：

```
本轮 ¥0.24 ｜ 本次对话 ¥3.72
```

- **本轮**：这一轮对话内所有模型调用（含多步、重试）的合计金额。
- **本次对话**：当前会话从第一条消息到现在的累计金额；只在最新一轮显示，历史轮次只显示「本轮」，避免把「截至现在」误读成「截至该轮」。
- 一行两个数字，中间一条 1px 细竖线分隔；不展开、不换行，不占版面。
- 金额默认两位小数（不足 1 分时显示到四位），带千分位：`¥12,345.68`。
- 含未配置价格的模型时：整轮都未计价则该处显示 `—`，与已计价模型混算时金额后加 `*`；鼠标悬停可看到「含未计价模型，实际金额更高」，读屏会朗读同样的说明。
- 位置：该行排在完成轮次动作行正上方（`conversation.chat.turnTail` 的最后一项），字号 12px，与原生用量行同高同色。
- 样式全部是内联 style + 主题 token（`--dsw-alias-*`），不依赖任何样式表注入，因此在任何 Client 构建里都不会挤成一坨。

## 金额怎么算

数据来自会话事件流里每条 `assistant/message` / `assistant/attempt` 携带的 `usage`（输入 / 缓存命中 / 缓存写入 / 输出 token），按该条消息的 `message.source.model` 归到对应档位，并用该事件的 `time` 判定它落在峰时还是谷时。同一步骤重试时后一次采样会替换前一次（`llm/retry-started` 之后作废前一次采样），不会把失败尝试与成功尝试重复累加：

```
金额 = (未命中输入 × 输入单价 + 缓存命中输入 × 命中单价 + 缓存写入 × 输入单价 + 输出 × 输出单价) / 1,000,000
```

`usage.inputTokens` 本身就是**未命中缓存**的输入（DSH 核心 `tokenUsage` 投影的口径），缓存命中 / 写入分别由 `cacheReadTokens` / `cacheWriteTokens` 上报，因此不做相减。

单价直接以**人民币 / 每百万 token** 计，与 DeepSeek 官方目录一致，不做汇率换算。价格在 Host 侧计算，浏览器只负责格式化，因此未配置价格的模型不会出现猜测的数字。

## 峰谷分时

- **峰时**：默认北京时间 09:00–12:00、14:00–18:00，单价为谷时的 2 倍。
- **谷时**：其余时段，以及周末全天。
- 每条 `assistant/message` 按其携带的时间戳单独归档，所以一轮对话跨峰谷时，会分别按两档单价结算。

## 计价设置

设置面板里新增了一页「计价设置」（排在「用量与费用」之后）：

- 改 flash / pro 两档的**峰时与谷时单价**（输入、缓存命中、输出）。每张价目卡右上角标注单位「单位：元 / 百万 token」，每个输入框后面跟一个「元」；输入框右对齐、等宽数字，改完立刻能看到「有未保存的修改」。
- 改**峰时窗口**（最多 4 段，用开始 / 结束时间表示，按北京时间解释）；窗口卡右上角实时显示「当前为峰时 / 当前为谷时」，方便对照。
- 「其它模型」卡：列出当前已配置的 provider 下**还没有价目**的模型（点一下即可加进来），也可以手动输入任意模型 id。每个模型填一组单一费率（输入、缓存命中、输出），不分峰谷；页面上排在前面的自定义价目**优先于**内置 flash / pro 档位。
- 「保存」后立即写入价目文件并生效：**只影响之后结束的轮次**，已记下的金额在记账时就已用当时的价目算好，历史轮次不会因为改价而变。
- 「恢复默认」把表单填回内置价目，仍需点「保存」才写入。
- 周末全天按谷时计价；峰时窗口留空的时间段视为谷时。

价目文件位置（Host 侧）：

```
$DSH_HOME/turn-cost-prices.json        # 未设置 DSH_HOME 时是 ~/.dsh/turn-cost-prices.json
```

文件不存在时用内置默认价目，不会报错。内容形如：

```json
{
  "prices": {
    "flash": {
      "peak": { "input": 2, "cacheHit": 0.04, "output": 8 },
      "off": { "input": 1, "cacheHit": 0.02, "output": 4 }
    },
    "pro": {
      "peak": { "input": 9, "cacheHit": 0.3, "output": 27 },
      "off": { "input": 4.5, "cacheHit": 0.15, "output": 13.5 }
    }
  },
  "peakWindows": [[540, 720], [840, 1080]],
  "models": {
    "glm-5": { "input": 20, "cacheHit": 2, "output": 60 }
  }
}
```

`peakWindows` 用「当天第几分钟」表示（540 = 09:00，720 = 12:00）。手改文件也生效，但需要重启 DSH（或重装插件）让 Host 重新读取。

## 内置价目表（人民币 / 每百万 token）

| 档位 | 输入（未命中） | 缓存命中 | 输出 |
| --- | --- | --- | --- |
| flash（V4.1 Flash） | 峰 ¥2 / 谷 ¥1 | 峰 ¥0.04 / 谷 ¥0.02 | 峰 ¥8 / 谷 ¥4 |
| pro（V4 Pro） | 峰 ¥9 / 谷 ¥4.5 | 峰 ¥0.3 / 谷 ¥0.15 | 峰 ¥27 / 谷 ¥13.5 |
| 其它模型 | 自定义（单一费率） | 自定义 | 自定义 |

模型 id 匹配忽略大小写、分隔符与 provider 前缀（`deepseek/deepseek-v4.1-flash` → `deepseekv41flash`）。`deepseek-flash`、`deepseek-v4-flash`、`deepseek-v4.1-flash` 都归入 flash 档，`deepseek-pro`、`deepseek-v4-pro` 归入 pro 档；短别名（`flash`、`pro`）要求整串相等。

## 限制

- 只统计本会话内的对话 token，不含子代理会话、工具自身开销或 DSH 之外的调用。
- 缓存写入按输入单价计费（DeepSeek 不单列缓存写入费）。
- 节假日不单独判档，只按周末与时段；需要在 `index.js` 的 `bandAtTime` 里扩展。
- 自定义模型只有单一费率，不参与峰谷分时；模型目录只列出当前配置了适配器的 provider，没列出的模型可以手填 id。
- 金额按 provider 上报的 usage 计算；若某次调用未上报 usage，则该次不计入。
- 价目允许的区间是 0 ~ 1,000,000（人民币 / 百万 token），超出会被拒绝。

---

# Turn cost (English)

After each finished Turn, one quiet line above that Turn's action row reports the Turn's cost and the conversation total in CNY:

`This turn ¥0.24 | Conversation ¥3.72`

Amounts are priced on the Host from provider-reported `usage` on every `assistant/message` (and `assistant/attempt`), using DeepSeek's official CNY tariff (flash ¥2/¥0.04/¥8, pro ¥9/¥0.3/¥27 per million tokens) with peak/off-peak bands: Beijing time 09:00–12:00 and 14:00–18:00 are peak at 2× the off-peak rate, all other hours and weekends are off-peak. A per-step retry replaces the previous sample instead of adding to it.

The conversation total appears only on the newest Turn; older Turns keep just their own amount, so a running total is never mistaken for that Turn's figure. Models missing from the table are never guessed: an all-unpriced Turn renders `—`, a mixed Turn renders its amount with a `*` plus an “unpriced” marker. Totals cover this session only: subagent sessions, tool overhead and calls outside DSH are not counted.

Settings → **Pricing** (right after “Usage & Cost”) edits the flash/pro peak and off-peak unit prices and up to four peak-time windows; “Save” writes `$DSH_HOME/turn-cost-prices.json` (default `~/.dsh/turn-cost-prices.json`) and applies to Turns that end afterwards — each sample is priced when it is recorded, so already-recorded Turns keep the prices they were priced with. The same page has an **Other models** card: it lists models whose provider is configured but which have no rate yet (click to add), accepts any model id typed by hand, and gives each one a single rate with no peak/off-peak split. A custom rate wins over the built-in flash/pro tiers. “Restore defaults” only fills the form; press Save to persist. The client never computes money: the Host prices each sample and ships the result through the `turnCost` projection.
