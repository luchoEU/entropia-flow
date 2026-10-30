import { buildCrafterRows, CrafterFilters } from './crafter'
import { ItemData } from '../../../common/state'

const filters: CrafterFilters = { scope: 'all', query: '', favoritesOnly: false, sort: 'name', ascending: true }
const item = (n: string, q: number) => ({ n, q: String(q) } as ItemData)

describe('Crafter search and ownership', () => {
    it('merges catalog and duplicate inventory stacks while preserving limited variants', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const items = [item('Basic Blueprint', 2), item('Basic Blueprint', 3), item('Basic Blueprint (L)', 1), item('Iron', 10)]
        // ============================================================================
        // ACT
        // ============================================================================
        const rows = buildCrafterRows(['Basic Blueprint', 'Other Blueprint'], items, true, [], filters)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows).toEqual([
            { name: 'Basic Blueprint', quantity: 5, owned: true, favorite: false },
            { name: 'Basic Blueprint (L)', quantity: 1, owned: true, favorite: false },
            { name: 'Other Blueprint', quantity: 0, owned: false, favorite: false }
        ])
    })
    it('combines all search tokens, scope, and favorites without treating names as regex', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const names = ['Basic Blueprint (L)', 'Other Blueprint']
        // ============================================================================
        // ACT
        // ============================================================================
        const rows = buildCrafterRows(names, [item(names[0], 1)], true, names, { ...filters, scope: 'mine', favoritesOnly: true, query: ' (l)  BASIC ' })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows.map(row => row.name)).toEqual([names[0]])
    })
    it('distinguishes unavailable inventory from a known empty inventory', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const catalog = ['Basic Blueprint']
        // ============================================================================
        // ACT
        // ============================================================================
        const unknown = buildCrafterRows(catalog, [], false, catalog, filters)
        const empty = buildCrafterRows(catalog, [], true, [], filters)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(unknown[0].owned).toBeUndefined()
        expect(empty[0].owned).toBe(false)
        expect(buildCrafterRows(catalog, [], false, [], { ...filters, scope: 'mine' })).toEqual([])
    })
    it('sorts by quantity with stable names and excludes orphaned favorites', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const items = [item('Z Blueprint', 2), item('A Blueprint', 2), item('B Blueprint', 1)]
        // ============================================================================
        // ACT
        // ============================================================================
        const rows = buildCrafterRows([], items, true, ['Missing Blueprint'], { ...filters, sort: 'quantity', ascending: false })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows.map(row => row.name)).toEqual(['A Blueprint', 'Z Blueprint', 'B Blueprint'])
    })
})
