const { describe, it, expect } = require('bun:test');
const fs = require('node:fs');
const path = require('node:path');
const { runInNewContext } = require('node:vm');

/** Run the bridge as a page would, recording what it asks the host to do. */
function page() {
    const calls = [], listeners = {};
    const element = new EventTarget();
    const window = {
        __FLOW_HOST__: { id: 7, pid: 100, os: 'Darwin', path: '/client', args: [] },
        __TAURI__: { core: { invoke: async (command, { method, args }) => { calls.push([method, args]); return method === 'filesystem.readBinaryFile' ? 'AAEC' : null; } } },
        EventTarget, CustomEvent, btoa, atob,
        document: { getElementById: id => id === 'area' ? element : null },
        addEventListener: (name, handler) => { listeners[name] = handler; },
        setTimeout: handler => handler(),
    };
    runInNewContext(fs.readFileSync(path.join(__dirname, 'bridge.js'), 'utf8'), { window, Uint8Array, String });
    return { window, calls, listeners, element };
}

describe('host bridge', () => {
    it('identifies the window and reports ready once the page has loaded', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { window, listeners } = page();
        let ready = 0;
        window.Neutralino.events.on('ready', () => ready++);
        // ============================================================================
        // ACT
        // ============================================================================
        listeners.load();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([window.NL_PID, window.NL_HOSTPID, window.NL_OS, window.NL_PATH]).toEqual([7, 100, 'Darwin', '/client']);
        expect(ready).toBe(1);
    });

    it('reports ready to a page that subscribes after it', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { window, listeners } = page();
        listeners.load();
        let ready = 0;
        // ============================================================================
        // ACT
        // ============================================================================
        window.Neutralino.events.on('ready', () => ready++);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(ready).toBe(1);
    });

    it('delivers host events with their detail', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { window } = page();
        const received = [];
        const handler = event => received.push(event.detail);
        window.Neutralino.events.on('spawnedProcess', handler);
        // ============================================================================
        // ACT
        // ============================================================================
        window.__flowHostEvent('spawnedProcess', { id: 1, action: 'exit' });
        window.Neutralino.events.off('spawnedProcess', handler);
        window.__flowHostEvent('spawnedProcess', { id: 2 });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(received).toEqual([{ id: 1, action: 'exit' }]);
    });

    it('removes a key for an empty value and carries binary files as bytes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { window, calls } = page();
        // ============================================================================
        // ACT
        // ============================================================================
        await window.Neutralino.storage.setData('key', undefined);
        await window.Neutralino.filesystem.writeBinaryFile('/file', new Uint8Array([0, 1, 2]).buffer);
        const read = await window.Neutralino.filesystem.readBinaryFile('/file');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls[0]).toEqual(['storage.setData', { key: 'key', data: null }]);
        expect(calls[1]).toEqual(['filesystem.writeBinaryFile', { path: '/file', data: 'AAEC' }]);
        expect([...new Uint8Array(read)]).toEqual([0, 1, 2]);
    });

    it('drags from a region only while it is registered', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { window, calls, element } = page();
        const press = () => { const event = new Event('pointerdown'); event.button = 0; element.dispatchEvent(event); };
        await window.Neutralino.window.setDraggableRegion('area');
        // ============================================================================
        // ACT
        // ============================================================================
        const repeated = await window.Neutralino.window.setDraggableRegion('area').catch(error => error.code);
        press();
        await window.Neutralino.window.unsetDraggableRegion('area');
        press();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(repeated).toBe('NE_WD_ALRDREL');
        expect(calls.filter(([method]) => method === 'window.beginDrag')).toHaveLength(1);
    });
});
