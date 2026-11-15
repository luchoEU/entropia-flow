import { LOCAL_STORAGE } from '../../../chrome/chromeStorageArea'
import { mergeCrafterBlueprintEdits, withCrafterBlueprintLock } from '../../../stream/crafterStorage'

const pendingCrafterBlueprintWrites = new Set<Promise<void>>()
/** Wait for this view's blueprint edits before asking the background to load one. */
export async function flushCrafterBlueprintWrites(): Promise<void> {
    while (pendingCrafterBlueprintWrites.size) await Promise.all([...pendingCrafterBlueprintWrites])
}

/** Mirror local view state to the background while preserving existing local data. */
export function traderStorage<T>() {
    let revision = 0
    let pendingBlueprintWrites = 0
    let refreshBlueprints: (() => void) | undefined
    return {
        getItem(key: string, initial: T): T {
            try { const value = localStorage.getItem(key); return value === null ? initial : JSON.parse(value) } catch { return initial }
        },
        setItem(key: string, value: T): void {
            let previous: unknown = {}
            if (key === 'craft-blueprints') {
                try { previous = JSON.parse(localStorage.getItem(key) ?? '{}') } catch { /* Treat invalid local data as empty. */ }
            }
            revision++
            const serialized = JSON.stringify(value)
            localStorage.setItem(key, serialized)
            if (key === 'craft-blueprints') {
                const edited = JSON.parse(serialized)
                pendingBlueprintWrites++
                const write = withCrafterBlueprintLock(async () => {
                    const latest = await LOCAL_STORAGE.get(key) ?? {}
                    await LOCAL_STORAGE.set(key, mergeCrafterBlueprintEdits(previous, edited, latest))
                })
                pendingCrafterBlueprintWrites.add(write)
                void write.catch(console.error).finally(() => {
                    pendingCrafterBlueprintWrites.delete(write)
                    pendingBlueprintWrites--
                    if (!pendingBlueprintWrites) refreshBlueprints?.()
                })
            } else void LOCAL_STORAGE.set(key, value).catch(console.error)
        },
        removeItem(key: string): void {
            localStorage.removeItem(key)
            const remove = () => LOCAL_STORAGE.remove(key)
            void (key === 'craft-blueprints' ? withCrafterBlueprintLock(remove) : remove()).catch(console.error)
        },
        subscribe(key: string, callback: (value: T) => void, initial: T): () => void {
            if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) return () => {}
            let active = true
            let refreshSequence = 0
            const refresh = () => {
                const started = revision, sequence = ++refreshSequence
                void LOCAL_STORAGE.get(key).then(value => {
                    if (!active || pendingBlueprintWrites || revision !== started || sequence !== refreshSequence) return
                    const current = value ?? initial
                    localStorage.setItem(key, JSON.stringify(current)); callback(current)
                }).catch(console.error)
            }
            if (key === 'craft-blueprints') refreshBlueprints = refresh
            const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
                if (active && area === 'local' && changes[key]) {
                    if (key === 'craft-blueprints' && pendingBlueprintWrites) return
                    if (key === 'craft-blueprints') { refresh(); return }
                    const value = changes[key].newValue ?? initial
                    localStorage.setItem(key, JSON.stringify(value)); callback(value)
                }
            }
            chrome.storage.onChanged.addListener(listener)
            const started = revision, initialSequence = refreshSequence
            void LOCAL_STORAGE.get(key).then(value => {
                if (!active || revision !== started || refreshSequence !== initialSequence) return
                if (value !== undefined) { localStorage.setItem(key, JSON.stringify(value)); callback(value) }
                else {
                    let current = initial
                    try { const saved = localStorage.getItem(key); if (saved !== null) current = JSON.parse(saved) } catch { /* Use the default. */ }
                    if (key === 'craft-blueprints') return withCrafterBlueprintLock(async () => {
                        if (!active || revision !== started || refreshSequence !== initialSequence) return
                        const latest = await LOCAL_STORAGE.get(key)
                        if (!active || revision !== started || refreshSequence !== initialSequence) return
                        if (latest === undefined) await LOCAL_STORAGE.set(key, current)
                        else if (active && !pendingBlueprintWrites && revision === started && refreshSequence === initialSequence) { localStorage.setItem(key, JSON.stringify(latest)); callback(latest) }
                    })
                    return LOCAL_STORAGE.set(key, current)
                }
            }).catch(console.error)
            return () => { active = false; if (refreshBlueprints === refresh) refreshBlueprints = undefined; chrome.storage.onChanged.removeListener(listener) }
        },
    }
}
