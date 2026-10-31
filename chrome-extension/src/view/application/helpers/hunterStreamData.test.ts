import { readHunterChanges } from './hunterStreamData'

describe('Hunter module validation', () => {
    it('reports missing, failed, malformed and incomplete outputs', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const base = { available: true, incomplete: false, huntingDiff: [], auctionChanges: [], huntingDeltaNoMarkup: 0, huntingDeltaWithMarkup: 0 }
        // ============================================================================
        // ACT
        // ============================================================================
        const results = [readHunterChanges(undefined, undefined), readHunterChanges(base, 'module failed'),
            readHunterChanges({ ...base, huntingDiff: 'bad' }, undefined), readHunterChanges({ ...base, incomplete: true }, undefined),
            readHunterChanges(base, undefined)]
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(results.slice(0, 4).every(result => !!result.error)).toBe(true)
        expect(results[4].value).toEqual(base)
    })
})
