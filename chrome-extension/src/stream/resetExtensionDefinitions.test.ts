import { STORAGE_VIEW_STREAM } from '../common/const'
import { createInitialStreamState } from './defaultLayouts'
import { resetExtensionDefinitions } from './resetExtensionDefinitions'

const clone = (value: any) => value === undefined ? undefined : JSON.parse(JSON.stringify(value))
function area() {
    const values = new Map<string, any>()
    return {
        get: async (key: string) => clone(values.get(key)),
        set: async (key: string, value: any) => { values.set(key, clone(value)) },
        remove: async (key: string) => { values.delete(key) },
        clear: async () => { values.clear() },
    }
}
function local(storage: Storage) {
    return {
        keys: async () => Object.keys(storage),
        get: async (key: string) => storage.getItem(key) ?? undefined,
        set: async (key: string, value: unknown) => { storage.setItem(key, value as string) },
        remove: async (key: string) => { storage.removeItem(key) },
    }
}

describe('extension definition reset', () => {
    beforeEach(() => localStorage.clear())
    it('clears old layouts and histories but retains built-in favorites and unrelated data', async () => {
        // ARRANGE
        const storage = area()
        const old: any = createInitialStreamState()
        delete old.definitionVersion
        old.layouts.custom = { name: 'Custom', parameters: [{ value: 5 }] }
        old.trashLayouts.deleted = { name: 'Deleted' }
        old.modules = [{ id: 'keep', source: '1' }]
        await storage.set(STORAGE_VIEW_STREAM, old)
        await storage.set('jotai-v1-favorites', { hunter: ['custom', 'entropiaflow.hunt'] })
        localStorage.setItem('jotai-v1-favorites', JSON.stringify({ hunter: ['custom', 'entropiaflow.hunt'] }))
        localStorage.setItem('jotai-v1-stream-layout-history', '{"custom":{}}')
        localStorage.setItem('stream-agent-chat-messages-custom', '["private"]')
        localStorage.setItem('unrelated', 'keep')
        // ACT
        await resetExtensionDefinitions(storage, local(localStorage))
        const current = await storage.get(STORAGE_VIEW_STREAM)
        current.layouts.newCustom = { name: 'New' }
        await storage.set(STORAGE_VIEW_STREAM, current)
        await resetExtensionDefinitions(storage, local(localStorage))
        // ASSERT
        const repeated = await storage.get(STORAGE_VIEW_STREAM)
        expect(repeated.layouts.custom).toBeUndefined()
        expect(repeated.layouts.newCustom.name).toBe('New')
        expect(repeated.modules).toEqual(old.modules)
        expect(await storage.get('jotai-v1-favorites')).toEqual({ hunter: ['entropiaflow.hunt'] })
        expect(JSON.parse(localStorage.getItem('jotai-v1-favorites')!)).toEqual({ hunter: ['entropiaflow.hunt'] })
        expect(localStorage.getItem('jotai-v1-stream-layout-history')).toBeNull()
        expect(localStorage.getItem('stream-agent-chat-messages-custom')).toBeNull()
        expect(localStorage.getItem('unrelated')).toBe('keep')
    })

    it('rolls back stream data and UI history when a storage operation fails', async () => {
        // ARRANGE
        const storage = area()
        const old: any = createInitialStreamState()
        delete old.definitionVersion
        old.layouts.custom = { name: 'Custom' }
        await storage.set(STORAGE_VIEW_STREAM, old)
        localStorage.setItem('jotai-v1-stream-layout-history', 'old history')
        const ui = {
            get length() { return localStorage.length }, key: (index: number) => localStorage.key(index),
            getItem: (key: string) => localStorage.getItem(key),
            setItem: (key: string, value: string) => localStorage.setItem(key, value),
            removeItem: (key: string) => { if (key === 'jotai-v1-stream-layout-history') throw new Error('blocked'); localStorage.removeItem(key) },
            clear: () => localStorage.clear(),
        } as Storage
        // ACT
        const result = resetExtensionDefinitions(storage, local(ui))
        // ASSERT
        await expect(result).rejects.toThrow('blocked')
        expect(await storage.get(STORAGE_VIEW_STREAM)).toEqual(old)
        expect(localStorage.getItem('jotai-v1-stream-layout-history')).toBe('old history')
    })
})
