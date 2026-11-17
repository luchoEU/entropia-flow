import { buildLayoutEditingPrompt } from './streamLayoutPrompt'
import { extractVarsFromRenderData, describeVariableTypes, parseAgentResponse, validateFormulaJavaScript } from './streamAgentService'

describe('streamAgentService', () => {
    it('guides new layouts toward explicit returns and preserves legacy outputs', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { name: 'Example', author: '', lastModified: 0, backgroundType: 0 } as any
        // ============================================================================
        // ACT
        // ============================================================================
        const prompt = buildLayoutEditingPrompt(layout, '- input (number)')
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(prompt).toContain('return { total: helper }')
        expect(prompt).toContain('preserve its exposed values')
        expect(prompt).toContain('{{image.name}}')
        expect(prompt).toContain('- input (number)')
        expect(prompt).toContain('"resizeMode": "scale"')
        expect(prompt).toContain('data-stream-action="inventory-session-start"')
        expect(prompt).toContain('without clearing the game log')
        for (const field of ['author', 'roles', 'dependencies', 'description', 'resizeMode']) expect(prompt).toContain(`"${field}"`)
    })
    describe('extractVarsFromRenderData', () => {
        it('should correctly flatten nested data fields into dot-notated variables', () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const commonData = {
                ped: 100,
                nested: {
                    value: 'test',
                    more: {
                        deep: true
                    }
                }
            }
            const layoutData = {
                nested: {
                    other: 42
                },
                unique: 'hello'
            }

            // ============================================================================
            // ACT
            // ============================================================================
            const result = extractVarsFromRenderData(commonData, layoutData)

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result).toContain('ped')
            expect(result).toContain('nested.value')
            expect(result).toContain('nested.more.deep')
            expect(result).toContain('nested.other')
            expect(result).toContain('unique')
            expect(result.length).toBe(5)
        })
    })

    describe('describeVariableTypes', () => {
        it('should describe types and structures of MERGED variables recursively', () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const commonData = {
                global: [{ time: 123456, player: 'Coffee Shop', value: 96 }]
            }
            const layoutData = {
                lootStats: {
                    total: 100,
                    history: ['wait', 'test']
                }
            }

            const varDescMap = {
                global: 'Latest global loot logs',
                lootStats: 'Computed stats object'
            }

            // ============================================================================
            // ACT
            // ============================================================================
            const result = describeVariableTypes(commonData, layoutData, varDescMap)

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result).toContain('- **global** (Array of { time: number, player: string, value: number }) - *Latest global loot logs*')
            expect(result).toContain('- **lootStats** (')
            expect(result).toContain(' - *Computed stats object*')
            expect(result).toContain('total: number')
            expect(result).toContain('history: Array of string')
        })
    })

    describe('parseAgentResponse', () => {
        it('accepts all editable layout information and rejects invalid resize modes', () => {
            // ARRANGE
            const metadata = { explanation: 'Updated', description: 'Goal', author: 'Author', roles: ['hunter'], dependencies: ['inventoryChanges'], resizeMode: 'reflow' }
            // ACT
            const parsed = parseAgentResponse(JSON.stringify(metadata))
            // ASSERT
            expect(parsed).toMatchObject(metadata)
            expect(() => parseAgentResponse(JSON.stringify({ resizeMode: 'stretch' }))).toThrow()
            expect(() => parseAgentResponse(JSON.stringify({ roles: [3] }))).toThrow()
        })
        it('should correctly parse the agent response including the layout description', () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const rawResponse = JSON.stringify({
                explanation: 'Updated layout description and css.',
                formulaJavaScript: 'const a = 1;',
                description: 'A layout optimized for hunting with clean CSS styles.'
            })

            // ============================================================================
            // ACT
            // ============================================================================
            const result = parseAgentResponse(rawResponse)

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result.explanation).toBe('Updated layout description and css.')
            expect(result.formulaJavaScript).toBe('const a = 1;')
            expect(result.description).toBe('A layout optimized for hunting with clean CSS styles.')
        })
    })

    describe('validateFormulaJavaScript', () => {
        it('accepts an explicit layout return object', () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const code = 'const helper = 2; return { total: helper };'
            // ============================================================================
            // ACT
            // ============================================================================
            const validate = () => validateFormulaJavaScript(code)
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(validate).not.toThrow()
        })
        it('should not throw an error for valid JavaScript code', () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const validCode = 'const x = 10; let y = x * 2;'

            // ============================================================================
            // ACT & ASSERT
            // ============================================================================
            expect(() => {
                validateFormulaJavaScript(validCode)
            }).not.toThrow()
        })

        it('should throw an error with details for syntactically invalid JavaScript code', () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const invalidCode = 'const x = ;'

            // ============================================================================
            // ACT & ASSERT
            // ============================================================================
            expect(() => {
                validateFormulaJavaScript(invalidCode)
            }).toThrow('Formula JavaScript syntax error:')
        })
    })
})
