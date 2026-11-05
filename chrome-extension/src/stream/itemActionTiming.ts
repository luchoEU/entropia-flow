/** Anonymous, cross-window timestamps for one item action. Never include item data. */
export type ItemActionTiming = { id: string; origin: string; startedAt: number }
export type ItemActionStage = 'click' | 'pending-paint' | 'delivery' | 'queue-start' | 'save-start' | 'save-end' | 'refresh-start' | 'publication' | 'confirmed-paint' | 'failed'
const stages = new Set<ItemActionStage>(['click', 'pending-paint', 'delivery', 'queue-start', 'save-start', 'save-end', 'refresh-start', 'publication', 'confirmed-paint', 'failed'])
const uuid = /^[a-f0-9-]{36}$/i
let origin: string | undefined
let sink: ((message: string) => void) | undefined

function write(message: string): void {
    try {
        if (sink) { sink(message); return }
        const debug = (globalThis as any).Neutralino?.debug?.log
        if (typeof debug === 'function') { void Promise.resolve(debug(message)).catch(() => {}); return }
        console.debug(message)
    } catch { /* Timing must never affect an action. */ }
}

function randomId(): string | undefined {
    const crypto = globalThis.crypto
    if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID()
    if (typeof crypto?.getRandomValues !== 'function') return undefined
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128
    const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** Replace the optional output sink, mainly for isolated diagnostic tests. */
export function setItemActionTimingSink(value?: (message: string) => void): void { sink = value }
export function startItemActionTiming(): ItemActionTiming | undefined {
    try {
        origin ??= randomId()
        const id = randomId()
        if (!origin || !id) return undefined
        const timing = { id, origin, startedAt: Date.now() }
        markItemActionTiming(timing, 'click')
        return timing
    } catch { return undefined }
}
export function markItemActionTiming(timing: ItemActionTiming | undefined, stage: ItemActionStage): void {
    if (!timing || !stages.has(stage) || typeof timing.id !== 'string' || !uuid.test(timing.id) || typeof timing.origin !== 'string' || !uuid.test(timing.origin) || !Number.isFinite(timing.startedAt)) return
    const timestamp = Date.now()
    if (timestamp < timing.startedAt || timestamp - timing.startedAt > 3600000) return
    write('Item action timing: ' + JSON.stringify({ id: timing.id, origin: timing.origin, stage, elapsedMs: timestamp - timing.startedAt }))
}
/** Two animation frames ensure the preceding DOM update was presented before recording. */
export function paintItemActionTiming(timing: ItemActionTiming | undefined, stage: 'pending-paint' | 'confirmed-paint'): void {
    if (!timing) return
    try {
        if (typeof requestAnimationFrame !== 'function') return
        requestAnimationFrame(() => requestAnimationFrame(() => markItemActionTiming(timing, stage)))
    } catch { /* Diagnostics are optional. */ }
}
