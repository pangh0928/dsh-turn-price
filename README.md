# dsh-turn-price

每轮对话结束后，在动作行上方显示这一轮花了多少，以及这次对话到现在一共花了多少（人民币）。

```
本轮 ¥0.24 ｜ 本次对话 ¥3.72
```

## 样子

![每轮金额行](screenshots/turn-cost-row.png)

![设置 → 计价设置](screenshots/pricing-settings.png)

![新会话的第一轮](screenshots/new-session.png)

## 功能

- **每轮一行**：一轮结束时出现，右对齐，12px，不展开、不占空间。
- **累计只在最新一轮**：历史轮只显示本轮金额，避免把累计额误读成某一轮的花费。
- **人民币原生计价**：内置人民币价目，不做美元换算；工作日北京时间 09:00–12:00、14:00–18:00 按峰时价，其余时间与周末按谷时价。
- **设置页改价**：设置 → 计价设置，可改 Flash / Pro 的峰谷单价和峰时窗口，也可以给其它模型单独填价。
- **没配价不猜**：未配置价目的模型显示 `—`（整轮未计价）或 `¥x*`（部分计价），并在读屏文案里说明「含未计价模型」。

## 数据来源

- **用量**：会话事件 `assistant/message` 与 `assistant/attempt` 上携带的 `usage`（`inputTokens` / `cacheReadTokens` / `cacheWriteTokens` / `outputTokens`）。同一 turn+step 的重试会替换上一次采样，而不是累加。
- **价格**：插件内置的价目表 + 设置页保存的覆盖值。不联网拉价、不读账单接口、不做汇率换算。
- **模型目录**：设置页「其它模型」列表来自本机 `llm.listProviders()` / `llm.listModels()`，只列出当前已配置的 provider 下的模型；不在列表里的模型可以手动填 id。

## 显示与行为

- 挂在 `conversation.chat.turnTail` 槽位，`order: 100`，即一轮动作行的最后一项。
- 全部样式内联，不注入样式表，不依赖 class 名或外部 CSS。
- 金额规则：0 显示 `¥0`；小于 0.0001 显示 `<¥0.0001`；小于 0.01 保留四位小数；其余两位小数并带千分位。
- 中英文界面跟随 DSH 语言设置切换，已渲染的行会即时更新。

## 设置页

位置：设置面板 → **计价设置**（排在「用量与费用」之后）。

- **价目卡**：Flash / Pro 各一行峰时、一行谷时，单位为元 / 百万 token。
- **峰时窗口**：每天北京时间生效，最多四段；两格都留空的时间段会被忽略；周末全天按谷时计价。
- **其它模型**：每行一个模型 id + 输入 / 缓存命中 / 输出三项单价，单一费率、不分峰谷；保存后优先于内置档位。
- **保存位置**：`$DSH_HOME/turn-cost-prices.json`（默认 `~/.dsh/turn-cost-prices.json`）。金额按采样当时的价目记账，所以改价只影响之后结束的轮次，已有金额不变。
- **恢复默认**：把单价和峰时窗口恢复成内置值，不会清掉已填的其它模型。

## 接口约定

Host 半提供一条 JSON 路由，供设置页读写价目：

```http
GET /api/turn-cost/prices
```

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
  },
  "defaults": { "prices": { }, "peakWindows": [[540, 720], [840, 1080]] },
  "catalog": [
    {
      "provider": "deepseek-official",
      "providerName": "DeepSeek",
      "id": "deepseek-flash",
      "name": "DeepSeek Flash",
      "priced": true,
      "custom": false
    }
  ],
  "path": "C:\\Users\\<you>\\.dsh\\turn-cost-prices.json"
}
```

- `peakWindows` 用当天的分钟数表示，`540` = 09:00。
- `models` 的键是模型 id（或 `provider:model`），值是三项单价，单位同为元 / 百万 token。
- `catalog[].priced` 表示该模型当前是否有价目；`custom` 表示是否来自 `models` 覆盖。

```http
POST /api/turn-cost/prices
```

请求体与 GET 的 `prices` / `peakWindows` / `models` 形状相同。校验通过返回新的完整载荷；字段有问题返回 400 与一条点名字段的中文信息（例如 `flash.peak.input 必须是数字`）。

前端读取的投影：

```json
{
  "currency": "CNY",
  "total": { "cost": 0.24, "unpriced": false, "miss": 16581, "hit": 141000, "write": 0, "out": 7350, "peakTokens": 16581, "offTokens": 0 },
  "turns": {
    "1": { "cost": 2.5824, "unpriced": false, "miss": 385981, "hit": 15760128, "write": 0, "out": 147503, "peakTokens": 15936109, "offTokens": 0 }
  },
  "lastTurn": 1
}
```

## 安装

推荐在 DSH 桌面端的 **Plugins → Plugin Market** 搜索「本轮花费」安装。也可以从 npm 安装（包名 `cost-per-turn`；需要指定 profile 时加 `--profile <名字>`，桌面端为 `desktop`）：

```bash
dsh plugin add cost-per-turn
```

本地开发时：

```text
plugin_manager action=install_bundle target=<本目录的绝对路径>
```

安装会把包加入 profile 的 bundle 列表，并重新装配前端模块。改了 Host 半之后，执行 `remove_bundle` 再 `install_bundle` 即可让新代码生效；若页面没有自动重载，刷新一次页面。

## 离线自检

```text
node --check index.js
node --check client.js
node test/pricing.test.js      # 计价：峰谷、模型别名、重试替换
node test/host-route.test.js   # 价目路由：默认值、持久化、校验、自定义费率、目录、405
node test/client.test.js       # 一行金额渲染 + 设置页，使用 stub 的 React 与 ctx
```

只需要 Node 18+，不需要 DSH 运行时，也不需要网络。

## 已知限制

- 峰谷只按工作日的固定时间窗口判断，节假日不单独判档（统一按谷时）。
- 峰谷分时只作用于内置的 Flash / Pro 两档；自定义模型是单一费率。
- 模型目录只包含当前已配置 provider 下能列出的模型，未配置的 provider 需要手动填 id。
- 金额按采样当时的价目计算并记账，改价不会回溯历史轮次。

## 目录结构

```text
package.json          bundle 清单、dsh.bundle / dsh.client 声明
cordis.patch.yml      插入到 profile 的条目
index.js              Host 半：turnCost 投影、价目路由、模型目录
client.js             前端半：turnTail 金额行 + 设置页「计价设置」
locale/zh.json        侧边栏与插件页的中文文案
locale/en.json        English copy
docs/DETAIL.md        计价公式、价目表、状态结构、限制（中英）
icon.svg              插件图标
```

## License

MIT
