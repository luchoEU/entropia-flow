import { layoutVersionDiff } from './layoutVersionDiff';

describe('layout version comparison', () => {
    it('compares versions without changing the history and retains selections after undo', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const old = { name: 'Example', htmlTemplate: 'one\ntwo', images: [{ name: 'icon', value: 'secret-old' }] };
        const current = { name: 'Example', htmlTemplate: 'one\nthree', images: [{ name: 'icon', value: 'secret-new' }], lastModified: 1 };
        const history = { undo: [old], redo: [] };
        const before = JSON.stringify({ current, history });
        // ============================================================================
        // ACT
        // ============================================================================
        const result = layoutVersionDiff(current as any, history as any, undefined, undefined);
        const first = result.versions.find(v => v.first)!.id, second = result.versions.find(v => v.second)!.id;
        const afterUndo = layoutVersionDiff(old as any, { undo: [], redo: [current] } as any, first, second);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.changes.find(change => change.field === 'htmlTemplate')?.lines).toEqual(expect.arrayContaining([{ kind: 'removed', text: '− two' }, { kind: 'added', text: '+ three' }]));
        expect(JSON.stringify(result.changes)).not.toContain('secret-');
        expect(afterUndo.changed).toBe(false);
        expect(JSON.stringify({ current, history })).toBe(before);
    });
    it('handles missing targets and discarded versions', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { name: 'Example', lastModified: 1 };
        // ============================================================================
        // ACT
        // ============================================================================
        const missing = layoutVersionDiff(undefined, undefined, undefined, undefined);
        const discarded = layoutVersionDiff(layout as any, undefined, 'missing', 'missing');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(missing.error).toContain('no longer available');
        expect(discarded.changed).toBe(true);
        expect(discarded.same).toBe(true);
    });
});
