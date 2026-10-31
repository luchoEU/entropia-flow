import { setupLayoutSearch } from './layoutSearch'

describe('layout search', () => {
    it('filters rows and reapplies the query after redraw', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = document.createElement('div')
        root.innerHTML = '<div data-search-scope><input data-search-input><table><tbody><tr data-search-row><td>Iron</td><td>Storage</td></tr><tr data-search-row><td>Oil</td><td>Carried</td></tr></tbody></table></div>'
        setupLayoutSearch(root)
        const input = root.querySelector('input')!
        const rows = root.querySelectorAll('tr')

        // ============================================================================
        // ACT
        // ============================================================================
        input.value = ' STORAGE '
        input.dispatchEvent(new Event('input'))
        rows[1].hidden = false
        setupLayoutSearch(root)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows[0].hidden).toBe(false)
        expect(rows[1].hidden).toBe(true)
        expect(input.value).toBe(' STORAGE ')
        input.value = ''
        input.dispatchEvent(new Event('input'))
        expect(rows[1].hidden).toBe(false)
    })
})
