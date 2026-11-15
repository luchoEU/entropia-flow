jest.mock('../../../chrome/chromeStorageArea', () => ({ LOCAL_STORAGE: { get: jest.fn(), set: jest.fn(), remove: jest.fn() } }))

import { LOCAL_STORAGE } from '../../../chrome/chromeStorageArea'
import { withCrafterBlueprintLock } from '../../../stream/crafterStorage'
import { traderStorage } from './traderStorage'

it('preserves a concurrent downloaded recipe while saving a view edit', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const before = { A: { user: { notes: 'old' } } }
    const edited = { A: { user: { notes: 'new' } } }
    let saved: any = before
    ;(LOCAL_STORAGE.get as jest.Mock).mockImplementation(async () => saved)
    ;(LOCAL_STORAGE.set as jest.Mock).mockImplementation(async (_key: string, value: unknown) => { saved = value })
    localStorage.setItem('craft-blueprints', JSON.stringify(before))
    let release!: () => void, entered!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const started = new Promise<void>(resolve => { entered = resolve })
    const download = withCrafterBlueprintLock(async () => {
        entered(); await gate
        saved = { A: { user: { notes: 'old' }, web: { blueprint: { data: 'recipe' } } }, B: { web: { data: 'other' } } }
    })
    await started
    // ============================================================================
    // ACT
    // ============================================================================
    traderStorage<typeof edited>().setItem('craft-blueprints', edited)
    release(); await download
    for (let i = 0; i < 30 && saved.A.user.notes !== 'new'; i++) await new Promise(resolve => setTimeout(resolve, 0))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(saved).toEqual({ A: { user: { notes: 'new' }, web: { blueprint: { data: 'recipe' } } }, B: { web: { data: 'other' } } })
})

it('does not overwrite a recipe created while the view initializes', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const originalChrome = globalThis.chrome
    const listeners = { addListener: jest.fn(), removeListener: jest.fn() }
    Object.defineProperty(globalThis, 'chrome', { configurable: true, value: { storage: { onChanged: listeners } } })
    localStorage.removeItem('craft-blueprints')
    let release!: () => void, started!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const entered = new Promise<void>(resolve => { started = resolve })
    let calls = 0, saved: any
    ;(LOCAL_STORAGE.get as jest.Mock).mockImplementation(async () => { if (++calls === 1) { started(); await gate; return undefined } return saved })
    ;(LOCAL_STORAGE.set as jest.Mock).mockImplementation(async (_key: string, value: unknown) => { saved = value })
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const unsubscribe = traderStorage<Record<string, unknown>>().subscribe('craft-blueprints', () => {}, {})
        await entered
        saved = { A: { web: { blueprint: { data: 'recipe' } } } }
        release()
        for (let i = 0; i < 10 && calls < 2; i++) await new Promise(resolve => setTimeout(resolve, 0))
        unsubscribe()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved).toEqual({ A: { web: { blueprint: { data: 'recipe' } } } })
    } finally { Object.defineProperty(globalThis, 'chrome', { configurable: true, value: originalChrome }) }
})

it('uses the shared browser lock for blueprint writes when available', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = Object.getOwnPropertyDescriptor(navigator, 'locks')
    const request = jest.fn(async (_name: string, operation: () => Promise<string>) => operation())
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } })
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await withCrafterBlueprintLock(async () => 'saved')
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toBe('saved')
        expect(request).toHaveBeenCalledWith('entropia-flow-crafter-blueprints', expect.any(Function))
    } finally {
        if (previous) Object.defineProperty(navigator, 'locks', previous)
        else delete (navigator as any).locks
    }
})

it('does not restore stale blueprint data from a delayed storage event', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const originalChrome = globalThis.chrome
    let listener!: (changes: Record<string, unknown>, area: string) => void
    const listeners = { addListener: (value: typeof listener) => { listener = value }, removeListener: jest.fn() }
    Object.defineProperty(globalThis, 'chrome', { configurable: true, value: { storage: { onChanged: listeners } } })
    const latest = { A: { user: { notes: 'new' }, web: { blueprint: { data: 'recipe' } } } }
    const old = { A: { user: { notes: 'old' } } }
    ;(LOCAL_STORAGE.get as jest.Mock).mockResolvedValue(latest)
    const observed: unknown[] = []
    try {
        const unsubscribe = traderStorage<typeof latest>().subscribe('craft-blueprints', value => observed.push(value), latest)
        await Promise.resolve(); await Promise.resolve()
        // ============================================================================
        // ACT
        // ============================================================================
        listener({ 'craft-blueprints': { newValue: latest } }, 'local')
        listener({ 'craft-blueprints': { newValue: old } }, 'local')
        await Promise.resolve(); await Promise.resolve()
        unsubscribe()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(observed[observed.length - 1]).toEqual(latest)
        expect(JSON.parse(localStorage.getItem('craft-blueprints')!)).toEqual(latest)
    } finally { Object.defineProperty(globalThis, 'chrome', { configurable: true, value: originalChrome }) }
})
