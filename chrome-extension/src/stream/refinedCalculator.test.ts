import { calculateRefined, captureRefinedCalculatorFocus, fitRefinedCalculatorViewport, restoreRefinedCalculatorFocus, setupRefinedCalculator } from './refinedCalculator'
import { createInitialStreamState } from './defaultLayouts'
import { renderHtmlTemplate } from './template'

describe('refined calculator', () => {
    it.each(['[data-refined-value="Mind Essence"]', '[data-refined-input="Force Nexus"]'])('preserves the focused edit and selection through a redraw: %s', selector => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        localStorage.clear()
        const root = document.createElement('div')
        document.body.appendChild(root)
        const html = createInitialStreamState().layouts['entropiaflow.refined'].htmlTemplate!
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
        const layout = createInitialStreamState().layouts['entropiaflow.refined']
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
        const layout = createInitialStreamState().layouts['entropiaflow.refined']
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
