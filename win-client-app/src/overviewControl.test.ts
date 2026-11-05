import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { focusOverviewFromToolbar, overviewControlState, openCurrentOverview, overviewOpenMessage, setupLayoutChooserControl } from './overviewControl';

describe('overlay overview control', () => {
    it('opens the chooser for the clicked overlay and stops the drag event', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const events: Record<string, EventListenerOrEventListenerObject> = {};
        const button = { addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => { events[type] = listener; } } as unknown as HTMLElement;
        const overlays = ['hunter', 'trader'];
        let stopped = false;
        setupLayoutChooserControl(button, () => { overlays[0] = 'chooser'; });

        // ============================================================================
        // ACT
        // ============================================================================
        (events.pointerdown as EventListener)({ stopPropagation: () => { stopped = true; } } as unknown as Event);
        (events.click as EventListener)({ stopPropagation: () => {} } as unknown as Event);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(stopped).toBe(true);
        expect(overlays).toEqual(['chooser', 'trader']);
    });

    it('keeps the overview icon outline and facial details at their specified sizes', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const icon = readFileSync(new URL('../resources/img/agent.svg', import.meta.url), 'utf8');
        // ============================================================================
        // ACT
        // ============================================================================
        const headWidth = Number(icon.match(/<path d="M27 64[^"]+" stroke-width="([^"]+)"/)?.[1]);
        const detailWidth = Number(icon.match(/<svg[^>]* stroke-width="([^"]+)"/)?.[1]);
        const eyes = [...icon.matchAll(/<circle cx="(?:48|80)" cy="75" r="([^"]+)"/g)];
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(headWidth).toBe(14);
        expect(detailWidth).toBe(13);
        expect(eyes.map(eye => Number(eye[1]))).toEqual([4.5, 4.5]);
        expect(icon).toContain('M46 34L38 18.5M82 34l8-15.5');
        expect(icon).toContain('M53 92h22');
    });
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
        expect(ready).toEqual({ visible: true, enabled: true, title: 'Open layout chat' });
        expect(readonly).toEqual(ready);
        expect(missing.visible).toBe(false);
        expect(disconnected.visible).toBe(false);
        expect(extension).toEqual({ visible: true, enabled: false, title: 'Layout chat is available in standalone mode' });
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
    it('opens the Definition for a read-only layout and chat for an editable layout', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layouts = ['alpha'];
        // ============================================================================
        // ACT
        // ============================================================================
        const readonlyState = overviewControlState('alpha', layouts, true, false, true);
        const editableState = overviewControlState('alpha', layouts, true, false, false);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(readonlyState.title).toBe('Open layout Definition');
        expect(editableState.title).toBe('Open layout chat');
        expect(overviewOpenMessage(true)).toBe('edit-layout');
        expect(overviewOpenMessage(false)).toBe('open-layout-chat');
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
