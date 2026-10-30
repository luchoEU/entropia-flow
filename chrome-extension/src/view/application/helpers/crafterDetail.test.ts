import { formatCraftValue, inventoryLocation, inventoryPlanets, planetInventory, recipeRows, recipeSummary, residueTopUp, sessionDifference, validateRecipe } from './crafterDetail'
import { ItemData } from '../../../common/state'
import { BlueprintData } from '../state/craft'

const item = (n: string, q: string, v: string, c = 'CARRIED', id = n): ItemData => ({ n, q, v, c, id })
const blueprint: BlueprintData = { web: { blueprint: { data: { link: { href: '', text: '' }, value: { name: 'Test Blueprint', materials: [{ name: 'Iron', quantity: 2, value: .01, type: 'Metal' }, { name: 'Oil', quantity: .5, value: .02, type: 'Oil' }], item: { name: 'Test', value: 1 } } as any } } } }

it('calculates fractional requirements, markup units, bottlenecks and limited blueprint uses from real inventory fields', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const inventory = [item('Iron', '3', '.03'), item('Iron', '3', '.03', 'STORAGE (Calypso)', 'stack2'), item('Oil', '1.5', '.03')]
    const prices = { Iron: { markup: { value: '150', unit: '%' as const } }, Oil: { markup: { value: '.1', unit: '+' as const } } }
    // ============================================================================
    // ACT
    // ============================================================================
    const rows = recipeRows(blueprint, prices, inventory)
    const result = recipeSummary(rows, true, 'Test Blueprint')
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(rows[0].available).toBe(6)
    expect(rows[1].muCost).toBeCloseTo(.06)
    expect(result).toEqual(expect.objectContaining({ clicks: 3, materialClicks: 3, limiting: ['Iron', 'Oil'] }))
    expect(result.tt).toBeCloseTo(.03)
    expect(result.mu).toBeCloseTo(.09)
    expect(recipeSummary(rows, true, 'Test Blueprint (L)').clicks).toBeUndefined()
    expect(recipeSummary(rows, true, 'Test Blueprint (L)', 2).clicks).toBe(2)
    expect(recipeSummary(rows, false, 'Test Blueprint').clicks).toBe(0)
})

it('prices per-thousand quantities precisely and preserves unknowns and zero-quantity optional materials', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const bp = { user: { materials: [{ name: 'Sweat', quantity: '2.5' }, { name: 'Optional', quantity: '0' }] } }
    const map = { Sweat: { markup: { value: '2', unit: '/k' as const }, user: { name: 'Sweat', type: 'Material', value: .000001, valueOnEdit: '' } } }
    // ============================================================================
    // ACT
    // ============================================================================
    const rows = recipeRows(bp, map, [])
    const unknown = recipeRows({ user: { materials: [{ name: 'Unknown', quantity: '1' }] } }, {}, undefined)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(rows[0].muCost).toBeCloseTo(.005)
    expect(rows[1].ttCost).toBe(0)
    expect(recipeSummary(rows, true, 'Test Blueprint').limiting).toEqual(['Sweat'])
    expect(unknown[0].value).toBeUndefined()
    expect(unknown[0].available).toBeUndefined()
    expect(recipeSummary(unknown, undefined, 'Test Blueprint').tt).toBeUndefined()
    expect(formatCraftValue(.000001)).toBe('0.000001')
})

it('resolves nested storage and excludes auction/other planets from local availability', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const bag = item('Bag', '1', '1', 'STORAGE (Planet Calypso)', 'bag')
    const nested = { ...item('Iron', '10', '.1', 'Bag'), r: 'bag' }
    const carried = item('Oil', '1', '.01')
    const inventory = [bag, nested, carried, item('Iron', '4', '.04', 'AUCTION', 'auction'), item('Iron', '5', '.05', 'STORAGE (Arkadia)', 'other')]
    // ============================================================================
    // ACT
    // ============================================================================
    const local = planetInventory(inventory, 'Calypso')
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(inventoryPlanets(inventory)).toEqual(['Arkadia', 'Calypso'])
    expect(inventoryLocation(nested, inventory)).toEqual(['STORAGE (Planet Calypso)', 'Bag'])
    expect(local).toEqual([bag, nested, carried])
    expect(planetInventory(inventory)).toEqual(inventory)
    expect(inventoryLocation({ ...bag, r: 'bag' }, [bag])).toBeDefined()
})

it('ignores transfers while including value-only decay and prices all units with locked markup', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const before = [item('Iron', '5', '.05'), item('Tool', '1', '10'), item('Oil', '2', '.2')]
    const after = [item('Iron', '5', '.05', 'STORAGE (Calypso)'), item('Tool', '1', '9'), item('Oil', '1', '.1'), item('Output', '2', '3')]
    const prices = { Oil: { markup: { unit: '+' as const, value: '.5' } }, Output: { markup: { unit: '/k' as const, value: '2000' } } }
    // ============================================================================
    // ACT
    // ============================================================================
    const diff = sessionDifference(before, after, prices)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(diff.find(row => row.name === 'Iron')).toBeUndefined()
    expect(diff.find(row => row.name === 'Tool')).toEqual({ name: 'Tool', quantity: 0, tt: -1, mu: -1 })
    expect(diff.find(row => row.name === 'Oil')!.mu).toBeCloseTo(-.6)
    expect(diff.find(row => row.name === 'Output')!.mu).toBe(4)
})

it('validates recipe edits and calculates residue only from explicit outcome inputs', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const materials = [{ name: 'Iron', quantity: '1' }]
    // ============================================================================
    // ACT
    // ============================================================================
    const valid = validateRecipe(materials)
    const residue = residueTopUp('10', '6.5', '.01')
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(valid).toBeUndefined()
    expect(validateRecipe([...materials, ...materials])).toMatch(/duplicate/)
    expect(validateRecipe([{ name: 'Iron', quantity: '-1' }])).toBeDefined()
    expect(validateRecipe([{ name: 'Iron', quantity: '0' }])).toBeDefined()
    expect(residue).toEqual({ ped: 3.5, units: 350 })
    expect(residueTopUp('10', '', '.01').ped).toBeUndefined()
    expect(residueTopUp('2', '4', '.01')).toEqual({ ped: 0, units: 0 })
})

it('reproduces floating point arithmetic noise without losing tiny unit-value precision', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const sum = .1 + .2
    // ============================================================================
    // ACT
    // ============================================================================
    const legacy = sum.toLocaleString('en-US', { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 20 })
    const formatted = formatCraftValue(sum)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(legacy).toBe('0.30000000000000004')
    expect(formatted).toBe('0.30')
    expect(formatCraftValue(.00000000123)).toBe('0.00000000123')
})
