import { ResetTransaction, ResetStore } from './resetTransaction'

const clone = (value: unknown) => value === undefined ? undefined : JSON.parse(JSON.stringify(value))

function memory(initial: Record<string, unknown> = {}): ResetStore & { values: Map<string, unknown> } {
    const values = new Map(Object.entries(initial).map(([key, value]) => [key, clone(value)]))
    return {
        values,
        get: async key => clone(values.get(key)),
        set: async (key, value) => { values.set(key, clone(value)) },
        remove: async key => { values.delete(key) },
    }
}

describe('reset transaction', () => {
    it('commits across stores and removes the recovery journal', async () => {
        // ARRANGE
        const main = memory({ stream: { old: true }, unrelated: 7 })
        const ui = memory({ favorites: ['old'], history: ['old'] })
        const tx = new ResetTransaction({ main, ui }, main, 'journal')
        // ACT
        await tx.run([
            { store: 'main', key: 'stream', value: { version: 2 } },
            { store: 'ui', key: 'favorites', value: [] },
            { store: 'ui', key: 'history', remove: true },
        ])
        // ASSERT
        expect(await main.get('stream')).toEqual({ version: 2 })
        expect(await main.get('unrelated')).toBe(7)
        expect(await ui.get('favorites')).toEqual([])
        expect(await ui.get('history')).toBeUndefined()
        expect(await main.get('journal')).toBeUndefined()
    })

    it('restores every original value if a write fails', async () => {
        // ARRANGE
        const main = memory({ stream: { old: true } })
        const ui = memory({ favorites: ['old'] })
        const set = ui.set
        let fail = true
        ui.set = async (key, value) => { if (fail) { fail = false; throw new Error('disk full') }; await set(key, value) }
        const tx = new ResetTransaction({ main, ui }, main, 'journal')
        // ACT
        const result = tx.run([{ store: 'main', key: 'stream', value: { version: 2 } }, { store: 'ui', key: 'favorites', value: [] }])
        // ASSERT
        await expect(result).rejects.toThrow('disk full')
        expect(await main.get('stream')).toEqual({ old: true })
        expect(await ui.get('favorites')).toEqual(['old'])
        expect(await main.get('journal')).toBeUndefined()
    })

    it('recovers an interrupted reset before starting another', async () => {
        // ARRANGE
        const main = memory({ stream: { version: 2 }, journal: { version: 1, before: [
            { store: 'main', key: 'stream', present: true, value: { old: true } },
            { store: 'ui', key: 'new', present: false },
        ] } })
        const ui = memory({ new: 'partial' })
        const tx = new ResetTransaction({ main, ui }, main, 'journal')
        // ACT
        await tx.recover()
        await tx.recover()
        // ASSERT
        expect(await main.get('stream')).toEqual({ old: true })
        expect(await ui.get('new')).toBeUndefined()
        expect(await main.get('journal')).toBeUndefined()
    })

    it('retains the journal when rollback fails and completes recovery on retry', async () => {
        // ARRANGE
        const main = memory({ stream: 'old' })
        const ui = memory({ favorites: ['old'] })
        const setMain = main.set
        let failRollback = false
        main.set = async (key, value) => { if (key === 'stream' && failRollback) throw new Error('unavailable'); await setMain(key, value) }
        ui.set = async () => { failRollback = true; throw new Error('write failed') }
        const tx = new ResetTransaction({ main, ui }, main, 'journal')
        // ACT
        await expect(tx.run([{ store: 'main', key: 'stream', value: 'new' }, { store: 'ui', key: 'favorites', value: [] }])).rejects.toThrow('recovery must complete')
        expect(await main.get('journal')).toBeDefined()
        failRollback = false
        ui.set = async (key, value) => { ui.values.set(key, value) }
        await tx.recover()
        // ASSERT
        expect(await main.get('stream')).toBe('old')
        expect(await ui.get('favorites')).toEqual(['old'])
        expect(await main.get('journal')).toBeUndefined()
    })
})
