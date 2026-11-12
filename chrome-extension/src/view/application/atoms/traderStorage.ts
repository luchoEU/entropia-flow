import { LOCAL_STORAGE } from '../../../chrome/chromeStorageArea'

/** Mirror local view state to the background while preserving existing local data. */
export function traderStorage<T>() {
    let revision = 0
    return {
        getItem(key: string, initial: T): T {
            try { const value = localStorage.getItem(key); return value === null ? initial : JSON.parse(value) } catch { return initial }
        },
        setItem(key: string, value: T): void {
            revision++
            localStorage.setItem(key, JSON.stringify(value))
            void LOCAL_STORAGE.set(key, value).catch(console.error)
        },
        removeItem(key: string): void { localStorage.removeItem(key); void LOCAL_STORAGE.remove(key).catch(console.error) },
        subscribe(key: string, callback: (value: T) => void, initial: T): () => void {
            if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) return () => {}
            let active = true
            const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
                if (active && area === 'local' && changes[key]) {
                    const value = changes[key].newValue ?? initial
                    localStorage.setItem(key, JSON.stringify(value)); callback(value)
                }
            }
            chrome.storage.onChanged.addListener(listener)
            const started = revision
            void LOCAL_STORAGE.get(key).then(value => {
                if (!active || revision !== started) return
                if (value !== undefined) { localStorage.setItem(key, JSON.stringify(value)); callback(value) }
                else {
                    let current = initial
                    try { const saved = localStorage.getItem(key); if (saved !== null) current = JSON.parse(saved) } catch { /* Use the default. */ }
                    return LOCAL_STORAGE.set(key, current)
                }
            }).catch(console.error)
            return () => { active = false; chrome.storage.onChanged.removeListener(listener) }
        },
    }
}
