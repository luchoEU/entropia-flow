import type { ItemActionTiming } from './itemActionTiming'
import { startMarkupEditorTiming, dispatchedMarkupEditorTiming } from './itemActionTiming'
import { Feature } from '../view/application/state/settings'

/** Copy legacy inventory rows, honoring the extension decimal setting when available. */
export async function copyInventoryRows(rows: unknown, api: { useComma(): Promise<boolean>; write(text: string): Promise<void> }): Promise<void> {
    if (!Array.isArray(rows) || rows.some(row => !Array.isArray(row) || row.length !== 3 || row.some((value: unknown) => typeof value !== 'string' && typeof value !== 'number'))) throw new Error('Invalid inventory changes.')
    const comma = await api.useComma()
    const text = rows.map(row => `${row[0]}\t${row[1]}\t${comma ? String(row[2]).replace('.', ',') : row[2]}`).join('\n')
    await api.write(text)
}

async function copyFromLayout(button: HTMLElement): Promise<void> {
    try {
        const rows = JSON.parse(button.dataset.copyRows ?? '')
        await copyInventoryRows(rows, {
            useComma: async () => {
                const storage = (globalThis as any).chrome?.storage?.local
                if (!storage) return false
                return await new Promise<boolean>((resolve, reject) => storage.get('settings-features', (result: any) => {
                    const error = (globalThis as any).chrome?.runtime?.lastError
                    if (error) reject(new Error(error.message || 'Could not read settings.'))
                    else resolve(Array.isArray(result?.['settings-features']) && result['settings-features'].includes(Feature.commaDecimalSeparator))
                }))
            },
            write: async text => {
                const native = (globalThis as any).Neutralino?.clipboard
                if (native) await native.writeText(text)
                else await navigator.clipboard.writeText(text)
            },
        })
        const status = button.querySelector<HTMLElement>('[data-copy-status]')
        if (status) status.textContent = 'Copied!'
        else button.textContent = 'Copied!'
        button.setAttribute('aria-label', 'Copied to clipboard')
    } catch (error) {
        const status = button.querySelector<HTMLElement>('[data-copy-status]')
        if (status) status.textContent = 'Copy failed'
        else button.textContent = 'Copy failed'
        button.setAttribute('aria-label', `Copy failed: ${error instanceof Error ? error.message : String(error)}`)
        button.setAttribute('title', 'Copy failed. Check clipboard permission and try again.')
    }
}

/** Bind one delegated handler so nested actions and repeated renders dispatch once. */
export type LayoutStreamAction = { type: string; name: string; value?: string; unit?: string; closeOnSuccess?: boolean; timing?: ItemActionTiming }

type ActionOptions = { valueState?: string; unitState?: string; guardState?: string; clearState?: string }
const pending = new WeakMap<HTMLElement, Map<string, unknown>>()
const revisions = new WeakMap<HTMLElement, Map<string, number>>()
const dismissedErrors = new WeakMap<HTMLElement, Map<string, string>>()
const overflowObservers = new WeakMap<HTMLElement, ResizeObserver>()

/** Layouts can opt any single-line preview into overflow-dependent controls. */
export function updateLayoutOverflow(root: HTMLElement): void {
    root.querySelectorAll<HTMLElement>('[data-overflow-control]').forEach(container => {
        const text = container.querySelector<HTMLElement>('[data-overflow-text]')
        const button = container.querySelector<HTMLElement>('[data-overflow-button]')
        if (!text || !button) return
        button.hidden = true
        button.hidden = container.dataset.overflowTruncated !== 'true' && text.scrollWidth <= text.clientWidth
    })
}

export function observeLayoutOverflow(root: HTMLElement): void {
    overflowObservers.get(root)?.disconnect()
    updateLayoutOverflow(root)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => updateLayoutOverflow(root))
    root.querySelectorAll<HTMLElement>('[data-overflow-control]').forEach(element => observer.observe(element))
    overflowObservers.set(root, observer)
}

function remember(root: HTMLElement, key: string, value: unknown): void {
    let state = pending.get(root); if (!state) { state = new Map(); pending.set(root, state) }
    let versions = revisions.get(root); if (!versions) { versions = new Map(); revisions.set(root, versions) }
    state.set(key, value); versions.set(key, (versions.get(key) ?? 0) + 1)
}
export function pendingLayoutValue(root: HTMLElement, key: string): unknown { return pending.get(root)?.get(key) }
export function layoutStateRevision(root: HTMLElement, key: string): number { return revisions.get(root)?.get(key) ?? 0 }
export function resetPendingLayoutState(root: HTMLElement): void { pending.delete(root); revisions.delete(root); dismissedErrors.delete(root) }

/** Restore focus only when the previously focused grouped control was replaced. */
export function restoreReplacementFocus(root: HTMLElement, previous: HTMLElement | null): void {
    const group = previous?.dataset.focusGroup
    if (!group || root.contains(previous)) return
    const current = root.ownerDocument.activeElement
    if (current && current !== root.ownerDocument.body && current !== root.ownerDocument.documentElement) return
    const replacement = Array.from(root.querySelectorAll<HTMLElement>('[data-focus-group]'))
        .find(element => element.dataset.focusGroup === group && !(element as HTMLButtonElement).disabled)
    replacement?.focus()
}

export function bindLayoutClick(root: HTMLElement, dispatch: (action: string) => void, action?: (action: LayoutStreamAction, options?: ActionOptions) => void): void {
    const dismissed = dismissedErrors.get(root) ?? new Map<string, string>()
    dismissedErrors.set(root, dismissed)
    const errors = Array.from(root.querySelectorAll<HTMLElement>('[data-dismissible-error]'))
    for (const key of dismissed.keys()) if (!errors.some(error => error.dataset.dismissibleError === key)) dismissed.delete(key)
    for (const error of errors) {
        const key = error.dataset.dismissibleError ?? ''
        const message = error.querySelector('[data-error-message]')?.textContent ?? ''
        if (dismissed.get(key) === message) error.hidden = true
        else dismissed.delete(key)
    }
    const applyHistoryState = (value: string) => {
        const expanded = new Set(value.split(',').filter(Boolean))
        root.querySelectorAll<HTMLElement>('[data-local-history-toggle]').forEach(toggle => {
            const open = expanded.has(toggle.dataset.localHistoryToggle ?? '')
            toggle.setAttribute('aria-expanded', String(open))
            const entry = toggle.closest('.history-entry')
            const detail = entry?.querySelector<HTMLElement>('.history-detail')
            const arrow = toggle.querySelector<HTMLElement>('[data-history-arrow]')
            if (detail) detail.hidden = !open
            if (arrow) arrow.textContent = open ? '▾' : '▸'
        })
    }
    const savedHistory = pendingLayoutValue(root, 'historyExpanded')
    if (typeof savedHistory === 'string') applyHistoryState(savedHistory)
    const resizeColumn = (handle: HTMLElement, width: number, save: boolean) => {
        const key = handle.dataset.columnResize
        const header = handle.closest<HTMLElement>('th')
        if (!key || !/^[A-Za-z_$][\w$]*$/.test(key) || !header || !Number.isFinite(width)) return
        const value = String(Math.max(48, Math.min(1200, Math.round(width))))
        header.style.width = `${value}px`
        handle.setAttribute('aria-valuenow', value)
        if (save) { remember(root, key, value); dispatch('set-input:' + JSON.stringify({ key, value })) }
    }
    root.onpointerdown = event => {
        const handle = (event.target as Element).closest<HTMLElement>('[data-column-resize]')
        if (!handle || !root.contains(handle) || event.button !== 0) return
        const header = handle.closest<HTMLElement>('th')
        if (!header) return
        event.preventDefault(); event.stopPropagation()
        const key = handle.dataset.columnResize
        const pointer = event.pointerId, start = event.clientX, width = header.getBoundingClientRect().width
        let last = width
        try { handle.setPointerCapture(pointer) } catch { /* Pointer capture may not be available. */ }
        const currentHandle = () => Array.from(root.querySelectorAll<HTMLElement>('[data-column-resize]')).find(element => element.dataset.columnResize === key)
        const move = (next: PointerEvent) => {
            if (next.pointerId !== pointer) return
            last = width + next.clientX - start
            const current = currentHandle(); if (current) resizeColumn(current, last, false)
        }
        const finish = (next: PointerEvent) => {
            if (next.pointerId !== pointer) return
            window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', finish); window.removeEventListener('pointercancel', finish)
            const current = currentHandle(); if (current) resizeColumn(current, last, true)
        }
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', finish); window.addEventListener('pointercancel', finish)
    }
    const invoke = (element: HTMLElement, type: string, value?: string) => {
        if (!action) return
        const { actionName, actionValue, actionUnit, actionValueState, actionUnitState, actionGuardState, actionClearState, actionCloseOnSuccess } = element.dataset
        const payload = { type, name: actionName ?? '', ...((value ?? actionValue) !== undefined ? { value: value ?? actionValue } : {}), ...(actionUnit !== undefined ? { unit: actionUnit } : {}), ...(actionCloseOnSuccess === 'true' ? { closeOnSuccess: true } : {}) }
        const valueState = actionValueState ?? (value !== undefined ? element.dataset.stateInput : undefined)
        const options = { ...(valueState ? { valueState } : {}), ...(actionUnitState ? { unitState: actionUnitState } : {}), ...(actionGuardState ? { guardState: actionGuardState } : {}), ...(actionClearState ? { clearState: actionClearState } : {}) }
        if (Object.keys(options).length) action(payload, options)
        else action(payload)
    }
    const crafterDraft = () => Array.from(root.querySelectorAll<HTMLElement>('[data-crafter-recipe-row]')).map(row => ({
        name: row.querySelector<HTMLInputElement>('[data-crafter-field="name"]')?.value ?? '',
        quantity: row.querySelector<HTMLInputElement>('[data-crafter-field="quantity"]')?.value ?? '',
    }))
    const saveCrafterDraft = (rows: Array<{ name: string; quantity: string }>) => {
        const value = JSON.stringify(rows)
        const field = root.querySelector<HTMLTextAreaElement>('textarea[data-state-input="crafterRecipeDraft"]')
        if (field) field.value = value
        remember(root, 'crafterRecipeDraft', value)
        dispatch('set-input:' + JSON.stringify({ key: 'crafterRecipeDraft', value }))
    }
    root.onclick = event => {
        const clickable = (event.target as Element).closest('[data-click], [data-stream-action], [data-state-key], [data-copy-rows], [data-local-history-toggle], [data-positive-number-state], [data-crafter-recipe-action], [data-dismiss-error]') as HTMLElement | null
        if (!clickable || !root.contains(clickable)) return
        if (clickable.dataset.dismissError !== undefined) {
            const error = clickable.closest<HTMLElement>('[data-dismissible-error]')
            if (!error) return
            dismissed.set(error.dataset.dismissibleError ?? '', error.querySelector('[data-error-message]')?.textContent ?? '')
            error.hidden = true
            if (clickable.dataset.dismissState) dispatch('set-input:' + JSON.stringify({ key: clickable.dataset.dismissState, value: '' }))
        } else if (clickable.dataset.crafterRecipeAction) {
            const rows = crafterDraft(), operation = clickable.dataset.crafterRecipeAction
            const index = Number(clickable.dataset.crafterIndex)
            if (operation === 'add') rows.push({ name: '', quantity: '1' })
            else if (Number.isInteger(index) && index >= 0 && index < rows.length) {
                if (operation === 'remove') rows.splice(index, 1)
                else if (operation === 'up' && index > 0) [rows[index - 1], rows[index]] = [rows[index], rows[index - 1]]
                else if (operation === 'down' && index + 1 < rows.length) [rows[index + 1], rows[index]] = [rows[index], rows[index + 1]]
            }
            saveCrafterDraft(rows)
        } else if (clickable.dataset.positiveNumberState) {
            const key = clickable.dataset.positiveNumberState
            const draftKey = clickable.dataset.positiveNumberInput
            const editingKey = clickable.dataset.positiveNumberEditing
            const input = Array.from(root.querySelectorAll<HTMLInputElement>('input[data-state-input]')).find(field => field.dataset.stateInput === draftKey)
            if (!input || !draftKey || !editingKey) return
            const value = input.value.trim(), number = Number(value)
            const allowEmpty = clickable.dataset.positiveNumberAllowEmpty === 'true'
            if ((!value && !allowEmpty) || (value !== '' && (!Number.isFinite(number) || number <= 0))) {
                input.setCustomValidity(clickable.dataset.positiveNumberMessage || 'Enter a positive number of seconds.')
                input.reportValidity()
                return
            }
            input.setCustomValidity('')
            const updates = { [key]: value === '' ? '' : String(number), [draftKey]: null, [editingKey]: null }
            for (const [name, item] of Object.entries(updates)) remember(root, name, item)
            dispatch('set-state:' + JSON.stringify(updates))
        } else if (clickable.dataset.localHistoryToggle !== undefined) {
            const expanded = new Set(Array.from(root.querySelectorAll<HTMLElement>('[data-local-history-toggle][aria-expanded="true"]')).map(toggle => toggle.dataset.localHistoryToggle!))
            const id = clickable.dataset.localHistoryToggle
            if (expanded.has(id)) expanded.delete(id); else expanded.add(id)
            const value = Array.from(expanded).join(',')
            remember(root, 'historyExpanded', value)
            applyHistoryState(value)
            dispatch('set-local-input:' + JSON.stringify({ key: 'historyExpanded', value }))
        } else if (clickable.dataset.copyRows !== undefined) {
            event.stopPropagation()
            void copyFromLayout(clickable)
        } else if (clickable.dataset.streamAction && action) {
            const type = clickable.dataset.streamAction
            const platform = root.ownerDocument.defaultView?.navigator.platform ?? ''
            const newWindow = type === 'layout-select' && (/Mac/i.test(platform) ? event.metaKey : event.ctrlKey)
            invoke(clickable, newWindow ? 'layout-open-new' : type)
        } else if (clickable.dataset.stateKey) {
            let extraValue = clickable.dataset.stateExtraValue ?? ''
            if (clickable.dataset.stateExtraFormat === 'json-string') {
                try {
                    const decoded: unknown = JSON.parse(extraValue)
                    if (typeof decoded !== 'string') return
                    extraValue = decoded
                } catch { return }
            }
            if (clickable.dataset.focusGroup) clickable.focus()
            const key = clickable.dataset.stateKey
            const value = clickable.dataset.stateValue ?? ''
            const owned = clickable.closest<HTMLElement>('.trader-owned')
            const editorClick = !!owned && key === 'ownedEditField' && /^(row|markup):/.test(value)
            let timing: ItemActionTiming | undefined
            if (editorClick) {
                const tree = owned!.querySelector('[aria-label="Tree view"]')?.getAttribute('aria-pressed') === 'true'
                const count = owned!.querySelector('.header')?.textContent?.match(/\((\d+) items\)/)
                timing = startMarkupEditorTiming(value, tree ? 'tree' : 'list', count ? Number(count[1]) : null, root.ownerDocument.documentElement.dataset.clientTimingMode)
            }
            const clear = clickable.dataset.stateClear?.split(',').map(part => part.trim()).filter(Boolean) ?? []
            for (const name of clear) remember(root, name, null)
            remember(root, key, value)
            const extraKey = clickable.dataset.stateExtraKey
            const extra = extraKey && /^[A-Za-z_$][\w$]*$/.test(extraKey) ? { [extraKey]: extraValue } : {}
            if (extraKey && Object.keys(extra).length) remember(root, extraKey, extra[extraKey])
            const updates = { ...Object.fromEntries(clear.map(name => [name, null])), ...extra, [key]: value }
            if (editorClick && timing && root.ownerDocument.documentElement.dataset.clientTimingMode === 'standalone') dispatch('set-editor-state:' + JSON.stringify({ updates, timing }))
            else if (clear.length || Object.keys(extra).length) dispatch('set-state:' + JSON.stringify(updates))
            else dispatch('set-input:' + JSON.stringify({ key, value }))
            if (editorClick) dispatchedMarkupEditorTiming()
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
        if (input.dataset.crafterField) { saveCrafterDraft(crafterDraft()); return }
        dismissed.delete('calculator')
        if (input.dataset.positiveNumberField !== undefined) input.setCustomValidity('')
        const key = input.dataset.stateInput
        if (key) { remember(root, key, input.value); dispatch((input.dataset.localState === 'true' ? 'set-local-input:' : 'set-input:') + JSON.stringify({ key, value: input.value })) }
    }
    root.onchange = event => {
        const input = event.target
        if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement || input instanceof HTMLSelectElement)) return
        if (input.dataset.streamChangeAction) invoke(input, input.dataset.streamChangeAction, input.value)
        else if (input instanceof HTMLSelectElement && input.dataset.stateInput && input.value) {
            const key = input.dataset.stateInput
            const clear = input.dataset.stateClear?.split(',').map(part => part.trim()).filter(Boolean) ?? []
            for (const name of clear) remember(root, name, null)
            remember(root, key, input.value)
            dispatch('set-state:' + JSON.stringify({ ...Object.fromEntries(clear.map(name => [name, null])), [key]: input.value }))
        }
    }
    root.onkeydown = event => {
        const handle = (event.target as Element).closest<HTMLElement>('[data-column-resize]')
        if (handle && root.contains(handle) && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
            const header = handle.closest<HTMLElement>('th')
            if (header) { event.preventDefault(); event.stopPropagation(); resizeColumn(handle, header.getBoundingClientRect().width + (event.key === 'ArrowRight' ? 20 : -20), true) }
            return
        }
        const input = event.target
        if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) return
        const enterAllowed = !(input instanceof HTMLTextAreaElement) || (input.dataset.enterSubmit === 'true' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey)
        const control = event.key === 'Enter' && enterAllowed ? input.dataset.enterControl
            : event.key === 'Escape' ? input.dataset.escapeControl : undefined
        if (!control || event.isComposing) return
        const button = Array.from(root.querySelectorAll<HTMLButtonElement>('button[data-control-id]'))
            .find(element => element.dataset.controlId === control && !element.disabled)
        if (button) { event.preventDefault(); button.click() }
    }
}
