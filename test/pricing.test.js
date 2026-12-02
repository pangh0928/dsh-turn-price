import assert from 'node:assert/strict'
import { apply } from '../index.js'

const registered = []
const ctx = {
  effect(fn) { fn(); return () => {} },
  sessionProjections: { register(definition) { registered.push(definition); return Promise.resolve({ dispose: async () => {} }) } },
}

apply(ctx)
const definition = registered[0]

// 2026-12-02 10:20 Beijing (Wednesday) → peak.
const PEAK_TIME = Date.UTC(2026, 11, 2, 2, 20)
// 2026-12-02 03:00 Beijing → off-peak.
const OFF_TIME = Date.UTC(2026, 11, 1, 19, 0)
// 2026-12-05 10:20 Beijing (Saturday) → off-peak.
const WEEKEND_TIME = Date.UTC(2026, 11, 5, 2, 20)

let state = definition.init()
const event = (time, turn, model, usage) => ({
  type: 'assistant/message',
  time,
  data: { turn, step: 1, message: { source: { kind: 'model', provider: 'deepseek-official', model } }, usage },
})

state = definition.apply(state, event(PEAK_TIME, 1, 'deepseek-flash', { inputTokens: 1_000_000, outputTokens: 1_000_000 }))
state = definition.apply(state, event(OFF_TIME, 1, 'deepseek-flash', { inputTokens: 1_000_000, outputTokens: 1_000_000 }))
state = definition.apply(state, event(WEEKEND_TIME, 2, 'deepseek-pro', { inputTokens: 500_000, cacheReadTokens: 500_000, outputTokens: 1_000_000 }))
state = definition.apply(state, event(PEAK_TIME, 3, 'some-other-model', { inputTokens: 100, outputTokens: 100 }))

// Ignored event must return the same reference.
assert.equal(definition.apply(state, { type: 'turn/end', time: PEAK_TIME, data: { turn: 1 } }), state)

const view = definition.wire.view(state)
console.log(JSON.stringify(view, null, 2))

// Turn 1: flash peak (¥2 + ¥8) + flash off (¥1 + ¥4) = ¥15.
assert.equal(view.turns['1'].cost, 15)
// Turn 2: pro off-peak: miss 500k × ¥4.5 + hit 500k × ¥0.15 + 1M × ¥13.5 = 2.25 + 0.075 + 13.5 = ¥15.825.
assert.equal(view.turns['2'].cost, 15.825)
assert.equal(view.turns['2'].miss, 500_000)
assert.equal(view.turns['2'].hit, 500_000)
// Turn 3: unknown model stays unpriced and contributes ¥0.
assert.equal(view.turns['3'].cost, 0)
assert.equal(view.turns['3'].unpriced, true)
// Total = 15 + 15.825.
assert.equal(view.total.cost, 30.825)
assert.equal(view.total.unpriced, true)
assert.equal(view.total.peakTokens, 2_000_200)

// Same turn+step: the newer sample replaces the older one instead of adding up.
let replaced = definition.init()
replaced = definition.apply(replaced, event(PEAK_TIME, 1, 'deepseek-flash', { inputTokens: 1000, outputTokens: 0 }))
replaced = definition.apply(replaced, event(PEAK_TIME, 1, 'deepseek-flash', { inputTokens: 2000, outputTokens: 0 }))
assert.equal(definition.wire.view(replaced).turns['1'].miss, 2000)

// After llm/retry-started the next sample is a fresh attempt, so both count.
let retried = definition.init()
retried = definition.apply(retried, event(PEAK_TIME, 1, 'deepseek-flash', { inputTokens: 1000, outputTokens: 0 }))
retried = definition.apply(retried, { type: 'llm/retry-started', time: PEAK_TIME, data: { turn: 1, step: 1 } })
retried = definition.apply(retried, event(PEAK_TIME, 1, 'deepseek-flash', { inputTokens: 2000, outputTokens: 0 }))
assert.equal(definition.wire.view(retried).turns['1'].miss, 3000)

// Failed attempts are billed too, and the final message for the step replaces them.
let attempted = definition.init()
attempted = definition.apply(attempted, {
  type: 'assistant/attempt',
  time: PEAK_TIME,
  data: { turn: 1, step: 1, stream: [{ type: 'usage', usage: { inputTokens: 700, outputTokens: 30 } }] },
})
assert.equal(definition.wire.view(attempted).turns['1'].miss, 700)
assert.equal(definition.wire.view(attempted).turns['1'].out, 30)

console.log('ALL ASSERTIONS PASSED')

