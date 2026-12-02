// Offline harness for the turn-cost Host half: no DSH runtime, no network.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = path.join(os.tmpdir(), 'dsh-turn-cost-test-home')
fs.rmSync(home, { recursive: true, force: true })
fs.mkdirSync(home, { recursive: true })
process.env.DSH_HOME = home

const { apply, validateConfig } = await import(
  new URL('../index.js', import.meta.url).href
)

const fail = (message) => {
  console.error('FAIL: ' + message)
  process.exit(1)
}

let definition
let route
const llm = {
  listProviders() {
    return [
      { id: 'deepseek-official', name: 'DeepSeek' },
      { id: 'other', name: 'Other' },
    ]
  },
  async listModels(provider) {
    if (provider === 'deepseek-official') return [{ provider, id: 'deepseek-flash', name: 'DeepSeek Flash' }]
    return [{ provider, id: 'glm-5', name: 'GLM 5' }]
  },
}
const ctx = {
  effect(effect) {
    return effect()
  },
  get(name) {
    if (name === 'webServer') return { register: (next) => { route = next; return () => {} } }
    if (name === 'llm') return llm
    return undefined
  },
  sessionProjections: {
    register(next) {
      definition = next
      return Promise.resolve({ dispose() {} })
    },
  },
}
apply(ctx)

if (!definition) fail('projection was not registered')
if (definition.key !== 'turnCost' || definition.stateVersion !== 4) fail('projection identity')
if (!route || route.kind !== 'exact' || route.path !== '/api/turn-cost/prices') fail('price route not registered')

// ── Minimal HTTP doubles ──────────────────────────────────────────────────
function response() {
  return {
    status: 200,
    headers: {},
    body: '',
    writeHead(status, headers) {
      this.status = status
      this.headers = headers ?? {}
    },
    end(body) {
      this.body = body ?? ''
    },
  }
}

// A readable stand-in: it replays the buffered body to whatever listener the
// handler attaches later.
function request(method, body) {
  const chunk = body === undefined ? null : Buffer.from(body, 'utf8')
  const listeners = { data: [], end: [], error: [] }
  const req = {
    method,
    ended: false,
    on(event, listener) {
      if (event === 'data' && chunk !== null) listener(chunk)
      if (event === 'end' && req.ended) listener()
      listeners[event] = listeners[event] ? listeners[event].concat(listener) : [listener]
      return req
    },
    destroy() {},
    end() {
      req.ended = true
      for (const listener of listeners.end) listener()
    },
  }
  return req
}

function finished(req) {
  req.end()
  return req
}

async function getPrices() {
  const res = response()
  await route.handler(request('GET'), res)
  if (res.status !== 200) fail('GET should answer 200: ' + res.status)
  return JSON.parse(res.body)
}

async function postPrices(payload) {
  const res = response()
  await route.handler(finished(request('POST', JSON.stringify(payload))), res)
  return res
}

function sample(state, turn, step, model, time, tokens) {
  return definition.apply(state, {
    type: 'assistant/message',
    time,
    data: {
      turn,
      step,
      usage: {
        inputTokens: tokens.input ?? 0,
        outputTokens: tokens.output ?? 0,
        cacheReadTokens: tokens.cacheHit ?? 0,
        cacheWriteTokens: tokens.cacheWrite ?? 0,
      },
      message: { source: { kind: 'model', provider: 'deepseek-official', model } },
    },
  })
}

// ── GET returns the shipped defaults plus the discovered catalog ──────────
let initial = await getPrices()
if (initial.prices.flash.peak.input !== 2) fail('default flash peak price')
if (JSON.stringify(initial.peakWindows) !== '[[540,720],[840,1080]]') fail('default windows')
if (!String(initial.path).endsWith('turn-cost-prices.json')) fail('path exposed')
if (JSON.stringify(initial.models) !== '{}') fail('no custom models by default')
const catalogIds = initial.catalog.map((entry) => entry.id).sort()
if (JSON.stringify(catalogIds) !== '["deepseek-flash","glm-5"]') fail('catalog should list both providers: ' + JSON.stringify(catalogIds))
const flashEntry = initial.catalog.find((entry) => entry.id === 'deepseek-flash')
if (!flashEntry.priced || flashEntry.custom) fail('built-in alias should mark deepseek-flash as priced')
const glmEntry = initial.catalog.find((entry) => entry.id === 'glm-5')
if (glmEntry.priced) fail('glm-5 should start unpriced')

// ── POST persists and takes effect for the next sample ───────────────────
const changed = {
  prices: {
    flash: { peak: { input: 3, cacheHit: 0.05, output: 10 }, off: { input: 1.5, cacheHit: 0.02, output: 5 } },
    pro: { peak: { input: 9, cacheHit: 0.3, output: 27 }, off: { input: 4.5, cacheHit: 0.15, output: 13.5 } },
  },
  peakWindows: [[600, 660]],
  models: {},
}
let res = await postPrices(changed)
if (res.status !== 200) fail('POST should succeed: ' + res.status + ' ' + res.body)
const stored = JSON.parse(fs.readFileSync(path.join(home, 'turn-cost-prices.json'), 'utf8'))
if (stored.prices.flash.peak.input !== 3) fail('price file not written')

// Wednesday 2026-12-02 10:00 Beijing — inside the new 10:00-11:00 window.
const peakTime = Date.UTC(2026, 11, 2, 2, 0, 0)
const monthStart = Date.UTC(2026, 11, 1, 0, 0, 0)
let state = definition.init({}, 0)
state = definition.apply(state, { type: 'turn/start', time: monthStart, data: { turn: 1 } })
state = sample(state, 1, 1, 'deepseek-flash', peakTime, { input: 1000000 })
const view = definition.wire.view(state)
if (view.currency !== 'CNY') fail('view currency')
if (Math.abs(view.turns['1'].cost - 3) > 1e-9) fail('new peak price should price the sample: ' + view.turns['1'].cost)

// 09:00 is now off-peak because the window moved.
const offTime = Date.UTC(2026, 11, 2, 1, 0, 0)
state = sample(state, 1, 2, 'deepseek-flash', offTime, { input: 1000000 })
const off = definition.wire.view(state).turns['1']
if (Math.abs(off.cost - 4.5) > 1e-9) fail('09:00 should be off-peak after the window moved: ' + off.cost)

// ── Custom per-model rates: single rate, no peak/off split ───────────────
res = await postPrices({ ...changed, models: { 'glm-5': { input: 20, cacheHit: 2, output: 60 } } })
if (res.status !== 200) fail('custom model POST failed: ' + res.status + ' ' + res.body)
const customView = JSON.parse(res.body)
if (customView.models['glm-5'].input !== 20) fail('custom model should be returned')
const glmEntryAfter = customView.catalog.find((entry) => entry.id === 'glm-5')
if (!glmEntryAfter.priced || !glmEntryAfter.custom) fail('catalog should mark glm-5 as custom-priced')

const customState = sample(definition.init({}, 0), 1, 1, 'glm-5', peakTime, { input: 1000000, output: 500000 })
const customCost = definition.wire.view(customState).turns['1'].cost
if (Math.abs(customCost - 50) > 1e-9) fail('custom rate: 1M input × 20 + 0.5M output × 60 = 50, got ' + customCost)
const customOff = definition.wire.view(sample(definition.init({}, 0), 1, 1, 'glm-5', offTime, { input: 1000000 })).turns['1'].cost
if (Math.abs(customOff - 20) > 1e-9) fail('custom rate must not depend on the peak window, got ' + customOff)

// A custom rate for a built-in alias wins over the tier table.
res = await postPrices({ ...changed, models: { 'deepseek-flash': { input: 7, cacheHit: 0.1, output: 8 } } })
if (res.status !== 200) fail('alias override POST failed')
const aliasState = sample(definition.init({}, 0), 1, 1, 'deepseek-flash', peakTime, { input: 1000000 })
if (Math.abs(definition.wire.view(aliasState).turns['1'].cost - 7) > 1e-9) fail('custom rate should win over the alias table')

// Unknown models stay unpriced rather than guessing.
const unknownState = sample(definition.init({}, 0), 1, 1, 'nobody-knows-me', peakTime, { input: 1000000 })
const unknownTurn = definition.wire.view(unknownState).turns['1']
if (unknownTurn.cost !== 0 || unknownTurn.unpriced !== true) fail('unknown model should be unpriced')

// ── Prices are recorded at sampling time ─────────────────────────────────
res = await postPrices({ ...changed, models: {} })
if (res.status !== 200) fail('reset POST failed')
const lockedState = sample(definition.init({}, 0), 1, 1, 'deepseek-flash', peakTime, { input: 1000000 })
res = await postPrices({
  ...changed,
  prices: { ...changed.prices, flash: { peak: { input: 100, cacheHit: 0.05, output: 10 }, off: { input: 1.5, cacheHit: 0.02, output: 5 } } },
  models: {},
})
const lockedView = definition.wire.view(lockedState).turns['1']
if (Math.abs(lockedView.cost - 3) > 1e-9) fail('price change must not reprice the past sample: ' + lockedView.cost)

// Retry replacement still works with stored amounts.
state = sample(definition.init({}, 0), 2, 1, 'deepseek-flash', peakTime, { input: 1000000 })
const retried = sample(state, 2, 1, 'deepseek-flash', peakTime, { input: 2000000 })
const retriedTurn = definition.wire.view(retried).turns['2']
if (Math.abs(retriedTurn.cost - 200) > 1e-9) fail('retry replacement should replace, not add: ' + retriedTurn.cost)

// ── Validation rejects garbage with a readable message ───────────────────
const rejects = (payload, needle) => {
  try {
    validateConfig(payload)
  } catch (error) {
    if (!String(error.message).includes(needle)) fail('wrong message: ' + error.message)
    return
  }
  fail('payload should be rejected: ' + JSON.stringify(payload))
}
rejects({ prices: { flash: { peak: { input: 'abc' } }, pro: {} }, peakWindows: [] }, 'flash.peak.input')
rejects({ prices: changed.prices, peakWindows: [[700, 600]] }, '结束时间需晚于开始时间')
rejects({ prices: changed.prices, peakWindows: [[1, 2], [3, 4], [5, 6], [7, 8], [9, 10]] }, '最多 4 段')
rejects({ prices: changed.prices, peakWindows: [], models: { '  ': { input: 1, cacheHit: 0, output: 0 } } }, '模型 id 不能为空')
rejects({ prices: changed.prices, peakWindows: [], models: { 'm': { input: -1 } } }, '模型 m 的输入单价')

res = response()
await route.handler(finished(request('POST', JSON.stringify({ prices: { flash: {}, pro: {} }, peakWindows: [] }))), res)
if (res.status !== 400) fail('invalid POST should answer 400: ' + res.status)
if (!JSON.parse(res.body).error.includes('flash.peak.input')) fail('400 body should name the field')

// ── 405 for other methods ────────────────────────────────────────────────
res = response()
route.handler(request('DELETE'), res)
if (res.status !== 405) fail('DELETE should be 405')

fs.rmSync(home, { recursive: true, force: true })
console.log('ALL HOST ASSERTIONS PASSED')
