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
        expect(afterUndo.changed).toBe(true);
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
        expect(discarded.empty).toBe(true);
    });
    it('labels matching history versions as cloned and includes the current version', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const source = { name: 'Source', htmlTemplate: 'original' };
        const current = { name: 'Copy', htmlTemplate: 'original' };
        const history = { undo: [current], redo: [{ ...current, htmlTemplate: 'future' }] };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = layoutVersionDiff(current as any, history as any, 'cloned', undefined, source as any);
        const initial = layoutVersionDiff(current as any, undefined, undefined, undefined, source as any);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.firstVersions.map(v => v.label)).toEqual(['Version 1 (cloned)', 'Version 2 (cloned)', 'Version 3']);
        expect(result.firstVersions[0].first).toBe(true);
        expect(result.same).toBe(true);
        expect(initial.firstVersions[0]).toMatchObject({ label: 'Version 1 (cloned)', first: true });
    });

    it('offers a separate cloned choice when no version matches', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const source = { name: 'Source', htmlTemplate: 'original' };
        const current = { name: 'Copy', htmlTemplate: 'edited' };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = layoutVersionDiff(current as any, undefined, undefined, undefined, source as any);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.firstVersions).toEqual([expect.objectContaining({ label: 'Cloned', first: true })]);
    });

});

it('compares authored specification changes between versions', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const current = { name: 'Example', author: '', lastModified: 0, layoutSpecification: '## Purpose\nNew' }
    const history = { undo: [{ ...current, layoutSpecification: '## Purpose\nOld' }], redo: [] }
    // ============================================================================
    // ACT
    // ============================================================================
    const result = layoutVersionDiff(current, history, undefined, undefined)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.changes.find(change => change.field === 'layoutSpecification')?.lines).toEqual(expect.arrayContaining([
        { kind: 'removed', text: '− Old' }, { kind: 'added', text: '+ New' },
    ]))
})
