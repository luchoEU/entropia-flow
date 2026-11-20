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
    it('reproduces the oversized menu bar icon when using the application icon', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const image = require('node:fs').readFileSync(`${import.meta.dir}/../resources/img/appIcon.png`);
        // ============================================================================
        // ACT
        // ============================================================================
        const height = image.readUInt32BE(20);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(height).toBeGreaterThan(22);
    });

    it('selects a menu-bar-sized icon on Mac and retains the application icon on Windows', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { trayIcon } = require('./trayMenu');
        // ============================================================================
        // ACT
        // ============================================================================
        const macIcon = trayIcon('Darwin');
        const windowsIcon = trayIcon('Windows');
        const image = require('node:fs').readFileSync(`${import.meta.dir}/..${macIcon}`);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(image.readUInt32BE(16)).toBe(36);
        expect(image.readUInt32BE(20)).toBe(36);
        const phys = image.indexOf(Buffer.from('pHYs'));
        expect(phys).toBeGreaterThan(0);
        expect(image.readUInt32BE(phys + 4)).toBeCloseTo(5669, -1);
        expect(image.readUInt32BE(phys + 8)).toBeCloseTo(5669, -1);
        expect(windowsIcon).toBe('/resources/img/appIcon.png');
    });
    it('finishes client cleanup and exits on Mac without invoking the crashing native window close', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalOS = (globalThis as any).NL_OS;
        const originalPID = (globalThis as any).NL_PID;
        const originalPath = (globalThis as any).NL_PATH;
        const originalNeutralino = (globalThis as any).Neutralino;
        const events: string[] = [];
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).NL_PID = 12345;
        (globalThis as any).NL_PATH = '/tmp/test-client';
        (globalThis as any).Neutralino = {
            app: { exit: async () => { events.push('native-exit'); } },
            os: { execCommand: async (command: string) => { events.push(command); return {}; } },
        };
        const { Socket } = await import('./socket');
        const { Tray } = await import('./tray');
        const originalExit = Socket.exit;
        Socket.exit = async () => { events.push('cleanup'); };

        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await Tray.command('QUIT');

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(events).toEqual(['cleanup', '/bin/kill -USR1 -- 12345']);
        } finally {
            Socket.exit = originalExit;
            (globalThis as any).NL_OS = originalOS;
            (globalThis as any).NL_PID = originalPID;
            (globalThis as any).NL_PATH = originalPath;
            (globalThis as any).Neutralino = originalNeutralino;
        }
    });

    it('keeps the native exit path after client cleanup on Windows', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalOS = (globalThis as any).NL_OS;
        const originalPID = (globalThis as any).NL_PID;
        const originalNeutralino = (globalThis as any).Neutralino;
        const events: string[] = [];
        (globalThis as any).NL_OS = 'Windows';
        (globalThis as any).NL_PID = 12345;
        (globalThis as any).Neutralino = { app: { exit: async () => { events.push('native-exit'); } }, os: { execCommand: async () => { events.push('terminate'); } } };
        const { Socket } = await import('./socket');
        const { Tray } = await import('./tray');
        const originalExit = Socket.exit;
        Socket.exit = async () => { events.push('cleanup'); };
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await Tray.command('QUIT');

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(events).toEqual(['cleanup', 'native-exit']);
        } finally {
            Socket.exit = originalExit;
            (globalThis as any).NL_OS = originalOS;
            (globalThis as any).NL_PID = originalPID;
            (globalThis as any).Neutralino = originalNeutralino;
        }
    });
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

    it('places Version directly after Settings when sign-in is hidden', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { trayMenuItems } = require('./trayMenu');
        // ============================================================================
        // ACT
        // ============================================================================
        const items: Item[] = trayMenuItems(false, '1.0.0');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(items.map(item => item.id)).toEqual(['NEW', 'SETTINGS', 'VERSION', 'SEP', 'QUIT']);
    });

    it('keeps each action once when sign-in visibility repeatedly changes', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { trayMenuItems } = require('./trayMenu');
        const update = (items: Item[]) => items;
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
