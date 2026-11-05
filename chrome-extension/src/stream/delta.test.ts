import { getDelta, applyDelta } from "./delta"

describe('formula parser', () => {
    test('handles the Variables layout expanded value across stream updates', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const closed = { layoutData: { variables: { expandedValue: null, count: 1 } } }
        const updated = { layoutData: { variables: { expandedValue: null, count: 2 } } }
        const open = { layoutData: { variables: { expandedValue: { name: 'sample', value: 'full' }, count: 2 } } }
        // ============================================================================
        // ACT
        // ============================================================================
        const refresh = getDelta(closed, updated)
        const expand = getDelta(updated, open)
        const collapse = getDelta(open, updated)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(refresh).toEqual({ layoutData: { variables: { count: 2 } } })
        expect(applyDelta(updated, expand)).toEqual(open)
        expect(collapse).toEqual({ layoutData: { variables: { expandedValue: null } } })
    })
    test('replaces values when their structured type changes', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = { value: { previous: 1 } } as any
        const array = { value: ['new'] } as any
        const nested = { value: { next: { count: 2 } } } as any
        // ============================================================================
        // ACT
        // ============================================================================
        const asArray = applyDelta(original, getDelta(original, array))
        const asObject = applyDelta({ value: null } as any, getDelta({ value: null } as any, nested))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(asArray).toEqual(array)
        expect(asObject).toEqual(nested)
    })
    test('basic', async () => {
        expect(getDelta({t: 1}, {t: 2})).toEqual({t: 2})
    })
    test('equal simple', async () => {
        expect(getDelta({t: 2}, {t: 2})).toEqual(undefined)
    })
    test('equal with objects', async () => {
        expect(getDelta({t: {x: 1}}, {t: {x: 1}})).toEqual(undefined)
    })
    test('new property', async () => {
        expect(getDelta({t: {}}, {t: {x: 1}})).toEqual({t: {x: 1}})
    })
    test('delete', async () => {
        expect(applyDelta({t: 1}, getDelta({t: 2}, { }))).toEqual({ })
    })
    test('action', async () => {
        const action = () => {};
        expect(applyDelta({action}, { })).toEqual({action})
    })
    test('no delta in list', async () => {
        expect(getDelta({t: [3]}, {t: [1,2]})).toEqual({t: [1,2]})
    })
    test('apply delta in list', async () => {
        expect(applyDelta({t: [1,3]}, getDelta({t: [3]}, {t: [1,2]}))).toEqual({t: [1,2]})
    })
})
