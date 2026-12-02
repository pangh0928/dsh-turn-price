// Offline harness for the turn-cost client half: no DOM, no Harness runtime.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
let loaded

globalThis.window = {
  __ModuleLoader__: {
    load(entry) {
      loaded = entry
    },
  },
}
globalThis.document = {
  documentElement: { lang: 'zh-CN' },
}

// Hooks-capable React stand-in: one state/effect frame per render pass, and a
// microtask re-render whenever a setter runs.
const hooks = { states: [], effects: [], memo: new Map(), cursor: 0, effectCursor: 0 }
let mounted = null
let mountedProps = null
let latest = null
let scheduled = false

function schedule() {
  if (scheduled) return
  scheduled = true
  queueMicrotask(() => {
    scheduled = false
    if (mounted !== null) renderFrame()
  })
}

function renderFrame() {
  hooks.cursor = 0
  hooks.effectCursor = 0
  hooks.effects = []
  latest = mounted(mountedProps)
  const pending = hooks.effects
  hooks.effects = []
  for (const effect of pending) {
    const cleanup = effect()
    if (typeof cleanup === 'function') hooks.effects.push(cleanup)
  }
  return latest
}

function resetFrame() {
  hooks.states = []
  hooks.effects = []
  hooks.memo = new Map()
  hooks.cursor = 0
  hooks.effectCursor = 0
}

function renderOnce(Component, props) {
  resetFrame()
  mounted = null
  return Component(props)
}

const reactShim = {
  useState(initial) {
    const index = hooks.cursor++
    if (hooks.states.length <= index) hooks.states[index] = typeof initial === 'function' ? initial() : initial
    const set = (next) => {
      hooks.states[index] = typeof next === 'function' ? next(hooks.states[index]) : next
      schedule()
    }
    return [hooks.states[index], set]
  },
  useEffect(effect, deps) {
    const index = hooks.effectCursor++
    const key = deps === undefined ? 'always-' + index : JSON.stringify(deps)
    if (hooks.memo.get(index) === key) return
    hooks.memo.set(index, key)
    hooks.effects.push(effect)
  },
  createElement(type, props, ...children) {
    const flat = children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false)
    const element = { type, props: { ...(props ?? {}) } }
    if (flat.length === 1) element.props.children = flat[0]
    if (flat.length > 1) element.props.children = flat
    return typeof type === 'function' ? type({ ...element.props }) : element
  },
}

const source = fs.readFileSync(path.join(here, 'client.js'), 'utf8')
const factoryRequire = (id) => {
  if (id === 'react') return reactShim
  throw new Error('unexpected require: ' + id)
}
new Function('window', 'document', 'require', source)(globalThis.window, globalThis.document, factoryRequire)

const fail = (message) => {
  console.error('FAIL: ' + message)
  process.exit(1)
}

if (!loaded || loaded.id !== 'dsh-turn-price') fail('bundle id')
const plugin = loaded.factory(factoryRequire)
if (!plugin || !Array.isArray(plugin.inject) || plugin.inject[0] !== 'slots') fail('plugin export shape')

const registrations = {}
const injected = []
const ctx = {
  on(event) {
    injected.push('on:' + event)
    return () => {}
  },
  effect(effect, label) {
    injected.push(label)
    return effect()
  },
  slots: {
    inject(name, contribution) {
      injected.push('inject:' + name)
      contribution()
    },
    register(spec, component) {
      registrations[spec.name] = { spec, component }
      return () => {}
    },
  },
}
plugin.apply(ctx)

// ── Turn line ─────────────────────────────────────────────────────────────
const rowRegistration = registrations['conversation.chat.turnTail']
if (!rowRegistration) fail('turnTail registration missing')
if (rowRegistration.spec.id !== 'dsh-turn-price') fail('slot id')
if (rowRegistration.spec.order !== 100) fail('slot order should sit last, near the action row')
if (!injected.includes('inject:conversation.chat.turnTail')) fail('slot injection')
if (!injected.includes('on:locale/change')) fail('locale subscription')

const Row = rowRegistration.component

const view = {
  currency: 'CNY',
  total: { cost: 3.72, unpriced: false, miss: 1500000, hit: 500000, write: 0, out: 2000000, peakTokens: 2000200, offTokens: 3000000 },
  turns: {
    '1': { cost: 0.2365, unpriced: false, miss: 1000000, hit: 0, write: 0, out: 1000000, peakTokens: 2000000, offTokens: 0 },
    '2': { cost: 0.68, unpriced: false, miss: 500000, hit: 500000, write: 0, out: 1000000, peakTokens: 200, offTokens: 3000000 },
  },
  lastTurn: 2,
}

function texts(node, target = []) {
  if (node === null || node === undefined) return target
  if (typeof node === 'string') {
    target.push(node)
    return target
  }
  if (Array.isArray(node)) {
    for (const child of node) texts(child, target)
    return target
  }
  texts(node.props?.children, target)
  return target
}

function walk(node, visit) {
  if (node === null || node === undefined || node === false) return
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit)
    return
  }
  if (typeof node !== 'object') return
  visit(node)
  walk(node.props?.children, visit)
}

const cells = (node) => (Array.isArray(node.props.children) ? node.props.children : [node.props.children])

const older = renderOnce(Row, { turn: { turn: 1 }, useProjection: () => view })
const olderLine = texts(older).join('').replace(/\s+/g, '')
console.log('turn 1 (not newest):', olderLine)
if (older.type !== 'div' || older.props.className !== 'dsh-turn-price') fail('row should be a single plain line')
if (!olderLine.includes('\u672c\u8f6e\u00a50.24')) fail('sub-cent amounts round to cents: ' + olderLine)
if (olderLine.includes('\u672c\u6b21\u5bf9\u8bdd')) fail('older turn must not repeat the running total')
console.log('older aria:', older.props['aria-label'])
if (older.props.role !== 'group' || !older.props['aria-label'].includes('\u00a50.24')) fail('older aria-label')

const rowStyle = older.props.style
if (rowStyle === undefined) fail('row must carry inline style')
if (rowStyle.justifyContent !== 'flex-end' && rowStyle.alignSelf !== 'flex-end') fail('row must sit on the right')
if (rowStyle.gap !== '12px') fail('the two amounts need breathing room')
if (rowStyle.display !== 'flex') fail('row layout')
if (!String(rowStyle.color).includes('--dsw-alias-label-secondary')) fail('label tone should use the theme')
const amountStyle = cells(older)[0].props.children[1].props.style
if (!String(amountStyle.color).includes('--dsw-alias-label-primary')) fail('amount tone should use the theme')
if (amountStyle.fontWeight !== 500) fail('amount weight')

const newest = renderOnce(Row, { turn: { turn: 2 }, useProjection: () => view })
const newestLine = texts(newest).join('').replace(/\s+/g, '')
console.log('turn 2 (newest):', newestLine)
if (!newestLine.includes('\u672c\u8f6e\u00a50.68')) fail('newest turn amount')
if (!newestLine.includes('\u672c\u6b21\u5bf9\u8bdd\u00a53.72')) fail('newest total amount')
if (cells(newest).length !== 3) fail('newest turn shows turn cell, divider, total cell')
if (cells(newest)[1].props['aria-hidden'] !== 'true') fail('divider is decorative')
console.log('newest aria:', newest.props['aria-label'])

if (renderOnce(Row, { turn: { turn: 7 }, useProjection: () => view }) !== null) fail('unknown turn must render nothing')
if (renderOnce(Row, { turn: { turn: 1 }, useProjection: () => ({ currency: 'CNY', total: { cost: 0 }, turns: {}, lastTurn: null }) }) !== null) {
  fail('empty projection must render nothing')
}

const unpriced = renderOnce(Row, { turn: { turn: 1 }, useProjection: () => ({ turns: { '1': { cost: 0, unpriced: true } }, total: { cost: 0, unpriced: true }, lastTurn: 1 }) })
const unpricedLine = texts(unpriced).join('')
if (!unpricedLine.includes('\u2014')) fail('an unpriced turn must not read as free')
if (!unpriced.props['aria-label'].includes('\u542b\u672a\u8ba1\u4ef7\u6a21\u578b')) fail('unpriced aria hint')

const dashed = renderOnce(Row, { turn: { turn: 1 }, useProjection: () => ({ turns: { '1': { cost: 2.5, unpriced: true } }, total: { cost: 2.5, unpriced: true }, lastTurn: 1 }) })
const dashedLine = texts(dashed).join('')
if (!dashedLine.includes('\u00a52.50*')) fail('partially priced amounts keep a marker')

document.documentElement.lang = 'en-US'
const english = renderOnce(Row, { turn: { turn: 2 }, useProjection: () => view })
if (!texts(english).join('').includes('Conversation')) fail('english copy')
document.documentElement.lang = 'zh-CN'

const thousands = renderOnce(Row, { turn: { turn: 1 }, useProjection: () => ({ turns: { '1': { cost: 12345.678 } }, total: { cost: 12345.678 }, lastTurn: 1 }) })
if (!texts(thousands).join('').includes('\u00a512,345.68')) fail('thousands separator')

// ── Settings section ──────────────────────────────────────────────────────
const sectionRegistration = registrations['settings.section']
if (!sectionRegistration) fail('settings.section registration missing')
if (sectionRegistration.spec.id !== 'dsh-turn-price') fail('settings section id')
if (sectionRegistration.spec.order !== 31) fail('settings section should sit right after usage-billing')
if (typeof sectionRegistration.spec.label !== 'function') fail('settings label must be a thunk so it follows the locale')
if (sectionRegistration.spec.label() !== '\u8ba1\u4ef7\u8bbe\u7f6e') fail('settings label (zh): ' + sectionRegistration.spec.label())
document.documentElement.lang = 'en-US'
if (sectionRegistration.spec.label() !== 'Pricing') fail('settings label (en)')
document.documentElement.lang = 'zh-CN'

const payload = {
  prices: {
    flash: { peak: { input: 2, cacheHit: 0.04, output: 8 }, off: { input: 1, cacheHit: 0.02, output: 4 } },
    pro: { peak: { input: 9, cacheHit: 0.3, output: 27 }, off: { input: 4.5, cacheHit: 0.15, output: 13.5 } },
  },
  peakWindows: [[540, 720], [840, 1080]],
  models: {},
  catalog: [
    { provider: 'deepseek-official', providerName: 'DeepSeek', id: 'deepseek-flash', name: 'DeepSeek Flash', priced: true, custom: false },
    { provider: 'other', providerName: 'Other', id: 'glm-5', name: 'GLM 5', priced: false, custom: false },
  ],
  defaults: {
    prices: {
      flash: { peak: { input: 2, cacheHit: 0.04, output: 8 }, off: { input: 1, cacheHit: 0.02, output: 4 } },
      pro: { peak: { input: 9, cacheHit: 0.3, output: 27 }, off: { input: 4.5, cacheHit: 0.15, output: 13.5 } },
    },
    peakWindows: [[540, 720], [840, 1080]],
  },
  path: 'C:/Users/x/.dsh/turn-cost-prices.json',
}

let posted = null
globalThis.fetch = async (url, options) => {
  if (options && options.method === 'POST') {
    posted = { url, body: JSON.parse(options.body) }
    return { ok: true, status: 200, json: async () => ({ ...payload, ...posted.body }) }
  }
  return { ok: true, status: 200, json: async () => payload }
}

mounted = sectionRegistration.component
mountedProps = {}
latest = renderFrame()
await new Promise((resolve) => setTimeout(resolve, 20))
latest = renderFrame()

const numberInputs = []
const timeInputs = []
const buttons = []
walk(latest, (node) => {
  if (node.type === 'input' && node.props.type === 'number') numberInputs.push(node)
  if (node.type === 'input' && node.props.type === 'time') timeInputs.push(node)
  if (node.type === 'button') buttons.push(node)
})

const sectionText = texts(latest).join('')
if (!sectionText.includes('\u8ba1\u4ef7\u8bbe\u7f6e')) fail('settings title missing')
if (numberInputs.length !== 12) fail('six prices per model band should be editable: ' + numberInputs.length)
const peakInput = numberInputs.find((node) => String(node.props['aria-label'] || '').includes('Flash \u5cf0\u65f6 \u8f93\u5165'))
if (!peakInput) fail('flash peak input field not found')
if (peakInput.props.value !== '2') fail('flash peak input price should load from host: ' + peakInput.props.value)
if (timeInputs.length !== 4) fail('two peak windows should show four time fields: ' + timeInputs.length)
if (timeInputs[0].props.value !== '09:00' || timeInputs[1].props.value !== '12:00') fail('time fields render HH:MM')
if (timeInputs[2].props.value !== '14:00' || timeInputs[3].props.value !== '18:00') fail('second window renders HH:MM')
if (!sectionText.includes('turn-cost-prices.json')) fail('settings should show the file path')
if (!sectionText.includes('\u5355\u4f4d\uff1a\u5143 / \u767e\u4e07 token')) fail('unit scale should be written next to the model name')
const yuanLabels = texts(latest).filter((entry) => entry === '\u5143').length
if (yuanLabels !== 12) fail('every price field should carry its 元 unit: ' + yuanLabels)
if (!sectionText.includes('\u5f53\u524d\u4e3a\u5cf0\u65f6') && !sectionText.includes('\u5f53\u524d\u4e3a\u8c37\u65f6')) fail('settings should say which band applies right now')
if (!sectionText.includes('+ \u6dfb\u52a0\u4e00\u6bb5')) fail('add-window button should read as a sentence')

const saveButton = buttons.find((node) => texts(node).join('') === '\u4fdd\u5b58')
if (!saveButton) fail('save button missing')
saveButton.props.onClick()
await new Promise((resolve) => setTimeout(resolve, 20))
if (posted === null) fail('save did not POST')
if (posted.url !== '/api/turn-cost/prices') fail('save should hit the price route')
if (posted.body.prices.pro.off.output !== 13.5) fail('save payload should carry current prices')
if (JSON.stringify(posted.body.peakWindows) !== '[[540,720],[840,1080]]') fail('save payload should carry minutes: ' + JSON.stringify(posted.body.peakWindows))

// Editing a price flows into the next save.
const draftInput = numberInputs[0]
draftInput.props.onChange({ target: { value: '3.5' } })
await new Promise((resolve) => setTimeout(resolve, 5))
latest = renderFrame()
if (!texts(latest).join('').includes('\u6709\u672a\u4fdd\u5b58\u7684\u4fee\u6539')) fail('an edited draft should be marked unsaved')
posted = null
walk(latest, (node) => {
  if (node.type === 'button' && texts(node).join('') === '\u4fdd\u5b58') node.props.onClick()
})
await new Promise((resolve) => setTimeout(resolve, 20))
if (posted === null) fail('second save did not POST')
if (posted.body.prices.flash.peak.input !== 3.5) fail('edited price should be saved: ' + posted.body.prices.flash.peak.input)

// ── Custom model rows ────────────────────────────────────────────────────
latest = renderFrame()
if (!texts(latest).join('').includes('\u5176\u5b83\u6a21\u578b')) fail('custom models card title missing')
let chipButton = null
walk(latest, (node) => {
  if (node.type === 'button' && texts(node).join('') === 'glm-5') chipButton = node
})
if (!chipButton) fail('an unpriced catalog model should offer a chip')
chipButton.props.onClick()
await new Promise((resolve) => setTimeout(resolve, 5))
latest = renderFrame()

const modelIdInputs = []
const allNumberInputs = []
walk(latest, (node) => {
  if (node.type === 'input' && node.props.type === 'text' && String(node.props['aria-label'] || '').indexOf('\u6a21\u578b id') === 0) modelIdInputs.push(node)
  if (node.type === 'input' && node.props.type === 'number') allNumberInputs.push(node)
})
if (modelIdInputs.length !== 1) fail('custom model id field missing: ' + modelIdInputs.length)
if (modelIdInputs[0].props.value !== 'glm-5') fail('chip should prefill the model id: ' + modelIdInputs[0].props.value)
if (allNumberInputs.length !== 15) fail('custom row should add three number fields: ' + allNumberInputs.length)
const customInput = allNumberInputs.find((node) => String(node.props['aria-label']) === 'glm-5 \u8f93\u5165')
const customOutput = allNumberInputs.find((node) => String(node.props['aria-label']) === 'glm-5 \u8f93\u51fa')
if (!customInput || !customOutput) fail('custom fields should be labelled by the model id')
customInput.props.onChange({ target: { value: '20' } })
await new Promise((resolve) => setTimeout(resolve, 5))
latest = renderFrame()
walk(latest, (node) => {
  if (node.type === 'input' && String(node.props['aria-label']) === 'glm-5 \u8f93\u51fa') node.props.onChange({ target: { value: '60' } })
})
await new Promise((resolve) => setTimeout(resolve, 5))
latest = renderFrame()
posted = null
walk(latest, (node) => {
  if (node.type === 'button' && texts(node).join('') === '\u4fdd\u5b58') node.props.onClick()
})
await new Promise((resolve) => setTimeout(resolve, 20))
if (posted === null) fail('save with a custom model did not POST')
if (!posted.body.models || !posted.body.models['glm-5']) fail('custom model should be saved: ' + JSON.stringify(posted.body.models))
if (posted.body.models['glm-5'].input !== 20) fail('custom input price should be saved: ' + posted.body.models['glm-5'].input)
if (posted.body.models['glm-5'].output !== 60) fail('custom output price should be saved: ' + posted.body.models['glm-5'].output)

console.log('\nALL CLIENT ASSERTIONS PASSED')
