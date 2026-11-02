import { createInitialStreamState } from './defaultLayouts'
import { exportToSavedLayout, savedToExportLayout } from './data.convert'
import { renderHtmlTemplate } from './template'
import { executeLayoutJavaScript } from '../background/client/formulaJavaScript'

describe('default stream layouts', () => {
    it('creates the same built-in layouts for a fresh runtime', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const expected = ['entropiaflow.default', 'entropiaflow.hunt', 'entropiaflow.loot', 'entropiaflow.globals', 'entropiaflow.skills', 'entropiaflow.inventory', 'entropiaflow.variables', 'entropiaflow.refined', 'entropiaflow.history']

        // ============================================================================
        // ACT
        // ============================================================================
        const state = createInitialStreamState()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(Object.keys(state.layouts)).toEqual(expected)
        expect(state.view).toEqual([])
        expect(Object.values(state.layouts).every(layout => layout.readonly)).toBe(true)
    })

    it('omits legacy specifications from exports while retaining imported legacy data', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { ...createInitialStreamState().layouts['entropiaflow.default'], specification: '<h1>Legacy</h1>' }
        // ============================================================================
        // ACT
        // ============================================================================
        const exported = savedToExportLayout(layout)
        const imported = exportToSavedLayout({ ...exported, specification: layout.specification } as typeof exported)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(exported).not.toHaveProperty('specification')
        expect(imported.specification).toBe(layout.specification)
    })

    it('shows loot and cycle amounts in the hunting return tooltip', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.hunt']
        const data = { return_: '105.00%', loot_: '10.50', decay_: '10.00' }

        // ============================================================================
        // ACT
        // ============================================================================
        const container = document.createElement('div')
        container.innerHTML = renderHtmlTemplate(layout.htmlTemplate!, data)
        const control = container.querySelector('.return-container')

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(control?.getAttribute('title')).toBe('Loot: 10.50 PED / Cycle: 10.00 PED')
        expect(control?.querySelector('.return-hint')?.textContent).toBe('ⓘ')
        expect(control?.textContent).toContain('105.00%')
    })

    it('prepares every inventory row for the overlay', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.inventory']
        const items = [
            { name: 'Iron', container: 'Storage', quantity: 12, value: 1.2 },
            { name: 'Oil', container: 'Carried', quantity: 3, value: 0.05 },
        ]

        // ============================================================================
        // ACT
        // ============================================================================
        const result = executeLayoutJavaScript(layout.formulaJavaScript!, { items })
        const empty = executeLayoutJavaScript(layout.formulaJavaScript!, {})

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.find(variable => variable.name === 'inventoryRows')?.value).toEqual([
            { name: 'Iron', container: 'Storage', quantity: 12, value: '1.20' },
            { name: 'Oil', container: 'Carried', quantity: 3, value: '0.05' },
        ])
        expect(empty.find(variable => variable.name === 'inventoryRows')?.value).toEqual([])
    })

    it('does not share mutable layout state between installations', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const first = createInitialStreamState()
        const second = createInitialStreamState()
        const firstLayout = first.layouts['entropiaflow.globals']
        const secondLayout = second.layouts['entropiaflow.globals']

        // ============================================================================
        // ACT
        // ============================================================================
        firstLayout.state!.standaloneTest = 'changed'
        const firstWithRoles = Object.values(first.layouts).find(layout => layout.roles?.length)!
        const secondWithRoles = second.layouts[Object.keys(first.layouts).find(id => first.layouts[id] === firstWithRoles)!]
        firstWithRoles.roles!.push('standalone-test')

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(secondLayout.state?.standaloneTest).toBeUndefined()
        expect(secondWithRoles.roles).not.toContain('standalone-test')
    })
    it('returns the bundled calculated values explicitly and retains conditional Hunting exports', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layouts = createInitialStreamState().layouts
        const empty = { history: [] }
        const hunt = { inventoryTime: 1, inventoryChanges: { available: true, incomplete: false, huntingDeltaNoMarkup: 5, huntingDeltaWithMarkup: 6 }, inventorySessionSettings: { showMarkup: false }, loot: [], damageInflicted: empty, targetDodgedAttack: empty, targetEvadedAttack: empty, lootStats: empty, killsStats: { history: [{ time: 10 }, { time: 1 }] }, baseDPP: '2.8', fixedDPP: '' }
        const cases: [string, any, string[]][] = [
            ['hunt', hunt, ['huntingAvailable', 'huntingDelta', 'dpp', 'dps', 'lastKillLoot_', 'lastKillDmg', 'prevKillTime']],
            ['globals', { global: [], raw: [] }, ['isAll', 'isMine', 'isPinned', 'list', 'filtered']],
            ['history', {}, ['historyView']],
            ['inventory', {}, ['inventoryRows']],
            ['loot', { lootMode: 'solo', lootView: 'list', loot: [], kills: [], team: {} }, ['isSolo', 'isSoloList', 'total', 'soloTree', 'teamTable']],
            ['skills', { skill: [] }, ['currentSortKey', 'sortedSkills', 'totalRow', 'sortIconName']],
        ]
        // ============================================================================
        // ACT / ASSERT
        // ============================================================================
        for (const [id, context, expected] of cases) {
            const source = layouts[`entropiaflow.${id}`].formulaJavaScript!
            expect(source).toMatch(/return __layoutValues;\s*$/)
            const result = Object.fromEntries(executeLayoutJavaScript(source, context).map(item => [item.name, item.value]))
            expect(Object.keys(result)).toEqual(expect.arrayContaining(expected))
            expect(result).not.toHaveProperty('pad')
            expect(result).not.toHaveProperty('on')
            expect(result).not.toHaveProperty('__layoutValues')
        }
        const noKill = Object.fromEntries(executeLayoutJavaScript(layouts['entropiaflow.hunt'].formulaJavaScript!, { ...hunt, killsStats: empty }).map(item => [item.name, item.value]))
        expect(noKill).not.toHaveProperty('lastKillLoot_')
        expect(noKill).not.toHaveProperty('prevKillTime')
        expect(noKill.dps).toBe('0.0')
    })

})
