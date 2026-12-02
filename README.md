# dsh-turn-cost

A DSH plugin that shows what each finished Turn cost, and what the whole conversation has cost so far, in CNY.

```
本轮 ¥0.24 ｜ 本次对话 ¥3.72
```

- **Where**: the `conversation.chat.turnTail` slot — the last entry above a completed Turn's action row, right-aligned, one line, no expansion.
- **Host half** (`index.js`): registers the `turnCost` session projection, folding per-Turn token usage (`assistant/message` and `assistant/attempt`, retries replace rather than add) and pricing each sample with the prices in effect at that moment. Also serves `GET/POST /api/turn-cost/prices`, including the model catalog discovered through `llm.listProviders()` / `llm.listModels()`.
- **Browser half** (`client.js`): one quiet 12px line (inline styles only, no stylesheet injection) plus a **Settings → Pricing** page for editing unit prices and peak windows, and an **Other models** card for any model outside the built-in flash/pro tiers (single rate, no peak/off-peak split).
- **Total placement**: the conversation total is shown only on the newest Turn, so a running total is never read as a historical Turn's figure.
- **Currency**: CNY, priced natively (no exchange rate); peak = Beijing 09:00–12:00 / 14:00–18:00 on weekdays at 2× the off-peak rate (see `docs/DETAIL.md`).
- **Prices**: shipped defaults, overridable in the settings page; persisted to `$DSH_HOME/turn-cost-prices.json` (default `~/.dsh/turn-cost-prices.json`) and applied to Turns that end after saving.

## Install

```text
plugin_manager action=install_bundle target=<absolute path to this directory>
```

Installing adds the package to the profile's bundle list. The client half registers itself when the page loads; to pick up a changed Host half without restarting DSH, run `remove_bundle` then `install_bundle` again (that also re-composes the client bundle).

## Check without a browser

```text
node --check index.js
node --check client.js
node probe-test2.js          # Host pricing: peak/off bands, aliases, retry replacement
node probe-host-test.js      # price route: defaults, persistence, validation, custom rates, catalog, 405
node probe-client-test.js    # one-line row rendering + settings page, against a stubbed React/ctx
```

Those probe scripts live in the workspace root, not in this bundle.
