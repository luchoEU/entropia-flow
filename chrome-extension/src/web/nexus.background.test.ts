import { loadBlueprintList } from './nexus.background'

const originalFetch = global.fetch
afterEach(() => { jest.restoreAllMocks(); global.fetch = originalFetch })

it('reproduces the legacy scraper returning no names for the current client-rendered catalog shell', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const shell = '<!doctype html><html lang="en"><head><meta charset="utf-8" /></head><body><div>Blueprints</div></body></html>'
    // ============================================================================
    // ACT
    // ============================================================================
    const names = [...shell.matchAll(/<a href="\/items\/blueprints\/[^<]+"><!-- HTML_TAG_START -->([^<]+)<!-- HTML_TAG_END --><\/a>/g)]
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(names).toEqual([])
})

it('loads canonical names from the Nexus blueprint API independently of page markup', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const payload = [{ Name: 'Basic Blueprint' }, { Name: 'Basic Blueprint (L)' }, { Name: 'Basic Blueprint' }]
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => payload, text: async () => JSON.stringify(payload) })
    global.fetch = fetchMock
    // ============================================================================
    // ACT
    // ============================================================================
    const names = await loadBlueprintList()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(names).toEqual(['Basic Blueprint', 'Basic Blueprint (L)'])
    expect(fetchMock).toHaveBeenCalledWith('https://api.entropianexus.com/blueprints', expect.anything())
})

it.each([false, true])('does not publish an invalid or empty catalog (HTTP success: %s)', async ok => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    global.fetch = jest.fn().mockResolvedValue({ ok, json: async () => ({ error: 'Unavailable' }) })
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await loadBlueprintList()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toBeUndefined()
})
