/** A group retains the blueprint and cost in effect when it was observed. */
export interface CraftingClick {
    id: string
    blueprint: string
    product: string
    cost: number | null
    loot: number | null
    costTT?: number | null
    costMarkup?: number | null
    lootMarkupParts?: Array<number | null>
    limitedWearIncluded?: boolean
    residueCostTT?: number | null
    residueCostMarkup?: number | null
    outcome: 'success' | 'near' | 'failed' | 'unknown'
    /** Screen-only attempts have no reliable game-log timestamp or recorded cost. */
    screenNumber?: number
    screenObservedAt?: number
}
export interface CraftingGroup { id: string; items: Array<{ name: string; value?: number; quantity?: number }>; total?: number }
export interface CraftingSelection { blueprint: string; product: string; cost: number | null; costTT?: number | null; costMarkup?: number | null; limitedWearIncluded?: boolean }

/** Value a loot item using the markup in effect at the time it was observed. */
export function craftingLootMarkup(item: { name: string; value?: number; quantity?: number }, metadata: Record<string, any>): number | null {
    const value = item.value, quantity = item.quantity
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
    const markup = metadata[item.name]?.markup
    if (markup?.value == null || markup.value === '') return value
    const rate = Number(markup.value)
    if (!Number.isFinite(rate) || rate < 0) return null
    if (markup.unit === '+' || markup.unit === '/k') {
        if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity < 0) return null
        return markup.unit === '+' ? value + quantity * rate : quantity * rate / 1000
    }
    return value * rate / 100
}

/** Resolve the effective recipe using the same item-value and markup precedence as Blueprint. */
export function craftingSelection(blueprint: string, source: any, metadata: Record<string, any>, showMarkup: boolean): CraftingSelection | null {
    if (!blueprint) return null
    const entry = source?.blueprints?.[blueprint]
    const detail = entry?.web?.blueprint?.data?.value
    const materials = Array.isArray(entry?.user?.materials) ? entry.user.materials : detail?.materials
    const product = typeof detail?.item?.name === 'string' ? detail.item.name : ''
    if (!Array.isArray(materials) || !materials.length) return { blueprint, product, cost: null }
    let cost = 0
    for (const material of materials) {
        const quantity = material.quantity === '' || material.quantity == null ? NaN : Number(material.quantity)
        const ref = detail?.materials?.find((item: any) => item.name === material.name)
        const meta = metadata[material.name] ?? {}
        const item = meta.user ?? meta.web?.item?.data?.value ?? ref ?? {}
        const value = item.value === '' || item.value == null ? NaN : Number(item.value)
        if (!Number.isFinite(quantity) || quantity < 0 || !Number.isFinite(value) || value < 0) return { blueprint, product, cost: null }
        let amount = quantity * value
        if (showMarkup && meta.markup?.value != null && meta.markup.value !== '') {
            const markup = Number(meta.markup.value)
            if (!Number.isFinite(markup) || markup < 0) return { blueprint, product, cost: null }
            if (meta.markup.unit === '+') amount += quantity * markup
            else if (meta.markup.unit === '/k') amount = quantity * markup / 1000
            else amount *= markup / 100
        }
        cost += amount
    }
    if (/Blueprint \(L\)$/.test(blueprint)) {
        const wear = showMarkup ? craftingLootMarkup({ name: blueprint, value: 0.01, quantity: 1 }, metadata) : 0.01
        return { blueprint, product, cost: wear === null ? null : cost + wear, limitedWearIncluded: true }
    }
    return { blueprint, product, cost }
}

export function recordCraftingGroups(previous: CraftingClick[], groups: CraftingGroup[], selection: CraftingSelection | null, metadata?: Record<string, any>): CraftingClick[] {
    const seen = new Map(previous.map((click, index) => [click.id, index]))
    const result = previous.slice()
    for (const group of groups) {
        if (!group.id) continue
        const index = seen.get(group.id)
        if (index !== undefined) {
            const existing = result[index]
            const outcome = existing.product && group.items.length && (existing.outcome === 'unknown' || existing.outcome === 'near') ? (group.items.some(item => item.name === existing.product) ? 'success' : 'near') : existing.outcome
            const loot = typeof group.total === 'number' && Number.isFinite(group.total) ? group.total : existing.loot
            const parts = existing.lootMarkupParts && metadata && group.items.length > existing.lootMarkupParts.length ? [...existing.lootMarkupParts, ...group.items.slice(existing.lootMarkupParts.length).map(item => craftingLootMarkup(item, metadata))] : existing.lootMarkupParts
            if (outcome !== existing.outcome || loot !== existing.loot || parts !== existing.lootMarkupParts) result[index] = { ...existing, outcome, loot, ...(parts ? { lootMarkupParts: parts } : {}) }
            continue
        }
        seen.set(group.id, result.length)
        const cost = selection?.cost
        result.push({ id: group.id, blueprint: selection?.blueprint ?? '', product: selection?.product ?? '', loot: typeof group.total === 'number' && Number.isFinite(group.total) ? group.total : null,
            cost: typeof cost === 'number' && Number.isFinite(cost) && cost >= 0 ? cost : null,
            ...(selection?.limitedWearIncluded ? { limitedWearIncluded: true } : {}),
            ...(selection && 'costTT' in selection ? { costTT: selection.costTT ?? null, costMarkup: selection.costMarkup ?? null, lootMarkupParts: group.items.map(item => craftingLootMarkup(item, metadata ?? {})) } : {}),
            outcome: selection?.product && group.items.length ? (group.items.some(item => item.name === selection.product) ? 'success' : 'near') : 'unknown' })
    }
    return result
}

export function summarizeCraftingClicks(clicks: CraftingClick[]) {
    const success = clicks.filter(click => click.outcome === 'success').length
    const near = clicks.filter(click => click.outcome === 'near').length
    const failed = clicks.filter(click => click.outcome === 'failed').length
    const unknown = clicks.length - success - near - failed
    return { clicks: clicks.length, success, near, failed, unknown,
        cost: clicks.every(click => click.cost !== null) ? clicks.reduce((total, click) => total + click.cost!, 0) : null,
        successPercent: clicks.length > 0 && clicks.every(click => !!click.product || click.outcome !== 'unknown') ? success / clicks.length * 100 : null }
}

export interface CraftingSessionState {
    selected: string
    clicks: CraftingClick[]
    /** Groups at or before this time belong to a previous tracking session. */
    boundary: number
    incomplete?: boolean
    screenBlueprint?: string
    screenResults?: Record<string, { outcome: 'success' | 'near' | 'failed'; value: number }>
}

export interface CraftingScreenReading {
    blueprint: string
    results: Array<{ number: number; outcome: string; value: number }>
}

/** Reconcile numbered screen outcomes with matching loot groups and screen-only failures. */
export function applyCraftingScreenReading(state: CraftingSessionState, reading: CraftingScreenReading): CraftingSessionState {
    const saved = state.screenBlueprint === reading.blueprint ? { ...state.screenResults } : {}
    for (const row of reading.results) {
        const outcome = row.outcome === 'near success' ? 'near' : row.outcome
        if (!Number.isSafeInteger(row.number) || row.number < 1 || !Number.isFinite(row.value) || row.value < 0 || !['success', 'near', 'failed'].includes(outcome)) continue
        const old = saved[String(row.number)]
        if (old && (old.outcome !== outcome || old.value !== row.value)) return state
        saved[String(row.number)] = { outcome: outcome as 'success' | 'near' | 'failed', value: row.value }
    }
    // A failure produces no loot group. Align it using a unique run of three
    // preceding results and, for historical failures, the following result.
    const log = state.clicks.filter(click => click.screenNumber === undefined)
    let clicks = state.clicks.slice()
    const matches = (row: { outcome: string; value: number }, click: CraftingClick) =>
        click.blueprint === reading.blueprint && click.outcome === row.outcome && typeof click.loot === 'number' &&
        Math.abs(Math.floor((click.loot + 1e-9) * 100) / 100 - row.value) < 0.001
    const numbers = Object.keys(saved).map(Number).sort((a, b) => a - b)
    for (const start of numbers) {
        const first = saved[String(start)]
        if (first.outcome !== 'failed' || first.value !== 0 || saved[String(start - 1)]?.outcome === 'failed') continue
        let end = start
        while (saved[String(end + 1)]?.outcome === 'failed' && saved[String(end + 1)].value === 0) end++
        const anchors = [saved[String(start - 3)], saved[String(start - 2)], saved[String(start - 1)]]
        if (anchors.some(row => !row || row.outcome === 'failed')) continue
        const following = saved[String(end + 1)]
        const candidates: number[] = []
        for (let i = 2; i < log.length; i++) {
            if (!anchors.every((row, j) => matches(row, log[i - 2 + j]))) continue
            if (i !== log.length - 1 && (!following || following.outcome === 'failed' || !matches(following, log[i + 1]))) continue
            if (i === log.length - 1 && following) continue
            candidates.push(i)
        }
        if (candidates.length !== 1) continue
        const previous = log[candidates[0]]
        let insertAt = clicks.findIndex(click => click.id === previous.id) + 1
        for (let number = start; number <= end; number++) {
            const existing = clicks.findIndex(click => click.screenNumber === number && click.blueprint === reading.blueprint)
            if (existing !== -1) { insertAt = existing + 1; continue }
            const entry: CraftingClick = { id: `screen:${number}`, screenNumber: number, screenObservedAt: Date.now(), blueprint: reading.blueprint,
                product: previous.product, cost: null, costTT: null, costMarkup: null, loot: 0, lootMarkupParts: [], outcome: 'failed' }
            clicks.splice(insertAt++, 0, entry)
        }
    }
    if (clicks.length !== state.clicks.length) return { ...state, screenBlueprint: reading.blueprint, screenResults: saved, clicks }
    const ordered = [...state.clicks].sort((a, b) => Number(a.id) - Number(b.id))
    const complete = ordered.length > 0 && ordered.every((click, index) => {
        const result = saved[String(index + 1)]
        return click.blueprint === reading.blueprint && result && typeof click.loot === 'number' && Math.abs(click.loot - result.value) < 0.005 && (click.outcome === 'unknown' || click.outcome === result.outcome)
    }) && Object.keys(saved).length === ordered.length
    if (!complete) return { ...state, screenBlueprint: reading.blueprint, screenResults: saved }
    const byId = new Map(ordered.map((click, index) => [click.id, saved[String(index + 1)].outcome]))
    return { ...state, screenBlueprint: reading.blueprint, screenResults: saved, clicks: state.clicks.map(click => ({ ...click, outcome: byId.get(click.id)! })) }
}

export function initialCraftingSession(boundary = 0): CraftingSessionState {
    return { selected: '', clicks: [], boundary, incomplete: boundary > 0 }
}

export function updateCraftingSession(state: CraftingSessionState, groups: Array<{ time: number; items: CraftingGroup['items']; total?: number }>, selection: CraftingSelection | null, metadata?: Record<string, any>): CraftingSessionState {
    const candidates = groups.filter(group => Number.isFinite(group.time) && group.time > state.boundary)
        .map(group => ({ id: String(group.time), items: group.items, total: group.total }))
    return { ...state, clicks: recordCraftingGroups(state.clicks, candidates, selection, metadata) }
}
