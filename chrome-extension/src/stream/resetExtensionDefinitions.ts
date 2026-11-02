import type IStorageArea from '../chrome/IStorageArea'
import { STORAGE_VIEW_STREAM } from '../common/const'
import type { StreamStateIn } from '../view/application/state/stream'
import { createInitialStreamState, resetLegacyDefinitions } from './defaultLayouts'
import { ResetChange, ResetStore, ResetTransaction } from './resetTransaction'

const JOURNAL = 'definition-reset-journal-v2'
const FAVORITES = 'jotai-v1-favorites'
const HISTORY = 'jotai-v1-stream-layout-history'
const CHAT_PREFIXES = ['stream-agent-chat-messages-', 'stream-agent-chat-gemini-history-', 'stream-agent-chat-last-prompt-']
interface ResetLocalStore extends ResetStore { keys(): Promise<string[]> }

/** The caller must prevent all stream readers and writers until this resolves. */
async function resetExtensionDefinitions(area: IStorageArea, ui: ResetLocalStore): Promise<void> {
    const transaction = new ResetTransaction({ area, ui }, area, JOURNAL)
    await transaction.recover()
    const old = await area.get(STORAGE_VIEW_STREAM) as StreamStateIn | undefined
    if (old?.definitionVersion === 2) return
    if (old?.definitionVersion !== undefined && old.definitionVersion !== 1) throw new Error('Unsupported layout storage version')
    const defaults = createInitialStreamState()
    const filter = (value: unknown): Record<string, string[]> => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid layout favorites')
        return Object.fromEntries(Object.entries(value).map(([role, ids]) => {
            if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) throw new Error('Invalid layout favorites')
            return [role, ids.filter(id => Object.prototype.hasOwnProperty.call(defaults.layouts, id))]
        }))
    }
    const areaFavorites = await area.get(FAVORITES)
    const localFavorites = await ui.get(FAVORITES) as string | undefined
    const changes: ResetChange[] = [
        { store: 'area', key: STORAGE_VIEW_STREAM, value: old ? resetLegacyDefinitions(old) : defaults },
        { store: 'ui', key: HISTORY, remove: true },
    ]
    if (areaFavorites !== undefined) changes.push({ store: 'area', key: FAVORITES, value: filter(areaFavorites) })
    if (localFavorites !== undefined) changes.push({ store: 'ui', key: FAVORITES, value: JSON.stringify(filter(JSON.parse(localFavorites))) })
    for (const key of await ui.keys()) {
        if (key && CHAT_PREFIXES.some(prefix => key.startsWith(prefix))) changes.push({ store: 'ui', key, remove: true })
    }
    await transaction.run(changes)
}

export { JOURNAL as EXTENSION_RESET_JOURNAL, resetExtensionDefinitions }
export type { ResetLocalStore }
