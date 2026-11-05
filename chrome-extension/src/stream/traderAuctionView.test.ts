import { renderTraderAuction } from './traderAuctionView'

it('displays the reason that Trader data is unavailable', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    // ============================================================================
    // ACT
    // ============================================================================
    renderTraderAuction(root, 'trader-specific-error', { traderAuctionError: 'Sign in to load inventory.' }, async () => {})
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(root.querySelector('[role=alert]')?.textContent).toBe('Sign in to load inventory.')
})

it('marks the favorite column for compact left-aligned presentation', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    const data = { traderAuction: { auction: [{ n: 'Ore', q: '1', v: '2', c: 'AUCTION' }], owned: [], favorites: [] } }
    renderTraderAuction(root, 'compact-favorite-column', data, async () => {})
    // ============================================================================
    // ACT
    // ============================================================================
    root.querySelector<HTMLButtonElement>('[aria-label="Show auction items and favorites"]')!.click()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(root.querySelector('thead .trader-favorite-column')).not.toBeNull()
    expect(root.querySelector('tbody .trader-favorite-column [aria-label="Add to favorites"]')).not.toBeNull()
})

it('shows auction totals and lets favorites be toggled without changing totals', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    document.body.append(root)
    const data = { traderAuction: { auction: [{ n: 'Ore', q: '1', v: '2.50', c: 'AUCTION' }], owned: [], favorites: ['Oil'] } }
    const action = jest.fn().mockResolvedValue(undefined)
    renderTraderAuction(root, 'trader-view-test', data, action)

    // ============================================================================
    // ACT
    // ============================================================================
    root.querySelector<HTMLButtonElement>('[aria-label="Show auction items and favorites"]')!.click()
    root.querySelector<HTMLButtonElement>('[aria-label="Add to favorites"]')!.click()
    await Promise.resolve()

    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(root.textContent).toContain('ON AUCTION + FAVORITES 2.50 PED')
    expect(root.textContent).toContain('Oil')
    expect(root.textContent).toContain('AUC')
    expect(action).toHaveBeenCalledWith({ type: 'favorite', name: 'Ore' })
    root.remove()
})

it('keeps overlay controls independent and reports favorite failures', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const first = document.createElement('div'), second = document.createElement('div')
    const data = { traderAuction: { auction: [{ n: 'Ore', q: '1', v: '2.00', c: 'AUCTION' }], owned: [], favorites: [] } }
    const action = jest.fn().mockRejectedValue(new Error('Storage unavailable'))
    renderTraderAuction(first, 'trader-independent-first', data, action)
    renderTraderAuction(second, 'trader-independent-second', data, action)
    // ============================================================================
    // ACT
    // ============================================================================
    first.querySelector<HTMLButtonElement>('[aria-label="Show auction items and favorites"]')!.click()
    first.querySelector<HTMLButtonElement>('[aria-label="Add to favorites"]')!.click()
    await Promise.resolve()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(first.querySelector('[role=alert]')?.textContent).toBe('Storage unavailable')
    expect(second.textContent).not.toContain('ON AUCTION + FAVORITES')
})

it('restores the saved favorites mode when data arrives after the first render', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    const source = { auction: [], owned: [], favorites: ['Missing'] }
    renderTraderAuction(root, 'trader-late-state', { traderAuction: source }, async () => {})
    // ============================================================================
    // ACT
    // ============================================================================
    renderTraderAuction(root, 'trader-late-state', { traderAuction: source, traderAuctionState: encodeURIComponent(JSON.stringify({ favorites: true })) }, async () => {})
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(root.textContent).toContain('ON AUCTION + FAVORITES')
    expect(root.textContent).toContain('Missing')
})

it('restores each reopened overlay from its own saved mode', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const first = document.createElement('div'), reopened = document.createElement('div')
    const data = { traderAuction: { auction: [], owned: [], favorites: ['Missing'] } }
    renderTraderAuction(first, 'same-layout', data, async () => {})
    first.querySelector<HTMLButtonElement>('[aria-label="Show auction items and favorites"]')!.click()
    // ============================================================================
    // ACT
    // ============================================================================
    renderTraderAuction(reopened, 'same-layout', data, async () => {})
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(reopened.textContent).not.toContain('Missing')
    expect(reopened.querySelector('[aria-pressed]')?.getAttribute('aria-pressed')).toBe('false')
})
