/**
 * 每轮对话花费（Host 半）。
 *
 * 订阅 `sessionProjections`，折叠每条 `assistant/message` / `assistant/attempt`
 * 上报的 token 用量，按人民币原生价目算钱，并把结果作为 `turnCost` 投影推给
 * Web 客户端。内置价目对齐 DeepSeek 官方口径（北京时间 09:00-12:00 /
 * 14:00-18:00 为峰时，周末全天谷时），峰时单价为谷时的 2 倍；其它模型可以在
 * 设置页里逐个填单价，走单一费率。
 *
 * 用量口径与核心 `tokenUsage` 投影一致：`inputTokens` 是**未命中缓存**的输入，
 * 缓存命中与缓存写入分别由 `cacheReadTokens` / `cacheWriteTokens` 上报。
 * 每笔采样在记账时就按当时生效的价目算出金额并写进投影状态，所以改价只影响
 * 之后结束的轮次，已记下的金额不变。
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** 插件名（诊断用）。 */
export const name = 'dsh-turn-price'

/** 只依赖投影服务。 */
export const inject = ['sessionProjections']

/**
 * 每 1M token 的人民币单价（DeepSeek 官方目录口径，插件的出厂默认值）。
 * flash 为 V4.1 Flash，pro 为 V4 Pro；谷时价是峰时价的一半。
 */
const DEFAULT_PRICES = {
  flash: {
    peak: { input: 2, cacheHit: 0.04, output: 8 },
    off: { input: 1, cacheHit: 0.02, output: 4 },
  },
  pro: {
    peak: { input: 9, cacheHit: 0.3, output: 27 },
    off: { input: 4.5, cacheHit: 0.15, output: 13.5 },
  },
}

/** 模型 id 归一化后到这个档位；按最长前缀优先匹配。 */
const MODEL_ALIASES = [
  ['deepseekv41flash', 'flash'],
  ['deepseekv4flash', 'flash'],
  ['deepseekflash', 'flash'],
  ['flashvisionexp', 'flash'],
  ['deepseekv4pro', 'pro'],
  ['deepseekpro', 'pro'],
  ['deepseekv4', 'flash'],
  ['flash', 'flash'],
  ['pro', 'pro'],
]

/** 峰时窗口的出厂默认值（北京时间，分钟数左闭右开）。 */
const DEFAULT_PEAK_WINDOWS = [
  [9 * 60, 12 * 60],
  [14 * 60, 18 * 60],
]

/** 北京时间的固定 UTC 偏移（毫秒）；本插件不做夏令时。 */
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000

/** 价目文件名：放在 DSH_HOME 下，卸载重装也不会丢。 */
const PRICE_FILE_NAME = 'turn-cost-prices.json'

/** 模型目录的缓存时长：设置页反复打开时不要每次都打 provider 接口。 */
const CATALOG_TTL_MS = 30 * 1000

/** 当前生效的价目、峰时窗口与自定义模型单价；设置页写入后原地替换。 */
let prices = cloneJson(DEFAULT_PRICES)
let peakWindows = cloneJson(DEFAULT_PEAK_WINDOWS)
/** 归一化模型 id → `{ id, input, cacheHit, output }`。 */
let customModels = {}

/** 最近一次枚举到的模型目录。 */
let catalogCache = { at: 0, entries: [] }

/** 状态/视图都按 JSON 透传：这里只需要 `parse` 能通过。 */
const IDENTITY_SCHEMA = { parse: (value) => value }

/** 深拷贝一份纯 JSON 值（价目都是数字，足够用）。 */
function cloneJson(value) {
  return JSON.parse(JSON.stringify(value))
}

/** 价目文件的绝对路径。 */
function configFile() {
  const home = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim() !== ''
    ? process.env.DSH_HOME.trim()
    : path.join(os.homedir(), '.dsh')
  return path.join(home, PRICE_FILE_NAME)
}

/**
 * 读一个必填的非负数。
 * @param {unknown} value - 设置页传来的原始值（可能是字符串）。
 * @param {string} label - 出错时写进消息的字段名。
 * @param {number} max - 允许的上限。
 * @returns {number}
 */
function readNumber(value, label, max) {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  if (!Number.isFinite(numeric)) throw new Error(`${label} 必须是数字`)
  if (numeric < 0 || numeric > max) throw new Error(`${label} 需在 0–${max} 之间`)
  return Math.round(numeric * 1e6) / 1e6
}

/**
 * 把模型 id 归一化成可匹配的紧凑串：去掉 provider 前缀与分隔符。
 * @param {unknown} modelId - 原始模型 id。
 * @returns {string} 例如 `deepseek/deepseek-v4.1-flash` → `deepseekv41flash`。
 */
function normalizeModelId(modelId) {
  return typeof modelId === 'string' ? modelId.trim().toLowerCase().replace(/^[^/]*\//, '').replace(/[^a-z0-9]/g, '') : ''
}

/**
 * 把「原始 id → 单价」映射成「归一化 id → 单价」，后写入的同名项覆盖先写入的。
 * @param {Record<string, { input: number, cacheHit: number, output: number }>} models
 */
function indexModels(models) {
  const index = {}
  for (const [id, price] of Object.entries(models ?? {})) {
    const normalized = normalizeModelId(id)
    if (normalized === '') continue
    index[normalized] = { id, input: price.input, cacheHit: price.cacheHit, output: price.output }
  }
  return index
}

/**
 * 校验设置页提交的配置，返回规范化副本；任何非法字段都抛中文错误。
 * @param {unknown} input - `{ prices, peakWindows, models }`。
 */
export function validateConfig(input) {
  if (!input || typeof input !== 'object') throw new Error('配置必须是 JSON 对象')
  const source = input.prices && typeof input.prices === 'object' ? input.prices : {}
  const nextPrices = {}
  for (const model of Object.keys(DEFAULT_PRICES)) {
    nextPrices[model] = {}
    for (const band of ['peak', 'off']) {
      const row = source[model] && typeof source[model] === 'object' ? source[model][band] : undefined
      const fields = row && typeof row === 'object' ? row : {}
      nextPrices[model][band] = {
        input: readNumber(fields.input, `${model}.${band}.input`, 1e6),
        cacheHit: readNumber(fields.cacheHit, `${model}.${band}.cacheHit`, 1e6),
        output: readNumber(fields.output, `${model}.${band}.output`, 1e6),
      }
    }
  }
  const windows = Array.isArray(input.peakWindows) ? input.peakWindows : []
  if (windows.length > 4) throw new Error('峰时窗口最多 4 段')
  const nextWindows = windows.map((entry, index) => {
    const pair = Array.isArray(entry) ? entry : []
    const start = readNumber(pair[0], `峰时窗口 ${index + 1} 开始时间`, 1440)
    const end = readNumber(pair[1], `峰时窗口 ${index + 1} 结束时间`, 1440)
    if (start >= end) throw new Error(`峰时窗口 ${index + 1} 的结束时间需晚于开始时间`)
    return [Math.round(start), Math.round(end)]
  })
  nextWindows.sort((left, right) => left[0] - right[0])
  const modelSource = input.models && typeof input.models === 'object' && !Array.isArray(input.models) ? input.models : {}
  const nextModels = {}
  for (const [rawId, row] of Object.entries(modelSource)) {
    const id = typeof rawId === 'string' ? rawId.trim() : ''
    if (id === '') throw new Error('模型 id 不能为空')
    if (id.length > 160) throw new Error('模型 id 不能超过 160 个字符')
    if (normalizeModelId(id) === '') throw new Error(`模型 id「${id}」不含可识别的字符`)
    if (nextModels[id] !== undefined) throw new Error(`模型 id「${id}」重复`)
    const fields = row && typeof row === 'object' ? row : {}
    nextModels[id] = {
      input: readNumber(fields.input, `模型 ${id} 的输入单价`, 1e6),
      cacheHit: readNumber(fields.cacheHit, `模型 ${id} 的缓存命中单价`, 1e6),
      output: readNumber(fields.output, `模型 ${id} 的输出单价`, 1e6),
    }
  }
  return { prices: nextPrices, peakWindows: nextWindows, models: nextModels }
}

/** 读价目文件；不存在或损坏时静默沿用默认值。 */
function loadConfig() {
  const file = configFile()
  try {
    const config = validateConfig(JSON.parse(readFileSync(file, 'utf8')))
    prices = config.prices
    peakWindows = config.peakWindows
    customModels = indexModels(config.models)
  } catch (error) {
    if (error && error.code !== 'ENOENT') console.warn('[dsh-turn-price] 价目文件不可用，改用内置默认值：', error)
  }
}

/** 原子写入价目文件（先写临时文件再改名，避免半截 JSON）。 */
function saveConfig(config) {
  const file = configFile()
  mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  renameSync(temporary, file)
  return file
}

/**
 * 分批提交时只有最后一份配置生效：`handlePrices` 校验与写盘之间没有 await，
 * 所以这里直接返回当前内存值的快照即可。
 */
function currentModels() {
  const models = {}
  for (const entry of Object.values(customModels)) {
    models[entry.id] = { input: entry.input, cacheHit: entry.cacheHit, output: entry.output }
  }
  return models
}

/** 设置页 GET 的载荷：当前值 + 出厂默认值 + 文件位置 + 已配置模型目录。 */
function pricesPayload(catalog) {
  return {
    prices,
    peakWindows,
    models: currentModels(),
    defaults: { prices: DEFAULT_PRICES, peakWindows: DEFAULT_PEAK_WINDOWS, models: {} },
    catalog,
    path: configFile(),
  }
}

/** 写一个 JSON 响应。 */
function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(body)
}

/** 读请求体（上限 64KB）。 */
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > 64 * 1024) {
        reject(new Error('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/**
 * 枚举当前配置了适配器的 provider 与其模型；任何一层失败都退化成空目录，
 * 设置页仍然可用（只是列表为空，仍可手填模型 id）。
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
async function listCatalog(ctx) {
  if (Date.now() - catalogCache.at < CATALOG_TTL_MS) return catalogCache.entries
  const llm = typeof ctx?.get === 'function' ? ctx.get('llm') : undefined
  const entries = []
  if (llm && typeof llm.listProviders === 'function') {
    try {
      const providers = await llm.listProviders()
      for (const provider of Array.isArray(providers) ? providers : []) {
        if (!provider || typeof provider.id !== 'string') continue
        try {
          const models = await llm.listModels(provider.id)
          for (const model of Array.isArray(models) ? models : []) {
            if (!model || typeof model.id !== 'string' || model.id === '') continue
            const custom = customModels[normalizeModelId(model.id)]
            entries.push({
              provider: provider.id,
              providerName: typeof provider.name === 'string' ? provider.name : provider.id,
              id: model.id,
              name: typeof model.name === 'string' && model.name !== '' ? model.name : model.id,
              priced: priceFor(model.id) !== undefined,
              custom: custom !== undefined,
            })
          }
        } catch (error) {
          console.warn(`[dsh-turn-price] 读取 ${provider.id} 的模型目录失败：`, error)
        }
      }
    } catch (error) {
      console.warn('[dsh-turn-price] 读取 provider 列表失败：', error)
    }
  }
  catalogCache = { at: Date.now(), entries }
  return entries
}

/**
 * `/api/turn-cost/prices`：GET 读当前价目，POST 保存新价目。
 * 路由只在本机进程内被同源的设置页调用，因此不做额外鉴权。
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
function createPricesHandler(ctx) {
  return async function handlePrices(req, res) {
    if (req.method === 'GET') {
      sendJson(res, 200, pricesPayload(await listCatalog(ctx)))
      return
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'GET, POST' })
      res.end()
      return
    }
    try {
      const config = validateConfig(JSON.parse(await readBody(req)))
      prices = config.prices
      peakWindows = config.peakWindows
      customModels = indexModels(config.models)
      saveConfig(config)
      catalogCache = { at: 0, entries: [] }
      sendJson(res, 200, pricesPayload(await listCatalog(ctx)))
    } catch (error) {
      sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
    }
  }
}

/**
 * 查一个模型 id 的计价方式。
 * @param {unknown} modelId - 原始模型 id。
 * @returns {{ bands: typeof DEFAULT_PRICES[keyof typeof DEFAULT_PRICES] } | { flat: { input: number, cacheHit: number, output: number } } | undefined}
 */
function priceFor(modelId) {
  const normalized = normalizeModelId(modelId)
  if (normalized === '') return undefined
  const custom = customModels[normalized]
  if (custom) return { flat: custom }
  for (const [alias, band] of MODEL_ALIASES) {
    if (normalized === alias || (normalized.length > alias.length && normalized.startsWith(alias))) {
      return { bands: prices[band] }
    }
  }
  return undefined
}

/**
 * 判断一个时间点属于峰时还是谷时（北京时间，周末全天谷时）。
 * @param {unknown} time - Unix 毫秒时间戳。
 * @returns {'peak' | 'off'} 计价档。
 */
function bandAtTime(time) {
  if (typeof time !== 'number' || !Number.isFinite(time)) return 'off'
  const beijing = new Date(time + BEIJING_OFFSET_MS)
  const weekday = beijing.getUTCDay()
  if (weekday === 0 || weekday === 6) return 'off'
  const minute = beijing.getUTCHours() * 60 + beijing.getUTCMinutes()
  return peakWindows.some(([start, end]) => minute >= start && minute < end) ? 'peak' : 'off'
}

/** 金额四舍五入到 6 位小数，消除浮点尾数噪声。 */
function roundMoney(value) {
  return Math.round(value * 1e6) / 1e6
}

/** @returns {{ miss: number, hit: number, write: number, out: number, cost: number, unpriced: boolean }} */
function emptyBucket() {
  return { miss: 0, hit: 0, write: 0, out: 0, cost: 0, unpriced: false }
}

/** @returns {{ peak: ReturnType<typeof emptyBucket>, off: ReturnType<typeof emptyBucket> }} */
function emptyGroups() {
  return { peak: emptyBucket(), off: emptyBucket() }
}

/** @returns {number} 非负整数计数。 */
function countOf(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0
}

/**
 * 从事件自带的 model 流记录里找最后一条 usage。
 * @param {unknown} stream - `AssistantStreamRecord[]`。
 * @returns {Record<string, unknown> | undefined}
 */
function streamUsage(stream) {
  if (!Array.isArray(stream)) return undefined
  for (let index = stream.length - 1; index >= 0; index -= 1) {
    const chunk = stream[index]
    if (chunk && chunk.type === 'usage' && chunk.usage && typeof chunk.usage === 'object') return chunk.usage
  }
  return undefined
}

/**
 * 读出一条 assistant 事件的 token 用量（口径同核心 `tokenUsage` 投影）。
 * @param {Record<string, unknown> | undefined} data - 事件 data。
 * @returns {{ miss: number, hit: number, write: number, out: number }}
 */
function readUsage(data) {
  if (!data || typeof data !== 'object') return { miss: 0, hit: 0, write: 0, out: 0 }
  const usage = data.usage && typeof data.usage === 'object' ? data.usage : streamUsage(data.stream)
  if (!usage) return { miss: 0, hit: 0, write: 0, out: 0 }
  return {
    miss: countOf(usage.inputTokens),
    hit: countOf(usage.cacheReadTokens),
    write: countOf(usage.cacheWriteTokens),
    out: countOf(usage.outputTokens),
  }
}

/**
 * 读出这一条 assistant 事件的模型 id。
 * @param {Record<string, unknown> | undefined} data - 事件 data。
 * @returns {string} 模型 id；缺失时为空串（视作未配置价格）。
 */
function modelOf(data) {
  const message = data?.message
  const source = message && typeof message === 'object' ? message.source : undefined
  const model = source && typeof source === 'object' ? source.model : undefined
  return typeof model === 'string' ? model : ''
}

/**
 * 按当前价目给一笔用量算钱。
 * @param {string} model - 模型 id。
 * @param {'peak' | 'off'} band - 时间档（只对内置档位有意义）。
 * @param {{ miss: number, hit: number, write: number, out: number }} usage
 * @returns {{ cost: number, unpriced: boolean }}
 */
function priceUsage(model, band, usage) {
  const price = priceFor(model)
  if (!price) return { cost: 0, unpriced: true }
  if (price.flat) {
    const cost = ((usage.miss + usage.write) * price.flat.input + usage.hit * price.flat.cacheHit + usage.out * price.flat.output) / 1e6
    return { cost: roundMoney(cost), unpriced: false }
  }
  const rate = price.bands[band]
  const cost = ((usage.miss + usage.write) * rate.input + usage.hit * rate.cacheHit + usage.out * rate.output) / 1e6
  return { cost: roundMoney(cost), unpriced: false }
}

/** 累加两个用量桶（金额也相加）。 */
function addBucket(target, delta) {
  target.miss += delta.miss
  target.hit += delta.hit
  target.write += delta.write
  target.out += delta.out
  target.cost = roundMoney(target.cost + delta.cost)
  if (delta.unpriced) target.unpriced = true
  return target
}

/** 减去一个用量桶（重试替换时回滚前一次采样）。 */
function subBucket(target, delta) {
  target.miss = Math.max(0, target.miss - delta.miss)
  target.hit = Math.max(0, target.hit - delta.hit)
  target.write = Math.max(0, target.write - delta.write)
  target.out = Math.max(0, target.out - delta.out)
  target.cost = roundMoney(Math.max(0, target.cost - delta.cost))
  return target
}

/** 把一组（peak/off）桶按当前价目重算金额——仅用于老缓存里没有 cost 字段的桶。 */
function ensureCost(model, groups) {
  const price = priceFor(model)
  const next = emptyGroups()
  for (const band of ['peak', 'off']) {
    const bucket = { ...emptyBucket(), ...(groups?.[band] ?? {}) }
    const priced = priceUsage(model, band, bucket)
    // 老缓存没有 cost/unpriced 字段时按当前价目补算；新缓存原样保留。
    const hasCost = groups?.[band] && typeof groups[band].cost === 'number'
    next[band] = hasCost
      ? bucket
      : { ...bucket, cost: priced.cost, unpriced: priced.unpriced }
  }
  return next
}

/** 汇总一轮（跨模型）的金额与用量。 */
function summarizeTurn(buckets) {
  const total = emptyBucket()
  let peakTokens = 0
  let offTokens = 0
  for (const [model, groups] of Object.entries(buckets ?? {})) {
    const resolved = ensureCost(model, groups)
    addBucket(total, resolved.peak)
    addBucket(total, resolved.off)
    peakTokens += tokenSum(resolved.peak)
    offTokens += tokenSum(resolved.off)
  }
  return {
    cost: total.cost,
    unpriced: total.unpriced,
    miss: total.miss,
    hit: total.hit,
    write: total.write,
    out: total.out,
    peakTokens,
    offTokens,
  }
}

/** 一个桶里的 token 总数（只看用量，不含金额）。 */
function tokenSum(bucket) {
  return bucket.miss + bucket.hit + bucket.write + bucket.out
}

/** 汇总整个会话（所有轮次、所有模型）。 */
function summarizeAll(turnMap) {
  const total = emptyBucket()
  let peakTokens = 0
  let offTokens = 0
  for (const buckets of Object.values(turnMap ?? {})) {
    for (const [model, groups] of Object.entries(buckets ?? {})) {
      const resolved = ensureCost(model, groups)
      addBucket(total, resolved.peak)
      addBucket(total, resolved.off)
      peakTokens += tokenSum(resolved.peak)
      offTokens += tokenSum(resolved.off)
    }
  }
  return {
    cost: total.cost,
    unpriced: total.unpriced,
    miss: total.miss,
    hit: total.hit,
    write: total.write,
    out: total.out,
    peakTokens,
    offTokens,
  }
}

/** 呈现给客户端的视图：金额、用量、分档占比。 */
function viewOfState(state) {
  const turns = {}
  for (const [key, buckets] of Object.entries(state.turns ?? {})) {
    turns[key] = summarizeTurn(buckets)
  }
  return {
    currency: 'CNY',
    total: summarizeAll(state.turns),
    turns,
    lastTurn: state.lastTurn ?? null,
  }
}

/** 一条可参与折叠的 assistant 事件（结算消息或单次尝试）。 */
const ASSISTANT_EVENTS = new Set(['assistant/message', 'assistant/attempt'])

/**
 * 把一条采样记到账本的某个 (turn, model, band) 桶里。
 * @returns 新的 turns 映射（总是新对象，便于 `Object.is` 门控）。
 */
function recordSample(state, turn, model, band, delta) {
  const turns = { ...state.turns }
  const current = { ...(turns[turn] ?? {}) }
  const groups = {
    peak: { ...emptyBucket(), ...(current[model]?.peak ?? {}) },
    off: { ...emptyBucket(), ...(current[model]?.off ?? {}) },
  }
  addBucket(groups[band], delta)
  current[model] = groups
  turns[turn] = current
  return turns
}

/** 从账本里移除一次先前记录的采样（重试替换）。 */
function dropSample(turns, turn, model, band, delta) {
  const next = { ...turns }
  const current = { ...(next[turn] ?? {}) }
  const groups = {
    peak: { ...emptyBucket(), ...(current[model]?.peak ?? {}) },
    off: { ...emptyBucket(), ...(current[model]?.off ?? {}) },
  }
  subBucket(groups[band], delta)
  current[model] = groups
  next[turn] = current
  return next
}

/** 一轮对话花费的投影定义。 */
const turnCostDefinition = {
  key: 'turnCost',
  // v4：每个桶里多存了记账当时的金额（cost）与是否未计价（unpriced）。
  stateVersion: 4,
  stateSchema: IDENTITY_SCHEMA,
  init() {
    return { turns: {}, lastTurn: null, lastSample: null }
  },
  apply(state, event) {
    if (!event || typeof event !== 'object') return state
    // 重试开始：下一次采样不能再当作对上一次的替换。
    if (event.type === 'llm/retry-started') {
      return state.lastSample === null ? state : { ...state, lastSample: null }
    }
    if (!ASSISTANT_EVENTS.has(event.type)) return state
    const data = event.data
    if (!data || typeof data !== 'object') return state
    const turn = Number.isFinite(data.turn) ? Number(data.turn) : NaN
    const step = Number.isFinite(data.step) ? Number(data.step) : NaN
    if (!Number.isFinite(turn)) return state
    const usage = readUsage(data)
    if (usage.miss + usage.hit + usage.write + usage.out <= 0) return state
    const model = modelOf(data) || 'unknown'
    const band = bandAtTime(event.time)
    const priced = priceUsage(model, band, usage)
    const delta = { ...usage, cost: priced.cost, unpriced: priced.unpriced }
    const previous = state.lastSample
    const replaces = previous !== null
      && previous.turn === turn
      && previous.step === step
      && previous.model === model
      && previous.band === band
    let turns = state.turns
    if (replaces) turns = dropSample(turns, previous.turn, previous.model, previous.band, previous.delta)
    turns = recordSample({ ...state, turns }, turn, model, band, delta)
    return { ...state, turns, lastTurn: turn, lastSample: { turn, step, model, band, delta } }
  },
  wire: {
    viewSchema: IDENTITY_SCHEMA,
    summary: false,
    view: viewOfState,
  },
}

/**
 * 在 `ctx` 上注册投影单元与设置页的价目接口。
 * @param {import('@deepseek-ai/cordis').Context} ctx - 插件 context。
 */
export function apply(ctx) {
  loadConfig()
  ctx.effect(() => {
    const pending = ctx.sessionProjections.register(turnCostDefinition)
    return async () => {
      const handle = await pending.catch(() => undefined)
      await handle?.dispose()
    }
  }, 'dsh-turn-price: projection unit')
  // 只有 Web 宿主才有 HTTP 服务；CLI 宿主下设置页不存在，不注册路由。
  const web = typeof ctx.get === 'function' ? ctx.get('webServer') : undefined
  if (web) {
    ctx.effect(() => web.register({ kind: 'exact', path: '/api/turn-cost/prices', handler: createPricesHandler(ctx) }), 'dsh-turn-price: prices route')
  }
}
