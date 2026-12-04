import { calculateRefined, captureRefinedCalculatorFocus, fitRefinedCalculatorViewport, restoreRefinedCalculatorFocus, setupRefinedCalculator } from './refinedCalculator'
import { createInitialStreamState } from './defaultLayouts'
import { renderHtmlTemplate } from './template'
import legacyRefined from './fixtures/refined-legacy.fixture.json'
import { executeLayoutJavaScript } from '../background/client/formulaJavaScript'
import { bindLayoutClick } from './layoutClick'
import { captureLayoutSearch, restoreLayoutSearch } from './layoutSearch'

describe('refined calculator', () => {
    it.each([
        ['Mind Essence', 'refinedForceNexus', 'Force Nexus', '105', '120'],
        ['Mind Essence', 'refinedVibrantSweat', 'Vibrant Sweat', '2', '120'],
        ['Mind Essence', 'refinedMind', 'Mind Essence', '130', '120'],
        ['Light Mind Essence', 'refinedForceNexus', 'Force Nexus', '105', '49'],
        ['Light Mind Essence', 'refinedDilutedSweat', 'Diluted Sweat', '105', '49'],
        ['Light Mind Essence', 'refinedLight', 'Light Mind Essence', '130', '49'],
        ['Nutrio Bar', 'refinedSweetstuff', 'Sweetstuff', '120', '49'],
        ['Nutrio Bar', 'refinedFruit', 'Fruit', '7', '49'],
        ['Nutrio Bar', 'refinedNutrio', 'Nutrio Bar', '160', '49'],
    ])('calculates %s using the current %s draft', (recipe, key, name, draft, value) => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.refined']
        const inventoryMarkups = {
            'Force Nexus': { value: '101', unit: '%', kValue: 10 }, 'Vibrant Sweat': { value: '1.6', unit: '/k', kValue: .01 },
            'Diluted Sweat': { value: '101', unit: '%', kValue: 10 }, Sweetstuff: { value: '110', unit: '%', kValue: 10 }, Fruit: { value: '6', unit: '/k', kValue: .01 },
            'Mind Essence': { value: '120', unit: '%', kValue: .1 }, 'Light Mind Essence': { value: '110', unit: '%', kValue: .1 }, 'Nutrio Bar': { value: '150', unit: '%', kValue: 10 },
        }
        const expectedMarkups = { ...Object.fromEntries(Object.entries(inventoryMarkups).map(([item, markup]) => [item, markup.value])), [name]: draft }
        // ============================================================================
        // ACT
        // ============================================================================
        const variables = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { inventorySettings: { markupSettings: inventoryMarkups }, refinedMaterial: recipe, [key]: draft }).map(item => [item.name, item.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(variables.refinedResult).toEqual(calculateRefined(recipe, expectedMarkups, value))
    })

    it.each([['Mind Essence', 'refinedValueMind'], ['Light Mind Essence', 'refinedValueLight'], ['Nutrio Bar', 'refinedValueNutrio']])('updates %s results while editing the value', (recipe, key) => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.refined']
        const inventoryMarkups = {
            'Force Nexus': { value: '101', unit: '%', kValue: 10 }, 'Vibrant Sweat': { value: '1.6', unit: '/k', kValue: .01 },
            'Diluted Sweat': { value: '101', unit: '%', kValue: 10 }, Sweetstuff: { value: '110', unit: '%', kValue: 10 }, Fruit: { value: '6', unit: '/k', kValue: .01 },
            'Mind Essence': { value: '120', unit: '%', kValue: .1 }, 'Light Mind Essence': { value: '110', unit: '%', kValue: .1 }, 'Nutrio Bar': { value: '150', unit: '%', kValue: 10 },
        }
        const markups = Object.fromEntries(Object.entries(inventoryMarkups).map(([name, item]) => [name, item.value]))
        // ============================================================================
        // ACT
        // ============================================================================
        const results = ['8', '80'].map(value => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { inventorySettings: { markupSettings: inventoryMarkups }, refinedMaterial: recipe, [key]: value }).map(item => [item.name, item.value])).refinedResult)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(results).toEqual(['8', '80'].map(value => calculateRefined(recipe, markups, value)))
    })

    it('dismisses errors independently and shows later errors', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.refined']
        const roots = [document.createElement('div'), document.createElement('div')]
        const dispatch = jest.fn()
        const render = (root: HTMLElement, error: string) => {
            root.innerHTML = renderHtmlTemplate(layout.htmlTemplate!, { refinedError: error })
            bindLayoutClick(root, dispatch)
        }
        roots.forEach(root => render(root, 'Save failed'))
        const button = roots[0].querySelector<HTMLButtonElement>('[aria-label="Dismiss error"]')!
        // ============================================================================
        // ACT
        // ============================================================================
        button.click()
        render(roots[0], 'Save failed')
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(roots[0].querySelector<HTMLElement>('[data-dismissible-error]')!.hidden).toBe(true)
        expect(roots[1].querySelector<HTMLElement>('[data-dismissible-error]')!.hidden).toBe(false)
        expect(dispatch).toHaveBeenCalledWith('set-input:' + JSON.stringify({ key: 'streamActionError', value: '' }))
        render(roots[0], '')
        render(roots[0], 'Save failed')
        expect(roots[0].querySelector<HTMLElement>('[data-dismissible-error]')!.hidden).toBe(false)
    })

    it('validates the markup draft while editing', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.refined']
        const inventoryMarkups = { 'Force Nexus': { value: '101', unit: '%', kValue: 10 }, 'Vibrant Sweat': { value: '1.6', unit: '/k', kValue: .01 }, 'Mind Essence': { value: '120', unit: '%', kValue: .1 } }
        // ============================================================================
        // ACT
        // ============================================================================
        const variables = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { inventorySettings: { markupSettings: inventoryMarkups }, refinedForceNexus: '' }).map(item => [item.name, item.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(variables.refinedResult).toMatchObject({ amount: '—', profit: '—' })
        expect(variables.refinedError).toContain('Enter finite numbers')
    })

    it('calculates and renders the built-in layout from its editable definition', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.refined']
        const inventoryMarkups = { 'Force Nexus': { value: '101', unit: '%', kValue: 10 }, 'Vibrant Sweat': { value: '1.6', unit: '/k', kValue: .01 }, 'Mind Essence': { value: '120', unit: '%', kValue: .1 } }
        // ============================================================================
        // ACT
        // ============================================================================
        const variables = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { inventorySettings: { markupSettings: inventoryMarkups } }).map(item => [item.name, item.value]))
        const html = renderHtmlTemplate(layout.htmlTemplate!, variables)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(variables.refinedResult).toMatchObject({ amount: '999959', profit: '0.14', cost: '118.38%' })
        expect(html).toContain('999959')
        expect(html).toContain('data-state-input')
        expect(html).not.toContain('data-refined-calculator')
    })

    it.each([
        ['Mind Essence', '120'], ['Light Mind Essence', '49'], ['Nutrio Bar', '49'],
    ])('matches the existing calculator for %s', (recipe, value) => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.refined']
        const inventoryMarkups = {
            'Force Nexus': { value: '101', unit: '%', kValue: 10 }, 'Vibrant Sweat': { value: '1.6', unit: '/k', kValue: .01 },
            'Diluted Sweat': { value: '101', unit: '%', kValue: 10 }, Sweetstuff: { value: '110', unit: '%', kValue: 10 }, Fruit: { value: '6', unit: '/k', kValue: .01 },
            'Mind Essence': { value: '120', unit: '%', kValue: .1 }, 'Light Mind Essence': { value: '110', unit: '%', kValue: .1 }, 'Nutrio Bar': { value: '150', unit: '%', kValue: 10 },
        }
        const markups = Object.fromEntries(Object.entries(inventoryMarkups).map(([name, item]) => [name, item.value]))
        // ============================================================================
        // ACT
        // ============================================================================
        const variables = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { inventorySettings: { markupSettings: inventoryMarkups }, refinedMaterial: recipe }).map(item => [item.name, item.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(variables.refinedResult).toEqual(calculateRefined(recipe, markups, value))
        expect(variables.refinedTitle).toBe(recipe)
    })

    it('reports unavailable data and keeps an unsaved markup draft visible', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.refined']
        // ============================================================================
        // ACT
        // ============================================================================
        const variables = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { inventorySettings: { markupSettings: {} }, refinedForceNexus: '102', streamActionError: 'Save failed' }).map(item => [item.name, item.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(variables.refinedResult).toMatchObject({ amount: '—', profit: '—' })
        expect(variables.refinedError).toBe('Save failed')
        expect(variables.refinedFields).toContainEqual(expect.objectContaining({ name: 'Force Nexus', value: '102', available: false }))
    })

    it('renders independent material, input and error state for editable copies', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const source = createInitialStreamState().layouts['entropiaflow.refined']
        const copy = { ...source, name: 'My calculator', readonly: false }
        const inventoryMarkups = { 'Force Nexus': { value: '101', unit: '%', kValue: 10 }, 'Vibrant Sweat': { value: '1.6', unit: '/k', kValue: .01 }, 'Mind Essence': { value: '120', unit: '%', kValue: .1 } }
        const calculate = (state: Record<string, string>) => Object.fromEntries(executeLayoutJavaScript(copy.formulaJavaScript!, { inventorySettings: { markupSettings: inventoryMarkups }, ...state }).map(item => [item.name, item.value]))
        // ============================================================================
        // ACT
        // ============================================================================
        const first = calculate({ refinedValueMind: '80', refinedForceNexus: '105', streamActionError: 'Save failed' })
        const second = calculate({ refinedValueMind: '120' })
        const html = renderHtmlTemplate(copy.htmlTemplate!, first)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first.refinedResult).not.toEqual(second.refinedResult)
        expect(first.refinedFields).toContainEqual(expect.objectContaining({ name: 'Force Nexus', value: '105' }))
        expect(second.refinedFields).toContainEqual(expect.objectContaining({ name: 'Force Nexus', value: '101' }))
        expect(calculate({ refinedForceNexus: null as any }).refinedFields).toContainEqual(expect.objectContaining({ name: 'Force Nexus', value: '101' }))
        expect(html).toContain('Save failed')
        expect(html).toContain('data-stream-change-action="refined-markup"')
        expect(html).toContain('data-state-input="refinedForceNexus"')
    })

    it('uses general input and markup actions from the authored template', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.refined']
        const inventoryMarkups = { 'Force Nexus': { value: '101', unit: '%', kValue: 10 }, 'Vibrant Sweat': { value: '1.6', unit: '/k', kValue: .01 }, 'Mind Essence': { value: '120', unit: '%', kValue: .1 } }
        const data = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { inventorySettings: { markupSettings: inventoryMarkups } }).map(item => [item.name, item.value]))
        const root = document.createElement('div')
        root.innerHTML = renderHtmlTemplate(layout.htmlTemplate!, data)
        const dispatch = jest.fn(), action = jest.fn()
        bindLayoutClick(root, dispatch, action)
        const input = root.querySelector<HTMLInputElement>('[data-state-input="refinedForceNexus"]')!
        // ============================================================================
        // ACT
        // ============================================================================
        input.value = '105'
        input.dispatchEvent(new Event('input', { bubbles: true }))
        input.dispatchEvent(new Event('change', { bubbles: true }))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(dispatch).toHaveBeenCalledWith('set-input:' + JSON.stringify({ key: 'refinedForceNexus', value: '105' }))
        expect(action).toHaveBeenCalledWith({ type: 'refined-markup', name: 'Force Nexus', value: '105', unit: '%' }, { valueState: 'refinedForceNexus', clearState: 'refinedForceNexus' })
    })

    it.each(['refinedForceNexus', 'refinedValueMind'])('retains the focused %s edit through a live update', key => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.refined']
        const inventoryMarkups = { 'Force Nexus': { value: '101', unit: '%', kValue: 10 }, 'Vibrant Sweat': { value: '1.6', unit: '/k', kValue: .01 }, 'Mind Essence': { value: '120', unit: '%', kValue: .1 } }
        const template = (data: any) => renderHtmlTemplate(layout.htmlTemplate!, Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, data).map(item => [item.name, item.value])))
        const root = document.createElement('div')
        document.body.append(root)
        root.innerHTML = template({ inventorySettings: { markupSettings: inventoryMarkups } })
        const input = root.querySelector<HTMLInputElement>(`[data-state-input="${key}"]`)!
        input.focus(); input.value = '12345'; input.setSelectionRange(1, 3, 'backward')
        // ============================================================================
        // ACT
        // ============================================================================
        const saved = captureLayoutSearch(root)
        root.innerHTML = template({ inventorySettings: { markupSettings: { ...inventoryMarkups, 'Mind Essence': { value: '130', unit: '%', kValue: .1 } } } })
        restoreLayoutSearch(root, saved)
        const restored = root.querySelector<HTMLInputElement>(`[data-state-input="${key}"]`)!
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(document.activeElement).toBe(restored)
        expect([restored.value, restored.selectionStart, restored.selectionEnd, restored.selectionDirection]).toEqual(['12345', 1, 3, 'backward'])
        root.remove()
    })
    it.each(['[data-refined-value="Mind Essence"]', '[data-refined-input="Force Nexus"]'])('preserves the focused edit and selection through a redraw: %s', selector => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        localStorage.clear()
        const root = document.createElement('div')
        document.body.appendChild(root)
        const html = legacyRefined.htmlTemplate
        const backend = { 'Force Nexus': { value: '101', unit: '%', kValue: 10 }, 'Vibrant Sweat': { value: '1.6', unit: '/k', kValue: .01 }, 'Mind Essence': { value: '120', unit: '%', kValue: .1 } }
        root.innerHTML = renderHtmlTemplate(html, {})
        setupRefinedCalculator(root, 'focus-test', backend, async () => {})
        const input = root.querySelector<HTMLInputElement>(selector)!
        input.focus()
        input.value = '12345'
        input.dispatchEvent(new Event('input'))
        input.setSelectionRange(1, 3, 'backward')

        // ============================================================================
        // ACT
        // ============================================================================
        const saved = captureRefinedCalculatorFocus(root)
        root.innerHTML = renderHtmlTemplate(html, {})
        setupRefinedCalculator(root, 'focus-test', backend, async () => {})
        restoreRefinedCalculatorFocus(root, saved)

        // ============================================================================
        // ASSERT
        // ============================================================================
        const restored = root.querySelector<HTMLInputElement>(selector)!
        expect(document.activeElement).toBe(restored)
        expect([restored.value, restored.selectionStart, restored.selectionEnd, restored.selectionDirection]).toEqual(['12345', 1, 3, 'backward'])
        root.remove()
    })

    it('does not steal focus from another control or restore to a different calculator field', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = document.createElement('div')
        root.innerHTML = '<div data-refined-calculator><section data-refined-section="Mind Essence"><input data-refined-value="Mind Essence"></section></div>'
        const other = document.createElement('button')
        document.body.append(root, other)
        root.querySelector('input')!.focus()
        const saved = captureRefinedCalculatorFocus(root)

        // ============================================================================
        // ACT
        // ============================================================================
        root.innerHTML = '<div data-refined-calculator><section data-refined-section="Mind Essence"><input data-refined-value="Mind Essence"></section></div>'
        other.focus()
        restoreRefinedCalculatorFocus(root, saved)
        const activeAfterFocusChange = document.activeElement
        other.blur()
        root.querySelector('input')!.dataset.refinedValue = 'Nutrio Bar'
        restoreRefinedCalculatorFocus(root, saved)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(activeAfterFocusChange).toBe(other)
        expect(document.activeElement).toBe(document.body)
        root.remove()
        other.remove()
    })

    it('reproduces the former viewport-relative shrink on repeated automatic sizing', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const measureOldLayout = (viewport: number) => Math.round(Math.min(viewport * .95, 440))
        // ============================================================================
        // ACT
        // ============================================================================
        const first = measureOldLayout(440)
        const second = measureOldLayout(first)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([first, second]).toEqual([418, 397])
    })

    it('uses an intrinsic width independent of the current window viewport', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const css = createInitialStreamState().layouts['entropiaflow.refined'].cssTemplate!
        const rules = [...css.matchAll(/\.refined-calculator\s*\{([^}]*)\}/g)]
        const widths = rules.flatMap(rule => [...rule[1].matchAll(/(?:^|;)\s*width\s*:\s*([^;]+)/g)].map(match => match[1].trim()))
        // ============================================================================
        // ACT
        // ============================================================================
        const width = widths[widths.length - 1]
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(width).toMatch(/^\d+px$/)
    })

    it('makes a manually narrowed calculator scrollable without affecting other layouts', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const calculator = document.createElement('div')
        calculator.innerHTML = '<div data-refined-calculator></div>'
        const other = document.createElement('div')
        // ============================================================================
        // ACT
        // ============================================================================
        fitRefinedCalculatorViewport(calculator, { width: 260, height: 180 })
        fitRefinedCalculatorViewport(other, { width: 260, height: 180 })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([calculator.style.width, calculator.style.height, calculator.style.overflow]).toEqual(['260px', '180px', 'auto'])
        expect(other.style.width).toBe('')
    })

    it('calculates default results including negative profit', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const markups = { 'Mind Essence': '120', 'Light Mind Essence': '110', 'Nutrio Bar': '150', 'Force Nexus': '101', 'Vibrant Sweat': '1.6', 'Diluted Sweat': '101', Sweetstuff: '110', Fruit: '6' }
        // ============================================================================
        // ACT
        // ============================================================================
        const results = [calculateRefined('Mind Essence', markups, '120'), calculateRefined('Light Mind Essence', markups, '49'), calculateRefined('Nutrio Bar', markups, '49')]
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(results.map(result => [result?.amount, result?.opening, result?.profit, result?.cost])).toEqual([['999959', '120', '0.14', '118.38%'], ['445435', '47', '2.96', '101.75%'], ['3267', '58', '-8.27', '171.33%']])
        expect(calculateRefined('Mind Essence', markups, '')).toBeNull()
        expect(calculateRefined('Mind Essence', { ...markups, 'Force Nexus': 'invalid' }, '120')).toBeNull()
    })
    it('selects a material and reads backend markup without saving local copies', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        localStorage.clear()
        const layout = legacyRefined
        const root = document.createElement('div')
        root.innerHTML = renderHtmlTemplate(layout.htmlTemplate!, {})
        const backend = { 'Force Nexus': { value: '101', unit: '%', kValue: 10 }, 'Vibrant Sweat': { value: '1.6', unit: '/k', kValue: .01 }, 'Mind Essence': { value: '120', unit: '%', kValue: .1 } }
        setupRefinedCalculator(root, 'test', backend)
        // ============================================================================
        // ACT
        // ============================================================================
        root.querySelector<HTMLButtonElement>('[data-refined-select="Nutrio Bar"]')!.click()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(root.querySelector('[data-refined-select="Nutrio Bar"]')?.getAttribute('aria-pressed')).toBe('true')
        expect(root.querySelector<HTMLElement>('[data-refined-section="Mind Essence"]')?.hidden).toBe(true)
        expect(root.querySelector('[data-refined-section="Nutrio Bar"] [data-refined-error]')?.textContent).toContain('unavailable')
        expect(localStorage.getItem('entropiaflow.refinedCalculator.test')).not.toContain('markups')
    })
    it('waits for the backend and shows a failed save without changing results', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = legacyRefined
        const root = document.createElement('div')
        root.innerHTML = renderHtmlTemplate(layout.htmlTemplate!, {})
        const backend = { 'Force Nexus': { value: '101', unit: '%', kValue: 10 }, 'Vibrant Sweat': { value: '1.6', unit: '/k', kValue: .01 }, 'Mind Essence': { value: '120', unit: '%', kValue: .1 } }
        let rejectSave!: (error: Error) => void
        const save = jest.fn(() => new Promise<void>((_resolve, reject) => { rejectSave = reject }))
        setupRefinedCalculator(root, 'failure-test', backend, save)
        const input = root.querySelector<HTMLInputElement>('[data-refined-input="Force Nexus"]')!
        const result = root.querySelector('[data-refined-result="profit"]')!.textContent
        // ============================================================================
        // ACT
        // ============================================================================
        input.value = '111'
        input.dispatchEvent(new Event('change'))
        const disabledWhileSaving = input.disabled
        rejectSave(new Error('storage failure'))
        await Promise.resolve()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(save).toHaveBeenCalledWith('Force Nexus', '111', '%')
        expect(disabledWhileSaving).toBe(true)
        expect(input.value).toBe('101')
        expect(root.querySelector('[data-refined-result="profit"]')!.textContent).toBe(result)
        expect(root.querySelector('[data-refined-error]')!.textContent).toContain('storage failure')
    })

})
