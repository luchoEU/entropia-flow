/** Anonymous, cross-window timestamps for one item action. Never include item data. */
export type ItemActionTiming = { id: string; origin: string; startedAt: number; editorTarget?: { overlayId: string; field: string } }
export type ItemActionStage = 'click' | 'pending-paint' | 'delivery' | 'queue-start' | 'save-start' | 'save-end' | 'state-applied' | 'state-persisted' | 'state-save-failed' | 'refresh-start' | 'publication' | 'confirmed-paint' | 'failed' | 'message-write-start' | 'message-write-end' | 'calculation-start' | 'calculation-end' | 'publish-start' | 'direct-send' | 'direct-receipt'
const stages = new Set<ItemActionStage>(['click', 'pending-paint', 'delivery', 'queue-start', 'save-start', 'save-end', 'state-applied', 'state-persisted', 'state-save-failed', 'refresh-start', 'publication', 'confirmed-paint', 'failed', 'message-write-start', 'message-write-end', 'calculation-start', 'calculation-end', 'publish-start', 'direct-send', 'direct-receipt'])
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
export function markPublicationTiming(timing: ItemActionTiming | undefined, stage: string, durationMs: number): void {
    if (!timing || !uuid.test(timing.id) || !uuid.test(timing.origin) || !Number.isFinite(timing.startedAt) || !/^(filter|delta|builder-snapshot|client-snapshot|serialize|queue|snapshot-write|version-write)$/.test(stage) || !Number.isFinite(durationMs) || durationMs < 0) return
    write('Publication timing: ' + JSON.stringify({ id: timing.id, origin: timing.origin, stage, durationMs: Math.round(durationMs * 10) / 10 }))
}
/** Anonymous local measurements for the matching direct snapshot. */
export function markDirectTransportTiming(timing: ItemActionTiming | undefined, process: 'main' | 'overlay', stage: string, durationMs: number, extra?: { bytes?: number; at?: number }): void {
    if (!timing || !uuid.test(timing.id) || !uuid.test(timing.origin) || !Number.isFinite(timing.startedAt) || !/^(snapshot-prepare|relay-serialize|size-measure|relay-send|message-parse|message-match)$/.test(stage) || !Number.isFinite(durationMs) || durationMs < 0) return
    const bytes = extra?.bytes, at = extra?.at
    write('Direct update timing: ' + JSON.stringify({ id: timing.id, process, stage, durationMs: Math.round(durationMs * 10) / 10, ...(Number.isSafeInteger(bytes) && bytes! >= 0 ? { bytes } : {}), ...(Number.isFinite(at) ? { at } : {}) }))
}
export function markRelayUpdateTiming(timing: ItemActionTiming | undefined, detail: any): void {
    if (!timing || !uuid.test(timing.id) || detail?.id !== timing.id) return
    const fields = ['receivedAt', 'forwardedAt', 'decodeMs', 'encodeMs', 'enqueueMs', 'bytes'] as const
    if (!fields.every(key => typeof detail[key] === 'number' && Number.isFinite(detail[key]) && detail[key] >= 0)) return
    write('Direct relay timing: ' + JSON.stringify({ id: timing.id, process: 'relay', ...Object.fromEntries(fields.map(key => [key, detail[key]])) }))
}
/** Two animation frames ensure the preceding DOM update was presented before recording. */
export function paintItemActionTiming(timing: ItemActionTiming | undefined, stage: 'pending-paint' | 'confirmed-paint', matches?: () => boolean): void {
    if (!timing) return
    try {
        if (typeof requestAnimationFrame !== 'function') return
        requestAnimationFrame(() => requestAnimationFrame(() => { try { if (!matches || matches()) markItemActionTiming(timing, stage) } catch { /* An unavailable result is not a measurement. */ } }))
    } catch { /* Diagnostics are optional. */ }
}

type RenderStage = 'virtual-list' | 'template' | 'html-conversion' | 'virtual-node' | 'dom-patch' | 'focus-scroll' | 'layout-size' | 'virtual-setup'
type StageTiming = { start: number; duration: number }
type SizingStage = 'viewport-fit' | 'width-read' | 'height-read' | 'resize' | 'styles'
type EditorTiming = { field: string; start: number; trace?: ItemActionTiming; dispatched?: number; renderStart?: number; domReady?: number; view: string; mode: string; count: number | null; stages?: Partial<Record<RenderStage, StageTiming>>; sizing?: Partial<Record<SizingStage, StageTiming>> }
let editorTiming: EditorTiming | undefined
const clock = () => performance.now()

/** The overlay and stream bundles may contain separate module instances. */
export function markMarkupEditorTransport(timing: ItemActionTiming | undefined): void {
    if (!timing || !uuid.test(timing.id)) return
    try { (globalThis as any).__flowMarkupEditorTransport = timing.id } catch { /* Diagnostics are optional. */ }
}

/** The field is kept only in memory to match the response; it is never logged. */
export function startMarkupEditorTiming(field: string, view: string, count: number | null, mode = 'unavailable'): ItemActionTiming | undefined {
    const trace = startItemActionTiming()
    editorTiming = { field, trace, view: view === 'tree' ? 'tree' : 'list', mode: mode === 'standalone' || mode === 'connected' ? mode : 'unavailable', count, start: clock() }
    return trace
}
export function dispatchedMarkupEditorTiming(): void { if (editorTiming) editorTiming.dispatched = clock() }
export function beginMarkupEditorRender(): void {
    if (editorTiming) { editorTiming.renderStart = clock(); editorTiming.stages = {}; editorTiming.sizing = {} }
}
/** These measurements are nested within layout-size, and are not added to the render total. */
export function measureMarkupSizing<T>(stage: SizingStage, work: () => T): T {
    const timing = editorTiming
    if (!timing?.sizing) return work()
    const sizing = timing.sizing, start = clock()
    try { return work() } finally {
        if (editorTiming === timing && timing.sizing === sizing) {
            const previous = sizing[stage]
            sizing[stage] = { start: previous?.start ?? start, duration: (previous?.duration ?? 0) + Math.max(0, clock() - start) }
        }
    }
}
/** Durations are exclusive: measured operations must not wrap other measured operations. */
export function measureMarkupRender<T>(stage: RenderStage, work: () => T): T {
    const timing = editorTiming
    if (!timing?.stages || timing.renderStart === undefined) return work()
    const start = clock()
    try { return work() }
    finally {
        if (editorTiming === timing && timing.stages) {
            const previous = timing.stages[stage]
            timing.stages[stage] = { start: previous?.start ?? start, duration: (previous?.duration ?? 0) + Math.max(0, clock() - start) }
        }
    }
}
export function finishMarkupEditorRender(root: HTMLElement): void {
    const timing = editorTiming
    if (!timing || timing.renderStart === undefined) return
    const label = timing.field.startsWith('row:') ? 'Save markup' : 'Save detail markup'
    const name = timing.field.slice(timing.field.indexOf(':') + 1)
    const findInput = () => {
        const button = Array.from(root.querySelectorAll<HTMLElement>('button[aria-label]')).find(item => item.getAttribute('aria-label') === label && item.dataset.actionName === name)
        return button?.parentElement?.querySelector<HTMLInputElement>('input[data-state-input="ownedEditValue"]')
    }
    if (!findInput()) return
    timing.domReady = clock()
    const renderStages = timing.stages
    const body = root.querySelector<HTMLElement>('[data-owned-virtual-body]')
    const counts = body ? { rows: body.querySelectorAll('[data-owned-virtual-key]:not(.group)').length, headers: body.querySelectorAll('[data-owned-virtual-key].group').length, spacers: body.querySelectorAll('.owned-virtual-spacer').length } : undefined
    if (typeof requestAnimationFrame !== 'function') return
    requestAnimationFrame(() => requestAnimationFrame(() => {
        if (editorTiming !== timing || timing.stages !== renderStages) return
        const input = findInput()
        if (!input || !input.getClientRects().length) return
        const painted = clock()
        markItemActionTiming(timing.trace, 'confirmed-paint')
        editorTiming = undefined
        const elapsed = (value?: number) => value === undefined ? 'unavailable' : (value - timing.start).toFixed(1)
        const transport = timing.trace && (globalThis as any).__flowMarkupEditorTransport === timing.trace.id ? 'relay' : 'storage or unavailable'
        write(`Markup editor timing (id: ${timing.trace?.id ?? 'unavailable'}, mode: ${timing.mode}, view: ${timing.view}, owned items: ${timing.count ?? 'unavailable'}, transport: ${transport}):\n| Stage | Elapsed ms |\n| --- | ---: |\n| Click | 0.0 |\n| State dispatched | ${elapsed(timing.dispatched)} |\n| Render started | ${elapsed(timing.renderStart)} |\n| Editor DOM ready | ${elapsed(timing.domReady)} |\n| Editor painted | ${elapsed(painted)} |`)
        const labels: Array<[RenderStage, string]> = [['virtual-list', 'Virtual list preparation'], ['template', 'Template rendering'], ['html-conversion', 'HTML conversion'], ['virtual-node', 'Virtual-node conversion'], ['dom-patch', 'DOM patch'], ['focus-scroll', 'Focus and scroll (combined)'], ['layout-size', 'Layout sizing'], ['virtual-setup', 'Virtualization setup']]
        const total = (timing.domReady ?? timing.renderStart!) - timing.renderStart!
        const measured = labels.reduce((sum, [key]) => sum + (timing.stages?.[key]?.duration ?? 0), 0)
        const rows = labels.map(([key, label]) => { const stage = timing.stages?.[key]; return `| ${label} | ${stage ? elapsed(stage.start) : 'unavailable'} | ${stage ? stage.duration.toFixed(1) : 'unavailable'} |` }).join('\n')
        write(`Markup editor render breakdown (id: ${timing.trace?.id ?? 'unavailable'}):\n| Stage | Start from click (ms) | Duration (ms) |\n| --- | ---: | ---: |\n${rows}\n| Other render work | unavailable | ${Math.max(0, total - measured).toFixed(1)} |\n| Total render to DOM ready | ${elapsed(timing.renderStart)} | ${total.toFixed(1)} |`)
        const sizingLabels: Array<[SizingStage, string]> = [['viewport-fit', 'Viewport fitting'], ['width-read', 'Content width read'], ['height-read', 'Content height read'], ['resize', 'Resize calculation'], ['styles', 'Style updates']]
        const sizingRows = sizingLabels.map(([key, label]) => `| ${label} | ${timing.sizing?.[key]?.duration.toFixed(1) ?? 'unavailable'} |`).join('\n')
        write(`Markup editor sizing detail (id: ${timing.trace?.id ?? 'unavailable'}, virtualization: ${counts ? 'active' : 'inactive or unavailable'}, rendered item rows: ${counts?.rows ?? 'unavailable'}, group headers: ${counts?.headers ?? 'unavailable'}, spacer rows: ${counts?.spacers ?? 'unavailable'}):\n| Operation | Duration ms |\n| --- | ---: |\n${sizingRows}\n| Layout sizing total | ${timing.stages?.['layout-size']?.duration.toFixed(1) ?? 'unavailable'} |`)
    }))
}
