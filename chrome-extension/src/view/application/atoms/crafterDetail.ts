import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { ItemData } from '../../../common/state'
import { blueprintsAtom, activeSessionAtom } from './craft'
import { itemsMapAtom } from './items'
import { inventoryListAtom } from './history'
import { settingsAtom } from './settings'
import { Feature, isFeatureEnabled } from '../state/settings'
import { ItemsMap } from '../state/items'
import { recipeRows, sessionDifference, validateRecipe, markupTotal } from '../helpers/crafterDetail'
import { itemNameFromBpName } from '../helpers/craft-utils'
import messages from '../../services/api/messages'

export const saveCrafterRecipeAtom = atom(null, (get, set, name: string, materials: { name: string; quantity: string }[] | undefined) => {
    if (materials) {
        const error = validateRecipe(materials)
        if (error) throw new Error(error)
    }
    const bps = get(blueprintsAtom)
    set(blueprintsAtom, { ...bps, [name]: { ...bps[name], user: materials ? { materials: materials.map(row => ({ name: row.name.trim(), quantity: row.quantity })) } : undefined } })
})
export const setCrafterMaterialOverrideAtom = atom(null, (get, set, name: string, override: { type: string; value: number } | undefined) => {
    const map = get(itemsMapAtom)
    set(itemsMapAtom, { ...map, [name]: { ...map[name], markup: map[name]?.markup ?? {}, user: override ? { name, ...override, valueOnEdit: String(override.value) } : undefined } })
})

export interface CrafterSession {
    id: string
    blueprint: string
    phase: 'refreshing-start' | 'active' | 'refreshing-end' | 'complete' | 'error'
    retry?: 'start' | 'end'
    error?: string
    requestedAt: number
    afterDate: number
    startedAt?: number
    endedAt?: number
    baseline?: ItemData[]
    final?: ItemData[]
    prices: ItemsMap
    excluded: string[]
    exported?: boolean
}
export const crafterSessionsAtom = atomWithStorage<Record<string, CrafterSession>>('crafter-sessions', {})
export const requestCrafterSessionAtom = atom(null, (get, set, name: string, action: 'start' | 'end' | 'clear' | 'retry') => {
    const sessions = get(crafterSessionsAtom)
    const current = sessions[name]
    if (action === 'clear') {
        const copy = { ...sessions }; delete copy[name]; set(crafterSessionsAtom, copy)
        if (get(activeSessionAtom) === name) set(activeSessionAtom, undefined)
        return
    }
    const type = action === 'retry' ? current?.retry : action
    if (type !== 'start' && type !== 'end') return
    const active = get(activeSessionAtom)
    if (active && active !== name) throw new Error(`Finish or clear the active session for ${active} first.`)
    if (type === 'end' && !current?.baseline) throw new Error('Start a session first.')
    if (action !== 'retry' && current && !['complete', 'error'].includes(current.phase) && type === 'start') throw new Error('A session is already active.')
    const latest = get(inventoryListAtom).find(inv => inv.itemlist !== undefined)
    const session: CrafterSession = type === 'start' ? {
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, blueprint: name,
        phase: 'refreshing-start', requestedAt: Date.now(), afterDate: latest?.meta.date ?? 0,
        prices: Object.fromEntries(Object.entries(get(itemsMapAtom)).map(([item, value]) => [item, { markup: { ...value.markup } }])), excluded: []
    } : { ...current!, phase: 'refreshing-end', requestedAt: Date.now(), afterDate: latest?.meta.date ?? 0 }
    session.error = undefined; session.retry = type
    set(crafterSessionsAtom, { ...sessions, [name]: session })
    set(activeSessionAtom, name)
    let delivered = false
    try { delivered = messages.requestRefresh(true) } catch { /* explicit error below */ }
    if (!delivered) set(crafterSessionsAtom, { ...get(crafterSessionsAtom), [name]: { ...session, phase: 'error', error: 'Inventory refresh request could not be delivered. Retry when connected.' } })
})

/** Called by the app's inventory message handler, independent of the current role/page. */
export const advanceCrafterSessionsAtom = atom(null, (get, set) => {
    const latest = get(inventoryListAtom).find(inv => inv.itemlist !== undefined)
    const sessions = { ...get(crafterSessionsAtom) }
    let changed = false
    for (const [name, session] of Object.entries(sessions)) {
        if (!['refreshing-start', 'refreshing-end'].includes(session.phase)) continue
        if (Date.now() - session.requestedAt >= 30000) {
            sessions[name] = { ...session, phase: 'error', error: 'Inventory refresh timed out. Open the items page, then Retry.' }
            changed = true
        } else if (latest && latest.meta.date > session.afterDate) {
            const snapshot = latest.itemlist!.map(row => ({ ...row }))
            sessions[name] = session.phase === 'refreshing-start'
                ? { ...session, baseline: snapshot, startedAt: latest.meta.date, phase: 'active', error: undefined }
                : { ...session, final: snapshot, endedAt: latest.meta.date, phase: 'complete', error: undefined }
            if (sessions[name].phase === 'complete' && get(activeSessionAtom) === name) set(activeSessionAtom, undefined)
            changed = true
        }
    }
    if (changed) set(crafterSessionsAtom, sessions)
})
export const toggleCrafterSessionExcludedAtom = atom(null, (get, set, name: string, item: string) => {
    const sessions = get(crafterSessionsAtom), session = sessions[name]
    if (!session || session.exported) return
    set(crafterSessionsAtom, { ...sessions, [name]: { ...session, excluded: session.excluded.includes(item) ? session.excluded.filter(n => n !== item) : [...session.excluded, item] } })
})

export interface CrafterTransaction { id: string; material: string; kind: 'buy' | 'sell' | 'move'; quantity: number; ped: number; fee: number }
const crafterBudgetRequestsAtom = atom<Set<string>>(new Set<string>())
export const recoverCrafterBudgetAtom = atom(null, (get, set, name: string) => {
    if (get(crafterBudgetRequestsAtom).has(name)) return
    const bps = get(blueprintsAtom), bp = bps[name]
    if (bp?.budget?.loading) set(blueprintsAtom, { ...bps, [name]: { ...bp, budget: { ...bp.budget, loading: false, errorText: 'Previous budget operation was interrupted. Retry the action.' } } })
})
export const crafterBudgetAtom = atom(null, async (get, set, name: string, action: 'create' | 'refresh' | 'session' | 'transaction', transaction?: CrafterTransaction) => {
    const settings = get(settingsAtom)
    const update = (patch: Record<string, unknown>) => {
        const bps = get(blueprintsAtom), bp = bps[name]
        set(blueprintsAtom, { ...bps, [name]: { ...bp, budget: { loading: false, stage: 0, hasPage: false, ...bp?.budget, ...patch } } })
    }
    if (get(crafterBudgetRequestsAtom).has(name)) return false
    set(crafterBudgetRequestsAtom, new Set([...get(crafterBudgetRequestsAtom), name]))
    update({ loading: true, errorText: undefined })
    try {
        if (!isFeatureEnabled(settings, Feature.budget)) throw new Error('Enable the Budget feature in Legacy settings.')
        if (!settings.sheet.budgetDocumentId || !settings.sheet.googleServiceAccountEmail || !settings.sheet.googlePrivateKey) throw new Error('Configure the budget document and Google service account in Legacy settings.')
        const bp = get(blueprintsAtom)[name], map = get(itemsMapAtom)
        const rows = recipeRows(bp, map, undefined)
        if (action === 'create' && (!rows.length || rows.some(row => row.value === undefined || (row.value === 0 && row.muCost)))) throw new Error('Set all recipe unit TT values before creating the budget. A positive markup price on a zero-TT item cannot be represented by this sheet format.')
        const product = bp?.web?.blueprint?.data?.value.item
        const materials = rows.filter(row => row.value !== undefined).map(row => ({ name: row.name, unitValue: row.value!, markup: row.ttCost ? row.muCost! / row.ttCost : 1 }))
        if (product?.name && product.value !== undefined && !materials.some(row => row.name === product.name)) materials.push({ name: product.name, unitValue: product.value, markup: product.value > 0 ? markupTotal(product.name, 1, product.value, map) / product.value : 1 })
        const { default: sheets } = await import('../../services/api/sheets/sheets')
        const sheet = await sheets.loadBudgetSheet(settings, stage => update({ stage }), { itemName: product?.name ?? itemNameFromBpName(name), materials }, action === 'create')
        if (!sheet) throw new Error('Budget sheet not found. Use Create budget to create it.')
        if (action === 'session') {
            const session = get(crafterSessionsAtom)[name]
            if (session?.phase !== 'complete' || !session.baseline || !session.final) throw new Error('End the session before exporting it.')
            const diffs = sessionDifference(session.baseline, session.final, session.prices).filter(row => !session.excluded.includes(row.name) && !row.name.includes('Blueprint'))
            const tt = diffs.reduce((sum, row) => sum + row.tt, 0), mu = diffs.reduce((sum, row) => sum + row.mu, 0)
            await sheet.addLineOnce(`craft-${session.id}`, { date: session.endedAt!, reason: `Craft session ${name}; TT ${tt}; MU ${mu}; ${diffs.map(row => `${row.name}: qty ${row.quantity}, TT ${row.tt}`).join('; ')}`, materials: diffs.map(row => ({ name: row.name, quantity: row.quantity })) }, diffs.map(row => {
                const known = materials.find(material => material.name === row.name)
                const value = map[row.name]?.user?.value ?? map[row.name]?.web?.item?.data?.value.value ?? (row.quantity && row.tt / row.quantity >= 0 ? row.tt / row.quantity : undefined)
                return known ?? { name: row.name, unitValue: value, markup: value ? markupTotal(row.name, 1, value, session.prices) / value : 1 }
            }))
            await sheet.save()
            if (get(crafterSessionsAtom)[name]?.id === session.id) set(crafterSessionsAtom, { ...get(crafterSessionsAtom), [name]: { ...get(crafterSessionsAtom)[name], exported: true } })
        }
        if (action === 'transaction') {
            const t = transaction
            if (!t || !t.material || !Number.isFinite(t.quantity) || t.quantity <= 0 || !Number.isFinite(t.ped) || t.ped < 0 || !Number.isFinite(t.fee) || t.fee < 0 || t.kind === 'sell' && t.fee > t.ped) throw new Error('Enter a positive quantity, non-negative PED/fee, and a fee no greater than sale proceeds.')
            await sheet.addLineOnce(t.id, { date: Date.now(), reason: `${t.kind} ${t.material}${t.fee ? `; fee ${t.fee} PED` : ''}`, ped: t.kind === 'buy' ? -t.ped : t.kind === 'sell' ? t.ped - t.fee : 0, materials: [{ name: t.material, quantity: t.kind === 'sell' ? -t.quantity : t.quantity }] }, materials)
            await sheet.save()
        }
        const info = await sheet.getInfo()
        update({ loading: false, hasPage: true, url: sheet.getUrl(), sheet: {
            total: info.total, peds: info.peds, clickMUCost: rows.length && rows.every(row => info.materials[row.name]?.unitValue !== undefined) ? rows.reduce((sum, row) => sum + row.quantity * info.materials[row.name].unitValue * info.materials[row.name].markup, 0) : undefined,
            materials: Object.fromEntries(Object.entries(info.materials).map(([material, value]) => [material, { markup: value.markup, count: value.current, unitValue: value.unitValue }]))
        } })
        return true
    } catch (error) {
        update({ loading: false, errorText: error instanceof Error ? error.message : 'Budget operation failed. Retry the same action.' })
        return false
    } finally {
        const requests = new Set(get(crafterBudgetRequestsAtom)); requests.delete(name); set(crafterBudgetRequestsAtom, requests)
    }
})


const crafterItemRequestsAtom = atom<Set<string>>(new Set<string>())
export const loadCrafterMaterialAtom = atom(null, async (get, set, name: string, kind: 'item' | 'rawMaterials') => {
    const key = `${name}:${kind}`
    if (get(crafterItemRequestsAtom).has(key)) return
    set(crafterItemRequestsAtom, new Set([...get(crafterItemRequestsAtom), key]))
    const update = (response: any) => {
        const map = get(itemsMapAtom), old = map[name]
        set(itemsMapAtom, { ...map, [name]: { ...old, markup: old?.markup ?? {}, web: { ...old?.web, [kind]: { ...response, data: response.data ?? old?.web?.[kind]?.data } } } })
    }
    update({ loading: { source: 'Material sources' } })
    try {
        const { loadFromWeb } = await import('../../../web/loader')
        for await (const response of loadFromWeb<any>(source => kind === 'item' ? source.loadItem(name) : source.loadRawMaterials(name))) update(response)
    } catch (error) {
        update({ errors: [{ message: error instanceof Error ? error.message : 'Material unavailable', href: '' }] })
    } finally {
        const requests = new Set(get(crafterItemRequestsAtom)); requests.delete(key); set(crafterItemRequestsAtom, requests)
    }
})

export const setCrafterItemFieldsAtom = atom(null, (get, set, name: string, patch: { notes?: string; markup?: { value?: string; unit?: '%' | '+' | '/k' } }) => {
    const map = get(itemsMapAtom), item = map[name]
    set(itemsMapAtom, { ...map, [name]: { ...item, ...patch, markup: { ...item?.markup, ...patch.markup } } })
})
export const crafterPlanningAtom = atomWithStorage<Record<string, { remainingUses?: string; targetTT?: string; craftedTT?: string; residueUnitTT?: string }>>('crafter-planning', {})

export interface CrafterTransactionDraft { id: string; material: string; kind: 'buy' | 'sell' | 'move'; quantity: string; ped: string; fee: string; recorded?: boolean; attempted?: boolean }
export const crafterTransactionDraftsAtom = atomWithStorage<Record<string, CrafterTransactionDraft>>('crafter-budget-transactions', {})
