/** Bind one delegated handler so nested actions and repeated renders dispatch once. */
export type LayoutStreamAction = { type: string; name: string; value?: string; unit?: string }

type ActionOptions = { valueState?: string; unitState?: string; guardState?: string; clearState?: string }
const pending = new WeakMap<HTMLElement, Map<string, unknown>>()
const revisions = new WeakMap<HTMLElement, Map<string, number>>()

function remember(root: HTMLElement, key: string, value: unknown): void {
    let state = pending.get(root); if (!state) { state = new Map(); pending.set(root, state) }
    let versions = revisions.get(root); if (!versions) { versions = new Map(); revisions.set(root, versions) }
    state.set(key, value); versions.set(key, (versions.get(key) ?? 0) + 1)
}
export function pendingLayoutValue(root: HTMLElement, key: string): unknown { return pending.get(root)?.get(key) }
export function layoutStateRevision(root: HTMLElement, key: string): number { return revisions.get(root)?.get(key) ?? 0 }
export function resetPendingLayoutState(root: HTMLElement): void { pending.delete(root); revisions.delete(root) }
export function bindLayoutClick(root: HTMLElement, dispatch: (action: string) => void, action?: (action: LayoutStreamAction, options?: ActionOptions) => void): void {
    const invoke = (element: HTMLElement, type: string, value?: string) => {
        if (!action) return
        const { actionName, actionValue, actionUnit, actionValueState, actionUnitState, actionGuardState, actionClearState } = element.dataset
        const payload = { type, name: actionName ?? '', ...((value ?? actionValue) !== undefined ? { value: value ?? actionValue } : {}), ...(actionUnit !== undefined ? { unit: actionUnit } : {}) }
        const valueState = actionValueState ?? (value !== undefined ? element.dataset.stateInput : undefined)
        const options = { ...(valueState ? { valueState } : {}), ...(actionUnitState ? { unitState: actionUnitState } : {}), ...(actionGuardState ? { guardState: actionGuardState } : {}), ...(actionClearState ? { clearState: actionClearState } : {}) }
        if (Object.keys(options).length) action(payload, options)
        else action(payload)
    }
    root.onclick = event => {
        const clickable = (event.target as Element).closest('[data-click], [data-stream-action], [data-state-key]') as HTMLElement | null
        if (!clickable || !root.contains(clickable)) return
        if (clickable.dataset.streamAction && action) {
            invoke(clickable, clickable.dataset.streamAction)
        } else if (clickable.dataset.stateKey) {
            const key = clickable.dataset.stateKey
            const value = clickable.dataset.stateValue ?? ''
            const clear = clickable.dataset.stateClear?.split(',').map(part => part.trim()).filter(Boolean) ?? []
            for (const name of clear) remember(root, name, null)
            remember(root, key, value)
            if (clear.length) dispatch('set-state:' + JSON.stringify({ ...Object.fromEntries(clear.map(name => [name, null])), [key]: value }))
            else dispatch('set-input:' + JSON.stringify({ key, value }))
        } else if (clickable.dataset.click !== undefined) {
            const value = clickable.dataset.click
            if (value.startsWith('set:')) for (const part of value.slice(4).split(/[;&]/)) {
                const assignment = part.trim().replace(/^set:/, ''), index = assignment.indexOf('=')
                if (index > 0) remember(root, assignment.slice(0, index).trim(), assignment.slice(index + 1).trim())
            }
            dispatch(value)
        }
    }
    root.oninput = event => {
        const input = event.target
        if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) return
        const key = input.dataset.stateInput
        if (key) { remember(root, key, input.value); dispatch('set-input:' + JSON.stringify({ key, value: input.value })) }
    }
    root.onchange = event => {
        const input = event.target
        if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) return
        if (input.dataset.streamChangeAction) invoke(input, input.dataset.streamChangeAction, input.value)
    }
}
