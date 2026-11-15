/** A group retains the blueprint and cost in effect when it was observed. */
export interface CraftingClick {
    id: string
    blueprint: string
    product: string
    cost: number | null
    loot: number | null
    outcome: 'success' | 'near' | 'failed' | 'unknown'
}
export interface CraftingGroup { id: string; items: Array<{ name: string }>; total?: number }
export interface CraftingSelection { blueprint: string; product: string; cost: number | null }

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
    return { blueprint, product, cost }
}

export function recordCraftingGroups(previous: CraftingClick[], groups: CraftingGroup[], selection: CraftingSelection | null): CraftingClick[] {
    const seen = new Map(previous.map((click, index) => [click.id, index]))
    const result = previous.slice()
    for (const group of groups) {
        if (!group.id) continue
        const index = seen.get(group.id)
        if (index !== undefined) {
            const existing = result[index]
            const outcome = existing.outcome === 'unknown' && existing.product && group.items.some(item => item.name === existing.product) ? 'success' : existing.outcome
            const loot = typeof group.total === 'number' && Number.isFinite(group.total) ? group.total : existing.loot
            if (outcome !== existing.outcome || loot !== existing.loot) result[index] = { ...existing, outcome, loot }
            continue
        }
        seen.set(group.id, result.length)
        const cost = selection?.cost
        result.push({ id: group.id, blueprint: selection?.blueprint ?? '', product: selection?.product ?? '', loot: typeof group.total === 'number' && Number.isFinite(group.total) ? group.total : null,
            cost: typeof cost === 'number' && Number.isFinite(cost) && cost >= 0 ? cost : null,
            outcome: selection?.product && group.items.some(item => item.name === selection.product) ? 'success' : 'unknown' })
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

/** Classify only a complete numbered run whose rounded loot values match every group. */
export function applyCraftingScreenReading(state: CraftingSessionState, reading: CraftingScreenReading): CraftingSessionState {
    const saved = state.screenBlueprint === reading.blueprint ? { ...state.screenResults } : {}
    for (const row of reading.results) {
        const outcome = row.outcome === 'near success' ? 'near' : row.outcome
        if (!Number.isSafeInteger(row.number) || row.number < 1 || !Number.isFinite(row.value) || row.value < 0 || !['success', 'near', 'failed'].includes(outcome)) continue
        const old = saved[String(row.number)]
        if (old && (old.outcome !== outcome || old.value !== row.value)) return state
        saved[String(row.number)] = { outcome: outcome as 'success' | 'near' | 'failed', value: row.value }
    }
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

export function updateCraftingSession(state: CraftingSessionState, groups: Array<{ time: number; items: Array<{ name: string }>; total?: number }>, selection: CraftingSelection | null): CraftingSessionState {
    const candidates = groups.filter(group => Number.isFinite(group.time) && group.time > state.boundary)
        .map(group => ({ id: String(group.time), items: group.items, total: group.total }))
    return { ...state, clicks: recordCraftingGroups(state.clicks, candidates, selection) }
}
