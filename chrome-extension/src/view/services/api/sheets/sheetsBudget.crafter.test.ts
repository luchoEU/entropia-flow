import { BudgetSheet } from './sheetsBudget'

function fixture() {
    const cells = new Map<string, any>()
    const getCell = (row: number, col: number) => {
        const key = `${row}:${col}`
        if (!cells.has(key)) cells.set(key, { value: null, a1Column: String.fromCharCode(65 + col) })
        return cells.get(key)
    }
    getCell(0, 4).value = 'PED'; getCell(0, 5).value = 'Iron'
    const sheet = { rowCount: 10, columnCount: 6, getCell, resize: jest.fn(async ({ rowCount, columnCount }) => { sheet.rowCount = rowCount; sheet.columnCount = columnCount }), loadCells: jest.fn(async () => {}), saveUpdatedCells: jest.fn(async () => {}) }
    const budget = new BudgetSheet(() => {})
    ;(budget as any).sheet = sheet; (budget as any).row = 7
    return { sheet, budget }
}

it('records a stable entry once even after the caller retries it', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { budget, sheet } = fixture()
    const add = jest.spyOn(budget, 'addLine').mockImplementation(async data => { sheet.getCell(7, 3).value = data.reason })
    const entry = { date: 123, reason: 'Session', materials: [{ name: 'Iron', quantity: -2 }] }
    // ============================================================================
    // ACT
    // ============================================================================
    await budget.addLineOnce('stable-id', entry)
    await budget.addLineOnce('stable-id', entry)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(add).toHaveBeenCalledTimes(1)
    expect(sheet.getCell(7, 3).value).toBe('Session [flow:stable-id]')
})

it('adds new output/byproduct columns with supplied unit values and extends total formulas', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { budget, sheet } = fixture()
    jest.spyOn(budget, 'addLine').mockResolvedValue(undefined)
    // ============================================================================
    // ACT
    // ============================================================================
    await budget.addLineOnce('output', { date: 123, reason: 'Output', materials: [{ name: 'Oil', quantity: 10 }] }, [{ name: 'Oil', unitValue: .02, markup: 1.2 }])
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(sheet.getCell(0, 6).value).toBe('Oil')
    expect(sheet.getCell(1, 6).value).toBe(.02)
    expect(sheet.getCell(2, 6).value).toBe(1.2)
    expect(sheet.getCell(5, 1).formula).toBe('=SUM(E6:G6)')
})

it('rejects a new material without a unit value before changing the sheet', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { budget, sheet } = fixture()
    // ============================================================================
    // ACT
    // ============================================================================
    const record = budget.addLineOnce('missing', { date: 123, reason: 'Unknown', materials: [{ name: 'Unknown', quantity: 1 }] })
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(record).rejects.toThrow('Missing budget unit value')
    expect(sheet.resize).not.toHaveBeenCalled()
    expect(sheet.saveUpdatedCells).not.toHaveBeenCalled()
})
