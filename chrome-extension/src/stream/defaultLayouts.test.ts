import { createInitialStreamState, resetLegacyDefinitions } from './defaultLayouts'
import { exportToSavedLayout, savedToExportLayout, savedToRenderLayout, removeLegacyLayoutSpecifications } from './data.convert'
import { renderHtmlTemplate } from './template'
import { executeLayoutJavaScript } from '../background/client/formulaJavaScript'
import { Validator } from 'jsonschema'
import schema from './stream-export-layout.schema.json'

describe('default stream layouts', () => {
    it('includes the layout author in the client render payload', () => {
        // ARRANGE
        const layout = { name: 'Custom', author: 'Player', lastModified: 1 }
        // ACT
        const rendered = savedToRenderLayout(layout)
        // ASSERT
        expect(rendered).toMatchObject({ name: 'Custom', author: 'Player' })
    })

    it('defaults legacy definitions to Scale and preserves Reflow through export and import', () => {
        // ARRANGE
        const legacy = { name: 'Old', author: '', lastModified: 0 }
        const reflow = { ...legacy, resizeMode: 'reflow' as const }
        // ACT
        const oldExport = savedToExportLayout(legacy)
        const roundTrip = exportToSavedLayout(savedToExportLayout(reflow))
        // ASSERT
        expect(oldExport.resizeMode).toBe('scale')
        expect(roundTrip.resizeMode).toBe('reflow')
    })
    it('round-trips a minimal definition and its role flags through the import schema', () => {
        // ARRANGE
        const layout = { name: 'Minimal', author: 'Author', lastModified: 1, readonly: true, stared: true } as any
        // ACT
        const exported = JSON.parse(JSON.stringify(savedToExportLayout(layout, ['hunter'])))
        const validation = new Validator().validate(exported, schema)
        const imported = exportToSavedLayout(exported)
        // ASSERT
        expect(validation.valid).toBe(true)
        expect(exported.favoriteRoles).toEqual(['hunter'])
        expect(exported).not.toHaveProperty('state')
        expect(exported).not.toHaveProperty('backgroundType')
        expect(exported).not.toHaveProperty('parameters')
        expect(imported).toMatchObject({ readonly: true, stared: true, name: 'Minimal' })
    })
    it('creates the same built-in layouts for a fresh runtime', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const expected = ['entropiaflow.default', 'entropiaflow.hunt', 'entropiaflow.hunter-items', 'entropiaflow.trader-auction', 'entropiaflow.loot', 'entropiaflow.globals', 'entropiaflow.skills', 'entropiaflow.inventory', 'entropiaflow.variables', 'entropiaflow.refined', 'entropiaflow.history']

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

    it('resets legacy custom layouts once while preserving unrelated data', () => {
        // ARRANGE
        const old: any = createInitialStreamState()
        delete old.definitionVersion
        old.layouts.custom = { name: 'Custom', state: { count: 2 } }
        old.trashLayouts.deleted = { name: 'Deleted' }
        old.layoutEditing = { custom: { undo: [{ name: 'old' }], redo: [], conversation: [{ role: 'user', text: 'old' }] } }
        old.overlayInstances = { custom: { definitionId: 'custom', state: { count: 2 }, backgroundType: 1 } }
        old.modules = [{ id: 'personal', name: 'Personal', source: '', dependencies: [] }]
        old.unrelated = { value: 42 }
        // ACT
        const reset = resetLegacyDefinitions(old)
        reset.layouts.newCustom = { name: 'New' } as any
        const repeated = resetLegacyDefinitions(reset)
        // ASSERT
        expect(reset.layouts.custom).toBeUndefined()
        expect(reset.trashLayouts).toEqual({})
        expect(reset.layoutEditing).toEqual({})
        expect(reset.overlayInstances).toEqual({})
        expect(reset.modules).toEqual(old.modules)
        expect((reset as any).unrelated).toEqual({ value: 42 })
        expect(repeated.layouts.newCustom.name).toBe('New')
    })

    it('removes legacy specifications from exported and imported layouts', () => {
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
        expect(imported).not.toHaveProperty('specification')
    })

    it('removes legacy text from extension history without changing unrelated fields', () => {
        // ARRANGE
        const histories = { custom: { past: [{ name: 'Before', specification: 'old' }], future: [{ name: 'After', specification: 'next' }], conversation: [{ specification: 'unrelated' }] } }
        // ACT
        const changed = removeLegacyLayoutSpecifications({ layoutEditing: histories })
        const repeated = removeLegacyLayoutSpecifications({ layoutEditing: histories })
        // ASSERT
        expect(changed).toBe(true)
        expect(repeated).toBe(false)
        expect(histories.custom.past[0]).toEqual({ name: 'Before' })
        expect(histories.custom.future[0]).toEqual({ name: 'After' })
        expect(histories.custom.conversation[0].specification).toBe('unrelated')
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

    it('does not share mutable definition data between installations', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const first = createInitialStreamState()
        const second = createInitialStreamState()

        // ============================================================================
        // ACT
        // ============================================================================
        const firstWithRoles = Object.values(first.layouts).find(layout => layout.roles?.length)!
        const secondWithRoles = second.layouts[Object.keys(first.layouts).find(id => first.layouts[id] === firstWithRoles)!]
        firstWithRoles.roles!.push('standalone-test')

        // ============================================================================
        // ASSERT
        // ============================================================================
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
