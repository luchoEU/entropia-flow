import { describe, expect, it } from 'bun:test';
import { focusOverviewFromToolbar, overviewControlState, openCurrentOverview } from './overviewControl';

describe('overlay overview control', () => {
    it('shows the control only for an available layout and explains unsupported modes', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layouts = ['alpha', 'beta'];
        // ============================================================================
        // ACT
        // ============================================================================
        const ready = overviewControlState('alpha', layouts, true, false);
        const readonly = overviewControlState('beta', layouts, true, false);
        const missing = overviewControlState('menu', layouts, true, false);
        const disconnected = overviewControlState('alpha', layouts, true, true);
        const extension = overviewControlState('alpha', layouts, false, false);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(ready).toEqual({ visible: true, enabled: true, title: 'Open layout overview' });
        expect(readonly).toEqual(ready);
        expect(missing.visible).toBe(false);
        expect(disconnected.visible).toBe(false);
        expect(extension).toEqual({ visible: true, enabled: false, title: 'Layout overview is available in standalone mode' });
    });
    it('opens the clicked window’s layout without selecting it and reports failures', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const calls: string[] = [];
        const open = async (id: string) => { calls.push(id); if (id === 'bad') throw new Error('failed'); };
        const errors: string[] = [];
        // ============================================================================
        // ACT
        // ============================================================================
        await openCurrentOverview('window-one', open, error => errors.push((error as Error).message));
        await openCurrentOverview('window-two', open, error => errors.push((error as Error).message));
        await openCurrentOverview('bad', open, error => errors.push((error as Error).message));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toEqual(['window-one', 'window-two', 'bad']);
        expect(errors).toEqual(['failed']);
    });
    it('moves keyboard focus from the toolbar to an available overview button', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let focused = false;
        let prevented = false;
        const button = { hidden: false, disabled: false, focus: () => { focused = true; } };
        const event = { key: 'Tab', shiftKey: false, preventDefault: () => { prevented = true; } };
        // ============================================================================
        // ACT
        // ============================================================================
        focusOverviewFromToolbar(event, true, button);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(focused).toBe(true);
        expect(prevented).toBe(true);
    });
    it('leaves normal tab navigation intact when the button is unavailable', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let actions = 0;
        const event = { key: 'Tab', shiftKey: false, preventDefault: () => { actions++; } };
        const button = { hidden: false, disabled: true, focus: () => { actions++; } };
        // ============================================================================
        // ACT
        // ============================================================================
        focusOverviewFromToolbar(event, true, button);
        focusOverviewFromToolbar({ ...event, shiftKey: true }, true, { ...button, disabled: false });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(actions).toBe(0);
    });
});
