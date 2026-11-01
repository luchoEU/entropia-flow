import { describe, expect, it } from 'bun:test';

type Item = { id: string; text: string };

// Models an older native menu buffer that retains entries when a menu shrinks.
function nativeMenuBuffer() {
    const items: Item[] = [];
    return (next: Item[]) => {
        items[next.length - 1] = null as unknown as Item;
        next.forEach((item, index) => { items[index] = item; });
        return items.filter(Boolean);
    };
}

describe('tray menu updates', () => {
    it('reproduces a duplicate Exit when the old menu shrinks', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const update = nativeMenuBuffer();
        const oldMenu = (show: boolean) => [
            { id: 'NEW', text: 'New Window' }, { id: 'SETTINGS', text: 'Settings' },
            ...(show ? [{ id: 'SIGN_IN', text: 'Sign in' }] : []),
            { id: 'VERSION', text: 'Version' }, { id: 'SEP', text: '-' }, { id: 'QUIT', text: 'Exit' },
        ];
        update(oldMenu(true));
        // ============================================================================
        // ACT
        // ============================================================================
        const items = update(oldMenu(false));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(items.filter(item => item.id === 'QUIT')).toHaveLength(2);
    });

    it('keeps each action once when sign-in visibility repeatedly changes', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { trayMenuItems } = require('./trayMenu');
        const update = nativeMenuBuffer();
        const visibility = [false, true, false, true, false];
        // ============================================================================
        // ACT
        // ============================================================================
        const menus: Item[][] = visibility.map(show => update(trayMenuItems(show, '1.0.0')).slice());
        // ============================================================================
        // ASSERT
        // ============================================================================
        for (const [index, menu] of menus.entries()) {
            for (const id of ['NEW', 'SETTINGS', 'VERSION', 'QUIT']) expect(menu.filter(item => item.id === id)).toHaveLength(1);
            expect(menu.filter(item => item.id === 'SIGN_IN')).toHaveLength(visibility[index] ? 1 : 0);
            expect(menu.find(item => item.id === 'VERSION')?.text).toBe('Version (1.0.0)');
        }
    });
});
