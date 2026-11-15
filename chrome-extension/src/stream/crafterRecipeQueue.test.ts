import { CrafterRecipeQueueView } from './crafterRecipeQueue'
import { CrafterRecipeQueue } from './crafterStorage'

describe('Crafter recipe queue view', () => {
    it('tracks the current list and displays loading, failures, and retry', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = document.createElement('div')
        Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => '11111111-1111-4111-8111-111111111111' })
        root.innerHTML = '<div data-crafter-queue><div data-crafter-queue-name="A"><span data-crafter-queue-status></span></div><div data-crafter-queue-name="B"><span data-crafter-queue-status></span></div><div hidden data-crafter-queue-name="C"><span data-crafter-queue-status></span></div><div style="display:none"><div data-crafter-queue-name="D"></div></div></div>'
        document.body.append(root)
        const send = jest.fn(async (_action: { type: string; name: string; value?: string }) => undefined)
        const queue = new CrafterRecipeQueueView(send)
        // ============================================================================
        // ACT
        // ============================================================================
        queue.update(root, { blueprints: { B: { web: { blueprint: { errors: [{ message: 'offline' }] } } } }, recipeLoads: { A: 'loading' } })
        await Promise.resolve(); await Promise.resolve()
        const retry = root.querySelector<HTMLButtonElement>('[data-crafter-queue-name="B"] button')
        const loading = root.querySelector<HTMLElement>('[data-crafter-queue-name="A"] [data-crafter-queue-status]')
        queue.close()
        await Promise.resolve(); await Promise.resolve()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(JSON.parse(send.mock.calls[0][0].value!)).toEqual(['A'])
        expect(loading?.textContent).toContain('Loading')
        expect(retry?.dataset.streamAction).toBe('crafter-recipe-load')
        expect(retry?.dataset.actionName).toBe('B')
        expect(JSON.parse(send.mock.calls[1][0].value!)).toEqual([])
        root.remove()
    })

    it('sends the latest filtered list in order and releases it when closed', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => '22222222-2222-4222-8222-222222222222' })
        const root = document.createElement('div')
        root.innerHTML = '<div data-crafter-queue><div data-crafter-queue-name="A"></div><div data-crafter-queue-name="B"></div></div>'
        document.body.append(root)
        let release!: () => void
        const gate = new Promise<void>(resolve => { release = resolve })
        const send = jest.fn(async (_action: { type: string; name: string; value?: string }) => { if (send.mock.calls.length === 1) await gate })
        const queue = new CrafterRecipeQueueView(send)
        // ============================================================================
        // ACT
        // ============================================================================
        queue.update(root, { blueprints: {} })
        root.querySelector<HTMLElement>('[data-crafter-queue-name="B"]')!.hidden = true
        queue.update(root, { blueprints: {} })
        release()
        for (let i = 0; i < 20 && send.mock.calls.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 0))
        queue.close()
        for (let i = 0; i < 20 && send.mock.calls.length < 3; i++) await new Promise(resolve => setTimeout(resolve, 0))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(send.mock.calls.map(call => JSON.parse(call[0].value!))).toEqual([['A', 'B'], ['A'], []])
        expect(new Set(send.mock.calls.map(call => call[0].name)).size).toBe(1)
        root.remove()
    })

    it('requests listed recipes even before a cached Crafter source exists', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => '55555555-5555-4555-8555-555555555555' })
        const root = document.createElement('div')
        root.innerHTML = '<div data-crafter-queue><div data-crafter-queue-name="Owned Blueprint"></div></div>'
        document.body.append(root)
        const send = jest.fn(async (_action: { type: string; name: string; value?: string }) => undefined)
        const queue = new CrafterRecipeQueueView(send)
        // ============================================================================
        // ACT
        // ============================================================================
        queue.update(root, undefined)
        await Promise.resolve(); await Promise.resolve()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(JSON.parse(send.mock.calls[0][0].value!)).toEqual(['Owned Blueprint'])
        queue.close(); root.remove()
    })

    it('does not queue cached or locally overridden recipes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => '66666666-6666-4666-8666-666666666666' })
        const root = document.createElement('div')
        root.innerHTML = '<div data-crafter-queue><div data-crafter-queue-name="Cached"></div><div data-crafter-queue-name="Custom"><span data-crafter-queue-status></span></div></div>'
        document.body.append(root)
        const send = jest.fn(async (_action: { type: string; name: string; value?: string }) => undefined)
        const queue = new CrafterRecipeQueueView(send)
        // ============================================================================
        // ACT
        // ============================================================================
        queue.update(root, { blueprints: { Cached: { web: { blueprint: { data: { value: { materials: [{ name: 'Ore', quantity: 1 }] } } } } }, Custom: { user: { materials: [{ name: 'Ore', quantity: '1' }] }, web: { blueprint: { errors: [{ message: 'offline' }] } } } }, recipeLoads: { Custom: 'failed' } })
        await Promise.resolve(); await Promise.resolve()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(send).not.toHaveBeenCalled()
        expect(root.querySelector('[data-crafter-queue-status]')?.textContent).toBe('')
        queue.close(); root.remove()
    })

    it('expires an abandoned overlay without cancelling an active download', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        jest.useFakeTimers()
        const started: string[] = []
        let finish!: () => void
        const queue = new CrafterRecipeQueue(async name => { started.push(name); await new Promise<void>(resolve => { finish = resolve }) }, 1)
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            queue.replace('overlay', ['A', 'B'])
            await Promise.resolve()
            jest.advanceTimersByTime(30000)
            finish()
            await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(started).toEqual(['A'])
            expect(queue.snapshot()).toEqual({})
        } finally { jest.useRealTimers() }
    })
})
