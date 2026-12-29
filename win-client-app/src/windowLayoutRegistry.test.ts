import { describe, expect, it } from 'bun:test';
import { WindowLayoutRegistry } from './windowLayoutRegistry';

describe('restored overlay layouts', () => {
    it('registers the Definition target while its window is launching', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const registrations: unknown[] = [];
        const layouts: string[][] = [];
        const registry = new WindowLayoutRegistry(ids => layouts.push(ids), items => registrations.push(...items));
        const initialState = { layoutSnapshotIds: 'hunt', definitionFixedTarget: '1' };
        // ============================================================================
        // ACT
        // ============================================================================
        registry.reserveMany([{ launchId: 'launch', layoutId: 'definition', overlayId: 'new', initialState }]);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layouts.at(-1)).toEqual(['definition']);
        expect(registrations).toEqual([{ overlayId: 'new', layoutId: 'definition', initialState }]);
        expect(registry.hasOverlay('new')).toBe(true);
    });
    it('includes initial Definition state in the registration', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const registrations: unknown[] = [];
        const registry = new WindowLayoutRegistry(() => {}, items => registrations.push(...items));
        const initialState = { layoutSnapshotIds: 'hunt', definitionFixedTarget: '1' };
        // ============================================================================
        // ACT
        // ============================================================================
        registry.restore(1, { layoutId: 'definition', overlayId: 'one', initialState });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(registrations).toEqual([{ overlayId: 'one', layoutId: 'definition', initialState }]);
    });
    it('publishes a restored group together and transfers or removes each reservation', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const updates: string[][] = [], registrations: unknown[] = [];
        const registry = new WindowLayoutRegistry(ids => updates.push(ids), items => registrations.push(...items));
        registry.set(1, 'chooser'); updates.length = 0;
        // ============================================================================
        // ACT
        // ============================================================================
        registry.reserveMany([{ launchId: 'a', layoutId: 'hunting', overlayId: 'one' }, { launchId: 'b', layoutId: 'skills', overlayId: 'two' }]);
        const initial = [...updates];
        registry.restore(2, { layoutId: 'hunting', overlayId: 'one' }, 'a');
        const removed = registry.cancelReservation('b');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initial).toEqual([['chooser', 'hunting', 'skills']]);
        expect(updates.at(-1)).toEqual(['chooser', 'hunting']);
        expect(registrations).toContainEqual({ overlayId: 'one', layoutId: 'hunting' });
        expect(registrations).toContainEqual({ overlayId: 'two', layoutId: 'skills' });
        expect(registry.find('hunting')).toBe(2);
        expect(removed).toBe(true);
        expect(registry.cancelReservation('a')).toBe(false);
        expect(registry.hasOverlay('one')).toBe(true);
        expect(registry.hasOverlay('two')).toBe(false);
    });
    it('publishes one final layout set when multiple windows close together', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const updates: string[][] = [];
        const registry = new WindowLayoutRegistry(ids => updates.push(ids));
        registry.set(1, 'chooser'); registry.set(2, 'hunting'); registry.set(3, 'skills');
        updates.length = 0;
        // ============================================================================
        // ACT
        // ============================================================================
        registry.removeMany([2, 3]);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(updates).toEqual([['chooser']]);
        expect(registry.find('hunting')).toBeUndefined();
        expect(registry.find('skills')).toBeUndefined();
    });
    it('sends only changed overlay registrations and replays all on explicit publication', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: { overlayId: string; layoutId: string }[][] = [];
        const registry = new WindowLayoutRegistry(() => {}, items => sent.push(items));
        // ============================================================================
        // ACT
        // ============================================================================
        registry.set(1, 'one', 'first');
        registry.set(2, 'two', 'second');
        registry.set(1, 'one', 'first');
        const incremental = sent.flat();
        registry.publish();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(incremental).toEqual([{ overlayId: 'first', layoutId: 'one' }, { overlayId: 'second', layoutId: 'two' }]);
        expect(sent.at(-1)).toEqual([{ overlayId: 'first', layoutId: 'one' }, { overlayId: 'second', layoutId: 'two' }]);
    });
    it('replays restored layouts and retains one while another window closes', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const updates: string[][] = [];
        const registry = new WindowLayoutRegistry(ids => updates.push(ids));

        // ============================================================================
        // ACT
        // ============================================================================
        registry.restore(1, { layoutId: 'globals' });
        registry.restore(2, { layoutId: 'globals' });
        registry.remove(1);
        registry.publish();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(updates.at(-1)).toEqual(['globals']);
    });    it('prefers the associated matching overlay, otherwise the most recently focused match', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const registry = new WindowLayoutRegistry(() => {});
        registry.set(1, 'a'); registry.set(2, 'a'); registry.set(3, 'b');
        registry.markFocused(2); registry.markFocused(3);
        // ============================================================================
        // ACT
        // ============================================================================
        const preferred = registry.find('a', 1);
        const latest = registry.find('a', 3);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(preferred).toBe(1); expect(latest).toBe(2); expect(registry.find('missing')).toBeUndefined();
    });

    it('replays distinct overlay identities after reconnection', () => {
        // ARRANGE
        const sent: { overlayId: string; layoutId: string }[][] = [];
        const registry = new WindowLayoutRegistry(() => {}, items => sent.push(items));
        // ACT
        registry.restore(1, { layoutId: 'same', overlayId: 'first' });
        registry.restore(2, { layoutId: 'same', overlayId: 'second' });
        registry.publish();
        // ASSERT
        expect(sent.at(-1)).toEqual([{ overlayId: 'first', layoutId: 'same' }, { overlayId: 'second', layoutId: 'same' }]);
    });

    it('resolves only the originating overlay when it still displays the same layout', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const registry = new WindowLayoutRegistry(() => {});
        registry.set(1, 'layout', 'first'); registry.set(2, 'layout', 'second');
        // ============================================================================
        // ACT
        // ============================================================================
        const associated = registry.overlayFor(1, 'layout');
        registry.set(1, 'other', 'first');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(associated).toBe('first');
        expect(registry.overlayFor(1, 'layout')).toBeUndefined();
        expect(registry.overlayFor(999, 'layout')).toBeUndefined();
    });

    it('chooses the most recently opened matching overlay independently of focus', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const registry = new WindowLayoutRegistry(() => {});
        registry.set(1, 'layout', 'first');
        registry.set(2, 'layout', 'second');
        registry.set(3, 'layout', 'chooser');
        registry.markFocused(1);

        // ============================================================================
        // ACT
        // ============================================================================
        const selected = registry.mostRecentlyOpened('layout', 3);
        registry.set(1, 'layout', 'first');
        const afterUpdate = registry.mostRecentlyOpened('layout', 3);
        registry.remove(2);
        const afterClose = registry.mostRecentlyOpened('layout', 3);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(selected).toEqual({ pid: 2, overlayId: 'second' });
        expect(afterUpdate).toEqual(selected);
        expect(afterClose).toEqual({ pid: 1, overlayId: 'first' });
        expect(registry.mostRecentlyOpened('missing')).toBeUndefined();
    });

});

it('keeps a prepared overlay until its window reports the same layout', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const sent: unknown[][] = [];
    const registry = new WindowLayoutRegistry(() => {}, items => sent.push(items));
    registry.reserveMany([{ launchId: 'spare', layoutId: 'chooser', overlayId: 'spare', prepared: true }]);

    // ============================================================================
    // ACT
    // ============================================================================
    registry.publish();
    registry.set(10, 'chooser', 'spare');
    registry.publish();

    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(sent[1]).toEqual([{ overlayId: 'spare', layoutId: 'chooser', prepared: true }]);
    expect(sent.at(-1)).toEqual([{ overlayId: 'spare', layoutId: 'chooser' }]);
});
