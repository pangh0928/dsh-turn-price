/**
 * dsh-turn-price — browser half.
 *
 * One quiet line under every finished Turn: what this Turn cost in CNY, and —
 * on the newest Turn — what the whole conversation has cost so far. Amounts
 * come from the Host projection `turnCost`, which already priced the tokens;
 * this file only formats them, so a Model the Host cannot price renders as "—"
 * instead of a wrong number.
 *
 * The line lives in `conversation.chat.turnTail`, the ordered entry above a
 * completed Turn's action row. Presentation is inline: the Client build offers
 * no dependable stylesheet face to a third-party bundle, and a missing sheet
 * used to leave the two amounts jammed together.
 */

window.__ModuleLoader__.load({
  id: 'dsh-turn-price',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const PROJECTION_KEY = 'turnCost'

    /** Components re-read the document language on every render; a locale change re-renders them. */
    const langListeners = new Set()

    function useLanguage() {
      const [, setTick] = React.useState(0)
      React.useEffect(() => {
        const bump = () => setTick((value) => value + 1)
        langListeners.add(bump)
        return () => {
          langListeners.delete(bump)
        }
      }, [])
    }

    const DICT = {
      zh: {
        turn: '本轮',
        total: '本次对话',
        empty: '—',
        unpriced: '含未计价模型，实际金额更高',
        ariaTurn: '本轮 {turn}',
        ariaTotal: '本次对话 {total}',
        ariaUnpriced: '（含未计价模型）',
        sep: '，',
        nav: '计价设置',
        intro: '这里改的单价只影响之后结束的轮次；已记下的金额保留当时的价目。',
        modelFlash: 'Flash',
        modelPro: 'Pro',
        bandPeak: '峰时',
        bandOff: '谷时',
        fieldInput: '输入',
        fieldCacheHit: '缓存命中',
        fieldOutput: '输出',
        windowsTitle: '峰时窗口（北京时间）',
        windowsHint: '周末全天按谷时计价；两格都留空的时间段会被忽略。',
        windowStart: '开始',
        windowEnd: '结束',
        save: '保存',
        reset: '恢复默认',
        saving: '保存中…',
        saved: '已保存，下一轮起按新价目计算',
        loadFailed: '读取价目失败',
        saveFailed: '保存失败',
        pathHint: '保存位置',
        unitScale: '单位：元 / 百万 token',
        unitMoney: '元',
        addWindow: '+ 添加一段',
        dirty: '有未保存的修改',
        nowPeak: '当前为峰时',
        nowOff: '当前为谷时',
        windowExample: '例：09:00–12:00 表示每天北京时间 9 点到 12 点按峰时单价。',
        removeWindow: '删除这一段',
        customTitle: '其它模型',
        customHint: '上面两档之外、或接了其它 provider 的模型，可以在这里逐个填单价；单一费率、不分峰谷。没填的模型在账本里显示 —。',
        customEmpty: '还没有添加模型。',
        modelId: '模型 id',
        modelIdPlaceholder: '例如 deepseek-v4-pro',
        addModel: '添加模型',
        removeModel: '删除这个模型',
        unpricedTitle: '未计价',
        unpricedHint: '这些模型当前没有价目，点一下即可添加。'
      },
      en: {
        turn: 'This turn',
        total: 'Conversation',
        empty: '—',
        unpriced: 'includes models without a configured price, so the real amount is higher',
        ariaTurn: 'This turn {turn}',
        ariaTotal: 'Conversation total {total}',
        ariaUnpriced: ' (includes unpriced models)',
        sep: '; ',
        nav: 'Pricing',
        intro: 'Prices changed here apply to Turns that end afterwards; recorded amounts keep the prices they were priced with.',
        modelFlash: 'Flash',
        modelPro: 'Pro',
        bandPeak: 'Peak',
        bandOff: 'Off-peak',
        fieldInput: 'Input',
        fieldCacheHit: 'Cache hit',
        fieldOutput: 'Output',
        windowsTitle: 'Peak windows (Beijing time)',
        windowsHint: 'Weekends are always off-peak; windows with both fields empty are ignored.',
        windowStart: 'Start',
        windowEnd: 'End',
        save: 'Save',
        reset: 'Reset to defaults',
        saving: 'Saving…',
        saved: 'Saved. New prices apply from the next Turn.',
        loadFailed: 'Could not load prices',
        saveFailed: 'Could not save prices',
        pathHint: 'Saved at',
        unitScale: 'Unit: CNY per 1M tokens',
        unitMoney: 'CNY',
        addWindow: '+ Add window',
        dirty: 'Unsaved changes',
        nowPeak: 'Peak right now',
        nowOff: 'Off-peak right now',
        windowExample: 'e.g. 09:00–12:00 charges the peak rate from 9 to 12 Beijing time every day.',
        removeWindow: 'Remove this window',
        customTitle: 'Other models',
        customHint: 'For models outside the two tiers above, or from another provider: give each one a single rate (no peak/off-peak split). Models without a rate render as —.',
        customEmpty: 'No models added yet.',
        modelId: 'Model id',
        modelIdPlaceholder: 'e.g. deepseek-v4-pro',
        addModel: 'Add model',
        removeModel: 'Remove this model',
        unpricedTitle: 'Unpriced',
        unpricedHint: 'These models have no rate yet; click one to add it.'
      }
    }

    function currentLang() {
      if (typeof document === 'undefined') return 'en'
      const lang = (document.documentElement && document.documentElement.lang) || ''
      return lang.toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en'
    }

    function text(key, params) {
      const dict = DICT[currentLang()] || DICT.zh
      let template = dict[key] !== undefined ? dict[key] : key
      if (params !== undefined) {
        for (const name of Object.keys(params)) {
          template = template.split('{' + name + '}').join(String(params[name]))
        }
      }
      return template
    }

    function group(amount, digits) {
      const locale = currentLang() === 'zh' ? 'zh-CN' : 'en-US'
      return amount.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })
    }

    /**
     * Sub-cent amounts keep four decimals, everything above a cent is rounded to
     * cents: `¥0.2365` is noise next to the conversation total, `¥0.24` reads.
     */
    function money(cost) {
      const amount = Number(cost) || 0
      if (amount === 0) return '¥0'
      if (amount < 0.0001) return '<¥0.0001'
      if (amount < 0.01) return '¥' + group(amount, 4)
      return '¥' + group(amount, 2)
    }

    /**
     * An amount plus the marker that says part of it is unpriced. A Turn whose
     * only Model is unpriced shows "—" rather than a free-looking "¥0".
     */
    function amountFor(section) {
      if (section === undefined || section === null) return text('empty')
      const cost = Number(section.cost) || 0
      if (section.unpriced === true && cost === 0) return text('empty')
      return money(cost) + (section.unpriced === true ? '*' : '')
    }

    // Inline presentation: no stylesheet, no CSS class the Theme cannot reach.
    const ROW_STYLE = {
      display: 'flex',
      justifyContent: 'flex-end',
      alignItems: 'baseline',
      alignSelf: 'flex-end',
      marginLeft: 'auto',
      gap: '12px',
      padding: '0 2px 2px',
      fontSize: '12px',
      lineHeight: '18px',
      color: 'var(--dsw-alias-label-secondary)',
      fontVariantNumeric: 'tabular-nums',
      whiteSpace: 'nowrap'
    }
    const CELL_STYLE = {
      display: 'inline-flex',
      alignItems: 'baseline',
      gap: '5px'
    }
    const AMOUNT_STYLE = {
      color: 'var(--dsw-alias-label-primary)',
      fontWeight: 500
    }
    const DIVIDER_STYLE = {
      width: '1px',
      height: '11px',
      alignSelf: 'center',
      display: 'inline-block',
      background: 'var(--dsw-alias-border-l2)'
    }

    function amountCell(key, label, section) {
      const unpriced = section !== undefined && section !== null && section.unpriced === true
      return h(
        'span',
        { key, style: CELL_STYLE, title: unpriced ? text('unpriced') : undefined },
        h('span', null, label),
        h('span', { style: AMOUNT_STYLE }, amountFor(section))
      )
    }

    function TurnCostRow(props) {
      useLanguage()
      const view = props.useProjection(PROJECTION_KEY)
      if (view === null || view === undefined) return null
      const turns = view.turns || {}
      const total = view.total || { cost: 0, unpriced: false }
      const turnNumber = props.turn !== null && props.turn !== undefined ? props.turn.turn : undefined
      const section = typeof turnNumber === 'number' ? turns[String(turnNumber)] : undefined
      const isLatest = view.lastTurn === null || view.lastTurn === undefined || Number(view.lastTurn) === turnNumber
      const showTotal = isLatest && (section !== undefined || Number(total.cost) > 0 || total.unpriced === true)
      // An older Turn without a settled sample contributes nothing; the latest one still owes the running total.
      if (section === undefined && !showTotal) return null

      const cells = []
      if (section !== undefined) cells.push(amountCell('turn', text('turn'), section))
      if (showTotal) {
        if (cells.length > 0) cells.push(h('span', { key: 'divider', 'aria-hidden': 'true', style: DIVIDER_STYLE }))
        cells.push(amountCell('total', text('total'), total))
      }

      let aria = section !== undefined ? text('ariaTurn', { turn: amountFor(section) }) : ''
      if (showTotal) {
        const totalPart = text('ariaTotal', { total: amountFor(total) })
        aria = aria === '' ? totalPart : aria + text('sep') + totalPart
      }
      if ((section !== undefined && section.unpriced === true) || (showTotal && total.unpriced === true)) {
        aria += text('ariaUnpriced')
      }

      return h('div', { className: 'dsh-turn-price', role: 'group', 'aria-label': aria, style: ROW_STYLE }, cells)
    }

    // ── Settings page: prices and peak windows ──────────────────────────────
    // `settings.section` is a root-scope list, one page per entry. Its props carry
    // no projection hook, so the page reads and writes the Host's price file over
    // the package's own `/api/turn-cost/prices` route.
    const MODELS = ['flash', 'pro']
    const BANDS = ['peak', 'off']
    const FIELDS = ['input', 'cacheHit', 'output']
    const PRICE_URL = '/api/turn-cost/prices'

    const SECTION_STYLE = {
      display: 'flex',
      flexDirection: 'column',
      gap: '14px',
      padding: '2px 2px 12px',
      maxWidth: '760px',
      fontSize: '13px',
      color: 'var(--dsw-alias-label-primary)'
    }
    const SECTION_TITLE = { margin: 0, fontSize: '14px', fontWeight: 600 }
    const HINT_STYLE = { margin: 0, fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' }
    const CARD_STYLE = {
      display: 'flex',
      flexDirection: 'column',
      gap: '12px',
      padding: '14px',
      border: '1px solid var(--dsw-alias-border-l1)',
      borderRadius: '10px'
    }
    const GRID_STYLE = {
      display: 'grid',
      gridTemplateColumns: '64px repeat(3, minmax(0, 1fr))',
      gap: '8px',
      alignItems: 'center'
    }
    const WINDOW_GRID_STYLE = {
      display: 'grid',
      gridTemplateColumns: '28px minmax(0, 1fr) 14px minmax(0, 1fr) 24px',
      gap: '8px',
      alignItems: 'center'
    }
    const CUSTOM_GRID_STYLE = {
      display: 'grid',
      gridTemplateColumns: 'minmax(0, 1.6fr) repeat(3, minmax(0, 1fr)) 24px',
      gap: '8px',
      alignItems: 'center'
    }
    const CHIP_STYLE = {
      padding: '3px 10px',
      borderRadius: '999px',
      border: '1px solid var(--dsw-alias-border-l1)',
      background: 'var(--dsw-alias-bg-layer-1)',
      color: 'var(--dsw-alias-label-secondary)',
      font: 'inherit',
      fontSize: '12px',
      cursor: 'pointer'
    }
    const INPUT_STYLE = {
      width: '100%',
      minWidth: 0,
      boxSizing: 'border-box',
      padding: '4px 8px',
      borderRadius: '6px',
      border: '1px solid var(--dsw-alias-border-l1)',
      background: 'var(--dsw-alias-bg-base)',
      color: 'var(--dsw-alias-label-primary)',
      font: 'inherit',
      fontVariantNumeric: 'tabular-nums',
      textAlign: 'right'
    }
    const FIELD_STYLE = { display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }
    const UNIT_STYLE = { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap' }
    const CARD_HEAD_STYLE = { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '12px' }
    const CARD_TITLE_STYLE = { fontWeight: 600, fontSize: '13px' }
    const BADGE_STYLE = {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: '18px',
      height: '18px',
      borderRadius: '9px',
      background: 'var(--dsw-alias-bg-layer-2)',
      fontSize: '11px',
      color: 'var(--dsw-alias-label-secondary)',
      fontVariantNumeric: 'tabular-nums'
    }
    const NOW_STYLE = { fontSize: '12px', color: 'var(--dsw-alias-state-success-primary)', whiteSpace: 'nowrap' }
    const PATH_STYLE = {
      margin: 0,
      fontSize: '12px',
      lineHeight: '18px',
      color: 'var(--dsw-alias-label-secondary)',
      wordBreak: 'break-all',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
    }
    const BUTTON_STYLE = {
      padding: '5px 14px',
      borderRadius: '7px',
      border: '1px solid var(--dsw-alias-border-l1)',
      background: 'transparent',
      color: 'var(--dsw-alias-label-primary)',
      font: 'inherit',
      cursor: 'pointer'
    }
    const PRIMARY_BUTTON_STYLE = {
      padding: '5px 14px',
      borderRadius: '7px',
      border: '1px solid var(--dsw-alias-brand-primary)',
      background: 'var(--dsw-alias-brand-primary)',
      color: 'var(--dsw-alias-bg-base)',
      font: 'inherit',
      cursor: 'pointer'
    }
    const STATUS_STYLE = { minHeight: '18px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' }

    /** 分钟数 → `HH:MM`（输入框里的值）。 */
    function clockOf(minute) {
      const total = Math.max(0, Math.min(1440, Math.round(Number(minute) || 0)))
      return String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0')
    }

    /** `HH:MM` → 分钟数；非法时给 `NaN`，由 Host 侧给出中文报错。 */
    function minutesOf(clock) {
      const match = /^(\d{1,2}):(\d{1,2})$/.exec(String(clock === undefined ? '' : clock).trim())
      if (match === null) return NaN
      const hours = Number(match[1])
      const minutes = Number(match[2])
      if (hours > 24 || minutes > 59) return NaN
      return Math.min(1440, hours * 60 + minutes)
    }

    /** 一行自定义模型单价（id + 三个字符串字段）的空壳。 */
    function emptyModelRow() {
      return { id: '', input: '', cacheHit: '', output: '' }
    }

    /** Host 载荷 → 表单草稿（数字都先变字符串，输入框才好编辑）。 */
    function draftFromPayload(payload) {
      const source = payload && payload.prices ? payload.prices : {}
      const draft = { prices: {}, windows: [], models: [], catalog: [] }
      for (const model of MODELS) {
        draft.prices[model] = {}
        for (const band of BANDS) {
          const row = (source[model] && source[model][band]) || {}
          draft.prices[model][band] = {}
          for (const field of FIELDS) {
            draft.prices[model][band][field] = row[field] === undefined || row[field] === null ? '' : String(row[field])
          }
        }
      }
      const windows = payload && Array.isArray(payload.peakWindows) ? payload.peakWindows : []
      draft.windows = windows.map((entry) => [clockOf(entry && entry[0]), clockOf(entry && entry[1])])
      if (draft.windows.length === 0) draft.windows.push(['', ''])
      const models = payload && payload.models && typeof payload.models === 'object' ? payload.models : {}
      draft.models = Object.keys(models).map((id) => {
        const row = models[id] || {}
        return {
          id,
          input: row.input === undefined || row.input === null ? '' : String(row.input),
          cacheHit: row.cacheHit === undefined || row.cacheHit === null ? '' : String(row.cacheHit),
          output: row.output === undefined || row.output === null ? '' : String(row.output)
        }
      })
      draft.catalog = payload && Array.isArray(payload.catalog) ? payload.catalog : []
      return draft
    }

    /** 表单草稿 → Host 载荷；两端都空的时间段直接丢掉，空 id 的模型行也丢掉。 */
    function payloadFromDraft(draft) {
      const prices = {}
      for (const model of MODELS) {
        prices[model] = {}
        for (const band of BANDS) {
          prices[model][band] = {}
          for (const field of FIELDS) prices[model][band][field] = Number(draft.prices[model][band][field])
        }
      }
      const peakWindows = []
      for (const entry of draft.windows) {
        if (String(entry[0]).trim() === '' && String(entry[1]).trim() === '') continue
        peakWindows.push([minutesOf(entry[0]), minutesOf(entry[1])])
      }
      const models = {}
      for (const row of draft.models) {
        const id = String(row.id === undefined ? '' : row.id).trim()
        if (id === '') continue
        models[id] = { input: Number(row.input), cacheHit: Number(row.cacheHit), output: Number(row.output) }
      }
      return { prices, peakWindows, models }
    }

    function modelLabel(model) {
      return text(model === 'pro' ? 'modelPro' : 'modelFlash')
    }

    function bandLabel(band) {
      return text(band === 'off' ? 'bandOff' : 'bandPeak')
    }

    function fieldLabel(field) {
      return text(field === 'cacheHit' ? 'fieldCacheHit' : field === 'output' ? 'fieldOutput' : 'fieldInput')
    }

    const BEIJING_OFFSET_MS = 8 * 3600 * 1000

    /** 与 Host 侧同一套判定：周末全天谷时，其余按窗口落在哪一档。 */
    function bandAt(windows, timestamp) {
      const local = new Date(timestamp + BEIJING_OFFSET_MS)
      const weekday = local.getUTCDay()
      if (weekday === 0 || weekday === 6) return 'off'
      const minute = local.getUTCHours() * 60 + local.getUTCMinutes()
      for (const entry of windows) {
        const start = minutesOf(entry[0])
        const end = minutesOf(entry[1])
        if (Number.isFinite(start) && Number.isFinite(end) && minute >= start && minute < end) return 'peak'
      }
      return 'off'
    }

    /** 与「已保存」比较用的稳定序列化：键顺序固定，空段先丢弃。 */
    function signatureOf(payload) {
      const source = payload && payload.prices ? payload.prices : {}
      const prices = {}
      for (const model of MODELS) {
        prices[model] = {}
        for (const band of BANDS) {
          prices[model][band] = {}
          for (const field of FIELDS) {
            const value = source[model] && source[model][band] ? source[model][band][field] : undefined
            prices[model][band][field] = Number(value) || 0
          }
        }
      }
      const windows = Array.isArray(payload && payload.peakWindows) ? payload.peakWindows : []
      const models = payload && payload.models && typeof payload.models === 'object' ? payload.models : {}
      const custom = Object.keys(models)
        .sort()
        .map((id) => {
          const row = models[id] || {}
          return [id, Number(row.input) || 0, Number(row.cacheHit) || 0, Number(row.output) || 0]
        })
      return JSON.stringify({ prices, peakWindows: windows, models: custom })
    }

    function PricingSection() {
      useLanguage()
      const [draft, setDraft] = React.useState(null)
      const [baseline, setBaseline] = React.useState('')
      const [status, setStatus] = React.useState('')
      const [tone, setTone] = React.useState('info')
      const [busy, setBusy] = React.useState(false)
      const [filePath, setFilePath] = React.useState('')

      React.useEffect(() => {
        let alive = true
        fetch(PRICE_URL, { credentials: 'same-origin' })
          .then((response) => response.json())
          .then((payload) => {
            if (!alive) return
            setDraft(draftFromPayload(payload))
            setBaseline(signatureOf(payload))
            setFilePath(payload && typeof payload.path === 'string' ? payload.path : '')
          })
          .catch((error) => {
            if (!alive) return
            setTone('error')
            setStatus(text('loadFailed') + ': ' + (error && error.message ? error.message : String(error)))
          })
        return () => {
          alive = false
        }
      }, [])

      function editPrice(model, band, field, value) {
        setDraft((current) => {
          if (current === null) return current
          return {
            ...current,
            prices: { ...current.prices, [model]: { ...current.prices[model], [band]: { ...current.prices[model][band], [field]: value } } }
          }
        })
      }

      function editWindow(index, side, value) {
        setDraft((current) => {
          if (current === null) return current
          const windows = current.windows.map((entry, position) => {
            if (position !== index) return entry
            return side === 'start' ? [value, entry[1]] : [entry[0], value]
          })
          return { ...current, windows }
        })
      }

      function addWindow() {
        setDraft((current) => (current === null || current.windows.length >= 4 ? current : { ...current, windows: current.windows.concat([['', '']]) }))
      }

      function removeWindow(index) {
        setDraft((current) => {
          if (current === null) return current
          const windows = current.windows.filter((entry, position) => position !== index)
          return { ...current, windows: windows.length === 0 ? [['', '']] : windows }
        })
      }

      function editModel(index, field, value) {
        setDraft((current) => {
          if (current === null) return current
          const models = current.models.map((row, position) => {
            if (position !== index) return row
            if (field === 'id') return { ...row, id: value }
            return { ...row, [field]: value }
          })
          return { ...current, models }
        })
      }

      function addModel(id) {
        const value = typeof id === 'string' ? id : ''
        setDraft((current) => {
          if (current === null) return current
          return { ...current, models: current.models.concat([{ ...emptyModelRow(), id: value }]) }
        })
      }

      function removeModel(index) {
        setDraft((current) => {
          if (current === null) return current
          return { ...current, models: current.models.filter((row, position) => position !== index) }
        })
      }

      function submit() {
        if (draft === null || busy) return
        setBusy(true)
        setTone('info')
        setStatus(text('saving'))
        fetch(PRICE_URL, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payloadFromDraft(draft))
        })
          .then((response) => response.json().then((payload) => ({ response, payload })))
          .then(({ response, payload }) => {
            if (!response.ok) throw new Error(payload && payload.error ? payload.error : 'HTTP ' + response.status)
            setDraft(draftFromPayload(payload))
            setBaseline(signatureOf(payload))
            setFilePath(payload && typeof payload.path === 'string' ? payload.path : filePath)
            setTone('ok')
            setStatus(text('saved'))
          })
          .catch((error) => {
            setTone('error')
            setStatus(text('saveFailed') + ': ' + (error && error.message ? error.message : String(error)))
          })
          .then(() => setBusy(false))
      }

      function resetToDefaults() {
        if (busy) return
        setBusy(true)
        setTone('info')
        setStatus('')
        fetch(PRICE_URL, { credentials: 'same-origin' })
          .then((response) => response.json())
          .then((payload) => {
            setDraft((current) => {
              const base = draftFromPayload(payload && payload.defaults ? payload.defaults : payload)
              base.catalog = current === null ? base.catalog : current.catalog
              return base
            })
          })
          .catch((error) => {
            setTone('error')
            setStatus(text('loadFailed') + ': ' + (error && error.message ? error.message : String(error)))
          })
          .then(() => setBusy(false))
      }

      const dirty = baseline !== '' && signatureOf(payloadFromDraft(draft)) !== baseline
      const headerLine = (extra) =>
        h(
          'div',
          { style: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '12px', minHeight: '22px' } },
          h('h2', { style: SECTION_TITLE }, text('nav')),
          extra
        )
      const intro = h('p', { style: HINT_STYLE }, text('intro'))

      if (draft === null) {
        if (status === '') {
          return h('section', { style: SECTION_STYLE }, headerLine(null), intro, h('p', { style: STATUS_STYLE }, text('saving')))
        }
        return h(
          'section',
          { style: SECTION_STYLE },
          headerLine(null),
          intro,
          h('p', { style: { ...STATUS_STYLE, color: 'var(--dsw-alias-state-error-primary)' } }, status)
        )
      }

      const bandNow = bandAt(draft.windows, Date.now())

      const cellsFor = (model, band) => {
        const cells = [
          h('span', { key: 'label', style: { color: band === 'peak' ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)' } }, bandLabel(band))
        ]
        for (const field of FIELDS) {
          cells.push(
            h(
              'div',
              { key: field, style: FIELD_STYLE },
              h('input', {
                type: 'number',
                min: '0',
                step: '0.001',
                inputMode: 'decimal',
                value: draft.prices[model][band][field],
                'aria-label': modelLabel(model) + ' ' + bandLabel(band) + ' ' + fieldLabel(field),
                style: INPUT_STYLE,
                onChange: (event) => editPrice(model, band, field, event.target.value)
              }),
              h('span', { style: UNIT_STYLE, 'aria-hidden': 'true' }, text('unitMoney'))
            )
          )
        }
        return cells
      }

      const cards = MODELS.map((model) =>
        h(
          'div',
          { key: model, style: CARD_STYLE },
          h(
            'div',
            { key: 'head', style: CARD_HEAD_STYLE },
            h('span', { style: CARD_TITLE_STYLE }, modelLabel(model)),
            h('span', { style: UNIT_STYLE }, text('unitScale'))
          ),
          h(
            'div',
            { key: 'columns', style: GRID_STYLE },
            h('span', null, ''),
            FIELDS.map((field) => h('span', { key: field, style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, fieldLabel(field)))
          ),
          BANDS.map((band) => h('div', { key: band, style: GRID_STYLE }, cellsFor(model, band)))
        )
      )

      const windowRows = draft.windows.map((entry, index) =>
        h(
          'div',
          { key: 'window-' + index, style: WINDOW_GRID_STYLE },
          h('span', { style: BADGE_STYLE, 'aria-hidden': 'true' }, String(index + 1)),
          h('input', {
            type: 'time',
            step: '60',
            value: entry[0],
            'aria-label': text('windowStart') + ' ' + (index + 1),
            style: INPUT_STYLE,
            onChange: (event) => editWindow(index, 'start', event.target.value)
          }),
          h('span', { style: { textAlign: 'center', color: 'var(--dsw-alias-label-secondary)' }, 'aria-hidden': 'true' }, '–'),
          h('input', {
            type: 'time',
            step: '60',
            value: entry[1],
            'aria-label': text('windowEnd') + ' ' + (index + 1),
            style: INPUT_STYLE,
            onChange: (event) => editWindow(index, 'end', event.target.value)
          }),
          h(
            'button',
            {
              type: 'button',
              title: text('removeWindow'),
              'aria-label': text('removeWindow') + ' ' + (index + 1),
              style: {
                ...BUTTON_STYLE,
                width: '22px',
                height: '22px',
                padding: 0,
                borderRadius: '11px',
                border: 'none',
                color: 'var(--dsw-alias-label-secondary)',
                lineHeight: '22px'
              },
              onClick: () => removeWindow(index)
            },
            '×'
          )
        )
      )

      const windowsCard = h(
        'div',
        { style: CARD_STYLE },
        h(
          'div',
          { key: 'head', style: CARD_HEAD_STYLE },
          h('span', { style: CARD_TITLE_STYLE }, text('windowsTitle')),
          h('span', { style: NOW_STYLE }, bandNow === 'peak' ? text('nowPeak') : text('nowOff'))
        ),
        h('p', { style: HINT_STYLE }, text('windowsHint')),
        windowRows,
        h('p', { style: { ...HINT_STYLE, fontSize: '11px' } }, text('windowExample')),
        draft.windows.length < 4
          ? h('button', { type: 'button', style: { ...BUTTON_STYLE, alignSelf: 'flex-start' }, onClick: addWindow }, text('addWindow'))
          : null
      )

      const customRows = draft.models.map((row, index) =>
        h(
          'div',
          { key: 'model-' + index, style: CUSTOM_GRID_STYLE },
          h('input', {
            type: 'text',
            value: row.id,
            placeholder: text('modelIdPlaceholder'),
            'aria-label': text('modelId') + ' ' + (index + 1),
            style: { ...INPUT_STYLE, textAlign: 'left' },
            onChange: (event) => editModel(index, 'id', event.target.value)
          }),
          FIELDS.map((field) =>
            h(
              'div',
              { key: field, style: FIELD_STYLE },
              h('input', {
                type: 'number',
                min: '0',
                step: '0.001',
                inputMode: 'decimal',
                value: row[field],
                'aria-label': (row.id === '' ? text('modelId') + ' ' + (index + 1) : row.id) + ' ' + fieldLabel(field),
                style: INPUT_STYLE,
                onChange: (event) => editModel(index, field, event.target.value)
              }),
              h('span', { style: UNIT_STYLE, 'aria-hidden': 'true' }, text('unitMoney'))
            )
          ),
          h(
            'button',
            {
              type: 'button',
              title: text('removeModel'),
              'aria-label': text('removeModel') + ' ' + (index + 1),
              style: {
                ...BUTTON_STYLE,
                width: '22px',
                height: '22px',
                padding: 0,
                borderRadius: '11px',
                border: 'none',
                color: 'var(--dsw-alias-label-secondary)',
                lineHeight: '22px'
              },
              onClick: () => removeModel(index)
            },
            '×'
          )
        )
      )

      const knownIds = new Set(draft.models.map((row) => row.id))
      const suggestions = draft.catalog.filter((entry) => entry && entry.priced !== true && !knownIds.has(entry.id))

      const customCard = h(
        'div',
        { style: CARD_STYLE },
        h(
          'div',
          { key: 'head', style: CARD_HEAD_STYLE },
          h('span', { style: CARD_TITLE_STYLE }, text('customTitle')),
          h('span', { style: UNIT_STYLE }, text('unitScale'))
        ),
        h('p', { key: 'hint', style: HINT_STYLE }, text('customHint')),
        customRows.length === 0 ? h('p', { key: 'empty', style: HINT_STYLE }, text('customEmpty')) : customRows,
        h('button', { key: 'add', type: 'button', style: { ...BUTTON_STYLE, alignSelf: 'flex-start' }, onClick: () => addModel('') }, text('addModel')),
        suggestions.length === 0
          ? null
          : h(
              'div',
              { key: 'suggest', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              h('p', { style: HINT_STYLE }, text('unpricedHint')),
              h(
                'div',
                { style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } },
                suggestions.map((entry) =>
                  h(
                    'button',
                    {
                      key: entry.provider + ':' + entry.id,
                      type: 'button',
                      title: entry.name + ' · ' + entry.providerName,
                      style: CHIP_STYLE,
                      onClick: () => addModel(entry.id)
                    },
                    entry.id
                  )
                )
              )
            )
      )

      const statusText = status !== '' ? status : dirty ? text('dirty') : ''
      const statusColor =
        tone === 'error'
          ? 'var(--dsw-alias-state-error-primary)'
          : tone === 'ok'
            ? 'var(--dsw-alias-state-success-primary)'
            : 'var(--dsw-alias-label-secondary)'

      const actions = h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } },
        h('button', { type: 'button', style: busy ? { ...PRIMARY_BUTTON_STYLE, opacity: 0.6 } : PRIMARY_BUTTON_STYLE, onClick: submit, disabled: busy }, text('save')),
        h('button', { type: 'button', style: busy ? { ...BUTTON_STYLE, opacity: 0.6 } : BUTTON_STYLE, onClick: resetToDefaults, disabled: busy }, text('reset')),
        h('span', { style: { ...STATUS_STYLE, color: statusColor } }, statusText)
      )

      return h(
        'section',
        { style: SECTION_STYLE },
        headerLine(dirty ? h('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-state-warn-primary)' } }, text('dirty')) : null),
        intro,
        cards,
        windowsCard,
        customCard,
        actions,
        filePath === '' ? null : h('p', { style: PATH_STYLE }, text('pathHint') + ': ' + filePath)
      )
    }

    /** Package-tagged logging that survives a page without the `console` symbol. */
    function report(label, error) {
      if (typeof console !== 'undefined' && typeof console.error === 'function') {
        console.error('dsh-turn-price: ' + label, error)
      }
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const step = (label, run) => {
          try {
            const dispose = run()
            return typeof dispose === 'function' ? dispose : () => {}
          } catch (error) {
            report(label, error)
            return () => {}
          }
        }

        // The amount comes first: a locale problem must never hide it.
        step('slots', () =>
          ctx.slots.inject('conversation.chat.turnTail', () =>
            ctx.slots.register(
              {
                name: 'conversation.chat.turnTail',
                id: 'dsh-turn-price',
                order: 100
              },
              TurnCostRow
            )
          )
        )

        step('settings', () =>
          ctx.slots.inject('settings.section', () =>
            ctx.slots.register(
              {
                name: 'settings.section',
                id: 'dsh-turn-price',
                order: 31,
                label: () => text('nav')
              },
              PricingSection
            )
          )
        )

        step('locale', () => {
          if (typeof ctx.on !== 'function') return () => {}
          return ctx.on('locale/change', () => {
            for (const listener of langListeners) listener()
          })
        })
      }
    }
  }
})
