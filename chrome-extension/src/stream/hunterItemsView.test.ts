import { renderHunterItems } from './hunterItemsView'

it('filters and groups hunting rows and dispatches inclusion', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    document.body.append(root)
    const action = jest.fn().mockResolvedValue(undefined)
    const data = { hunterItemsOutput: { available: true, incomplete: false, huntingDeltaNoMarkup: 3, huntingDeltaWithMarkup: 4, auctionChanges: [], huntingDiff: [{ key: 1, n: 'Loot', q: '2', v: '3', c: '' }, { key: 2, n: 'Tool', q: '-1', v: '-1', c: '' }] }, inventoryMarkups: {}, inventorySessionSettings: { peds: [] } }
    // ============================================================================
    // ACT
    // ============================================================================
    renderHunterItems(root, 'test-view', data, action)
    root.querySelector<HTMLButtonElement>('[aria-label="Toggle Items"]')!.click()
    root.querySelector<HTMLButtonElement>('[aria-label="Tree view"]')!.click()
    const filter = root.querySelector<HTMLInputElement>('[aria-label="Filter by name"]')!
    filter.value = 'loot'; filter.dispatchEvent(new Event('input', { bubbles: true }))
    root.querySelector<HTMLButtonElement>('[aria-label="Exclude this item"]')!.click()
    await Promise.resolve()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(root.textContent).toContain('Looted (1)')
    expect(root.textContent).not.toContain('Tool')
    expect(action).toHaveBeenCalledWith({ type: 'exclude', name: 'Loot' })
    root.remove()
})

it('reports missing Hunter module output', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    // ============================================================================
    // ACT
    // ============================================================================
    renderHunterItems(root, 'test-error', {}, async () => {})
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('missing or disabled')
})

it('keeps markup editing open when the backend rejects a save', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    document.body.append(root)
    const action = jest.fn().mockRejectedValue(new Error('Save failed'))
    const data = { hunterItemsOutput: { available: true, incomplete: false, huntingDeltaNoMarkup: 2, huntingDeltaWithMarkup: 2, auctionChanges: [], huntingDiff: [{ key: 1, n: 'Loot', q: '2', v: '2', c: '' }] }, inventoryMarkups: {}, inventorySessionSettings: { peds: [] } }
    // ============================================================================
    // ACT
    // ============================================================================
    renderHunterItems(root, 'test-markup', data, action)
    root.querySelector<HTMLButtonElement>('[aria-label="Toggle Items"]')!.click()
    root.querySelector<HTMLButtonElement>('[aria-label="Toggle markup values"]')!.click()
    root.querySelector<HTMLButtonElement>('[aria-label="Edit markup"]')!.click()
    root.querySelector<HTMLButtonElement>('[aria-label="Save markup"]')!.click()
    await new Promise(resolve => setTimeout(resolve, 0))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(action).toHaveBeenCalledWith({ type: 'markup', name: 'Loot', value: '100', unit: '%' })
    expect(root.querySelector('[role="alert"]')?.textContent).toBe('Save failed')
    expect(root.querySelector('[aria-label="Markup value"]')).not.toBeNull()
    root.remove()
})

it('restores presentation state and keeps overlays independent', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const first = document.createElement('div'), second = document.createElement('div')
    const save = jest.fn()
    const saved = encodeURIComponent(JSON.stringify({ expanded: true, tree: false, mu: false, filter: '', groups: { Looted: true, Decayed: true, Excluded: true }, sort: { mode: 'standard', sortType: 5 } }))
    const base = { hunterItemsOutput: { available: true, incomplete: false, huntingDeltaNoMarkup: 0, huntingDeltaWithMarkup: 0, auctionChanges: [], huntingDiff: [] }, inventoryMarkups: {}, inventorySessionSettings: { peds: [] } }
    // ============================================================================
    // ACT
    // ============================================================================
    renderHunterItems(first, 'first-instance', { ...base, hunterItemsState: saved }, async () => {}, save)
    renderHunterItems(second, 'second-instance', base, async () => {})
    first.querySelector<HTMLButtonElement>('[aria-label="Toggle markup values"]')!.click()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(first.querySelector('[aria-label="Filter by name"]')).not.toBeNull()
    expect(second.querySelector('[aria-label="Filter by name"]')).toBeNull()
    expect(JSON.parse(decodeURIComponent(save.mock.calls[0][0])).mu).toBe(true)
})
