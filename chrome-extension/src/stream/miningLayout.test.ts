import { executeLayoutJavaScript } from '../background/client/formulaJavaScript'
import { createInitialStreamState } from './defaultLayouts'
import { renderHtmlTemplate } from './template'

describe('Mining layout', () => {
    it('shows an accessible explosion reset in both session states', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.mining']
        const container = document.createElement('div')

        // ============================================================================
        // ACT
        // ============================================================================
        const buttons = [true, false].map(miningValid => {
            container.innerHTML = renderHtmlTemplate(layout.htmlTemplate!, { miningValid })
            return container.querySelector('button.reset')!
        })

        // ============================================================================
        // ASSERT
        // ============================================================================
        for (const button of buttons) {
            expect(button.getAttribute('aria-label')).toBe('Reset session')
            expect(button.getAttribute('data-click')).toBe('flowSetLast')
            expect(button.querySelector('svg.reset-icon circle')).not.toBeNull()
            expect(button.querySelectorAll('svg.reset-icon path')).toHaveLength(2)
        }
    })

    it('shows return, drops, and claims using mining session values', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.mining']
        const context = {
            inventorySessionBoundary: 1, miningSession: { inventoryBaseline: 1, attempts: [
                { id: 'a', startedAt: 1, outcome: 'found', claimIds: ['one', 'two'], lootTT: 8 },
                { id: 'b', startedAt: 2, outcome: 'empty' },
            ] },
            inventorySessionSettings: {}, currentInventory: { snapshotTime: 3 },
            inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: -2 },
            gameLogSummary: { summarySourceAvailable: true, lootTotals: [{ name: 'Lysterium Stone', value: 8, quantity: 1 }] }, gameLogStats: { statsSourceAvailable: true, statistics: { lootStats: { count: 0, history: [] } } },
            accountStatus: { statusMessage: 'Updated' }, overlayAppearance: { logoUrl: 'logo.png' },
        }
        // ============================================================================
        // ACT
        // ============================================================================
        const values = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, context).map(entry => [entry.name, entry.value]))
        const html = renderHtmlTemplate(layout.htmlTemplate!, values)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layout.roles).toEqual(['miner'])
        expect(values).toMatchObject({ miningValid: true, miningDelta: '-2.00', miningReturn: '80.00%', miningDrops: 2, miningClaims: 2 })
        expect(html).toContain('return')
        expect(html).toContain('drops')
        expect(html).toContain('claims')
        expect(html).not.toContain('dpp')
        const container = document.createElement('div')
        container.innerHTML = html
        expect(container.querySelector('.header .delta b')?.textContent).toBe('-2.00 PED')
        expect(Array.from(container.querySelectorAll('.stats > div')).map(element => element.textContent?.trim().replace(/\s+/g, ' '))).toEqual(['return ⓘ80.00%', 'drops2', 'claims2'])
        expect(container.querySelector('.header [data-click="flowSetLast"]')?.getAttribute('aria-label')).toBe('Reset session')
    })

    it('does not estimate values when post-snapshot mining costs are unknown', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.mining']
        const context = { inventorySessionBoundary: 1, miningSession: { inventoryBaseline: 1, attempts: [{ id: 'a', startedAt: 2, outcome: 'empty' }] }, currentInventory: { snapshotTime: 1 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: 0 } }
        // ============================================================================
        // ACT
        // ============================================================================
        const values = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, context).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(values).toMatchObject({ miningValid: true, miningDelta: '0.00', miningPending: true, miningReturn: '—', miningDrops: 1, miningClaims: 0 })
        expect(renderHtmlTemplate(layout.htmlTemplate!, values)).toContain('Last inventory snapshot')
    })
    it('uses selected markup and refuses post-snapshot loot', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.mining']
        const context = { inventorySessionBoundary: 1, miningSession: { inventoryBaseline: 1, attempts: [{ id: 'a', startedAt: 1, outcome: 'found' }] }, inventorySessionSettings: { showMarkup: true }, inventorySettings: { markupSettings: { Ore: { value: '125', unit: '%' } } }, currentInventory: { snapshotTime: 3 }, inventoryChanges: { available: true, incomplete: false, deltaWithMarkup: -2 }, gameLogSummary: { summarySourceAvailable: true, lootTotals: [{ name: 'Ore', value: 8, quantity: 10 }] }, gameLogStats: { statsSourceAvailable: true, statistics: { lootStats: { count: 0, history: [] } } } }
        const calculate = (value: any) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, value).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ACT
        // ============================================================================
        const refreshed = calculate(context)
        const pending = calculate({ ...context, gameLogStats: { statsSourceAvailable: true, statistics: { lootStats: { count: 1, history: [{ time: 4, value: 1 }] } } } })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(refreshed).toMatchObject({ miningValid: true, miningReturn: '83.33%' })
        expect(pending).toMatchObject({ miningValid: true, miningDelta: '-2.00', miningPending: true, miningReturn: '—' })
    })

    it('requires the mining and inventory sessions to share a baseline', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.mining']
        const context = { inventorySessionBoundary: 2, miningSession: { inventoryBaseline: 1, attempts: [] }, currentInventory: { snapshotTime: 3 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: 5 }, gameLogSummary: { summarySourceAvailable: true, lootTotals: [] }, gameLogStats: { statsSourceAvailable: true, statistics: { lootStats: { count: 0, history: [] } } } }
        // ============================================================================
        // ACT
        // ============================================================================
        const values = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, context).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(values).toMatchObject({ miningValid: false, miningReturn: '—', miningDrops: '—', miningClaims: '—', miningError: 'Reset the session to begin tracking.' })
    })

    it('shows unavailable counts when tracking storage fails', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.mining']
        const context = { miningSession: { attempts: [], error: 'Mining tracking unavailable' } }
        // ============================================================================
        // ACT
        // ============================================================================
        const values = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, context).map(entry => [entry.name, entry.value]))
        const incomplete = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { miningSession: { incomplete: true, attempts: [{ id: 'one', startedAt: 1, outcome: 'found' }] } }).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(values).toMatchObject({ miningDrops: '—', miningClaims: '—', miningError: 'Mining tracking unavailable' })
        expect(incomplete).toMatchObject({ miningDrops: '—', miningClaims: '—', miningError: 'Reset the session to begin tracking.' })
    })

    it('does not assume missing loot history is older than the inventory snapshot', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.mining']
        const context = { inventorySessionBoundary: 1, miningSession: { inventoryBaseline: 1, attempts: [] }, currentInventory: { snapshotTime: 3 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: -2 }, gameLogSummary: { summarySourceAvailable: true, lootTotals: [{ name: 'Ore', value: 8, quantity: 1 }] }, gameLogStats: { statsSourceAvailable: true, statistics: { lootStats: { count: 1, history: [] } } } }
        // ============================================================================
        // ACT
        // ============================================================================
        const values = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, context).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(values).toMatchObject({ miningValid: true, miningDelta: '-2.00', miningPending: true, miningReturn: '—', miningDrops: 0, miningClaims: 0 })
    })

})
