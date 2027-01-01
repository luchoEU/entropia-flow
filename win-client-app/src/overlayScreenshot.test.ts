import { describe, expect, it, mock } from 'bun:test';
import { captureMacWebView, captureOverlayScreenshot, requestMacSnapshot, requestRenderedOverlay, respondToMacSnapshot, clearExpiredSnapshots, renderedOverlayHtml, inspectRenderedOverlay } from './overlayScreenshot';

describe('overlay screenshots', () => {
    it('captures the exact registered instance and returns an image for the model', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const instances = () => [{ pid: 42, overlayId: 'first' }, { pid: 43, overlayId: 'second' }];
        const exec = mock(async () => ({ exitCode: 0, stdOut: 'cG5n' }));
        const mac = mock(async () => 'cG5n');
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await captureOverlayScreenshot('hunt', 'second', instances, 'Darwin', '/app', exec, mac);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual({ type: 'overlay_screenshot', mimeType: 'image/png', data: 'cG5n', layoutId: 'hunt', overlayId: 'second' });
        expect(mac).toHaveBeenCalledWith({ pid: 43, overlayId: 'second' }, 'hunt');
        expect(exec).not.toHaveBeenCalled();
    });

    it('requires an unambiguous live instance and rejects a changed target', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let current = [{ pid: 42, overlayId: 'first' }, { pid: 43, overlayId: 'second' }];
        const exec = mock(async () => ({ exitCode: 0, stdOut: '' }));
        const mac = mock(async () => { current = []; return 'cG5n'; });
        // ============================================================================
        // ACT
        // ============================================================================
        const ambiguous = await captureOverlayScreenshot('hunt', undefined, () => current, 'Darwin', '/app', exec, mac);
        const changed = await captureOverlayScreenshot('hunt', 'first', () => current, 'Darwin', '/app', exec, mac);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(ambiguous).toEqual({ error: 'Multiple overlays match; choose an overlay ID.', overlays: ['first', 'second'] });
        expect(changed).toEqual({ error: 'The overlay changed during capture.' });
        expect(mac).toHaveBeenCalledTimes(1);
    });

    it('reports missing windows, permission errors, and invalid capture data', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const one = () => [{ pid: 42, overlayId: 'first' }];
        // ============================================================================
        // ACT
        // ============================================================================
        const missing = await captureOverlayScreenshot('hunt', undefined, () => [], 'Darwin', '/app', async () => ({ exitCode: 0, stdOut: '' }));
        const denied = await captureOverlayScreenshot('hunt', undefined, one, 'Darwin', '/app', async () => ({ exitCode: 0, stdOut: '' }), async () => { throw new Error('Overlay unavailable'); });
        const invalid = await captureOverlayScreenshot('hunt', undefined, one, 'Darwin', '/app', async () => ({ exitCode: 0, stdOut: '' }), async () => 'invalid!');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(missing.error).toContain('No matching');
        expect(denied.error).toContain('unavailable');
        expect(invalid.error).toContain('invalid image');
    });

    it('identifies a native storage failure while writing a capture request', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const target = { pid: 42, overlayId: 'first' };
        const storage = { read: async () => undefined, write: async () => { throw { code: 'NE_ST_STKEYWE', message: 'Unable to write data to key: private-path' }; } };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await captureOverlayScreenshot('hunt', undefined, () => [target], 'Darwin', '/app', async () => ({ exitCode: 0, stdOut: '' }),
            (instance, layout) => requestMacSnapshot(instance, layout, storage, () => {}));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual({ error: 'Overlay capture storage request write failed (NE_ST_STKEYWE).' });
    });

    it('identifies native storage failure during a capture without exposing its message', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const target = { pid: 42, overlayId: 'first' };
        const storage = { read: async () => { throw { code: 'secret-code', message: 'private-path' }; }, write: async () => {} };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await captureOverlayScreenshot('hunt', undefined, () => [target], 'Darwin', '/app', async () => ({ exitCode: 0, stdOut: '' }),
            (instance, layout) => requestMacSnapshot(instance, layout, storage, () => {}));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.error).toContain('storage');
        expect(result.error).not.toContain('private-path');
        expect(result.error).not.toContain('secret-code');
    });

    it('identifies a failed WebKit message without exposing the native exception', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const view = Object.assign(new EventTarget(), { webkit: { messageHandlers: { flowCaptureOverlay: { postMessage: () => { throw new Error('private-path'); } } } } });
        // ============================================================================
        // ACT
        // ============================================================================
        const capture = captureMacWebView('test-token', view as unknown as Window);
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(capture).rejects.toThrow('Overlay capture request to WebKit failed.');
    });

    it('targets the Windows relay without allowing shell substitutions in its path', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const one = () => [{ pid: 42, overlayId: 'first' }];
        const exec = mock(async () => ({ exitCode: 0, stdOut: 'cG5n' }));
        // ============================================================================
        // ACT
        // ============================================================================
        const capture = await captureOverlayScreenshot('hunt', undefined, one, 'Windows', 'C:\\Program Files\\Flow', exec, undefined, async () => 7001);
        const invalid = await captureOverlayScreenshot('hunt', undefined, one, 'Windows', 'C:\\%PATH%', exec);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(capture).toMatchObject({ overlayId: 'first', data: 'cG5n' });
        expect(exec).toHaveBeenCalledWith('"C:\\Program Files\\Flow\\relay\\EntropiaFlowClient-relay.exe" --capture-overlay 7001');
        expect(invalid).toEqual({ error: 'Overlay capture path is invalid.' });
        expect(exec).toHaveBeenCalledTimes(1);
    });
});

describe('rendered overlay inspection', () => {
    it('returns the current DOM and styles while omitting embedded image data', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const document = new JSDOM('<div id="entropia-flow-client-hover-area"><div id="stream"><div class="layout-root"><div class="message">Next refresh in 0:12</div><img src="data:image/png;base64,c2VjcmV0"></div><style>.message { color: red; }</style></div><div class="controls">Controls</div></div>').window.document;
        // ============================================================================
        // ACT
        // ============================================================================
        const result = JSON.parse(renderedOverlayHtml(document));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.html).toContain('Next refresh in 0:12');
        expect(result.html).toContain('Controls');
        expect(result.html).toContain('[embedded image omitted]');
        expect(result.html).not.toContain('c2VjcmV0');
        expect(result.css).toMatch(/\.message\s*\{\s*color:\s*red;/);
    });

    it('reads only the selected instance through the transient exchange', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const values = new Map<string, string>();
        const storage = { read: async (key: string) => values.get(key), write: async (key: string, value: string | null) => { if (value === null) values.delete(key); else values.set(key, value); } };
        const instance = { pid: 42, overlayId: 'one' };
        const wake = () => { void respondToMacSnapshot(42, () => ({ layoutId: 'hunt', overlayId: 'one' }), storage, async () => { throw new Error('unexpected screenshot'); }, Date.now, () => JSON.stringify({ html: '<div>current</div>', css: '' })); };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await inspectRenderedOverlay('hunt', undefined, () => [instance], (target, layout) => requestRenderedOverlay(target, layout, storage, wake, Date.now, () => new Promise(resolve => setTimeout(resolve, 1))));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual({ type: 'rendered_overlay', layoutId: 'hunt', overlayId: 'one', html: '<div>current</div>', css: '', unavailableStylesheets: 0, note: 'CSS includes accessible stylesheets; computed styles and inaccessible stylesheets are not included.' });
        expect([...values.keys()]).toEqual([]);
    });

    it('reports stylesheets that the browser cannot inspect', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const document = new JSDOM('<div id="entropia-flow-client-hover-area">Status</div>').window.document;
        Object.defineProperty(document, 'styleSheets', { value: [{ get cssRules() { throw new Error('SecurityError'); } }] });
        // ============================================================================
        // ACT
        // ============================================================================
        const result = JSON.parse(renderedOverlayHtml(document));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.unavailableStylesheets).toBe(1);
        expect(result.html).toContain('Status');
    });
});

describe('Mac overlay snapshot exchange', () => {
    it('captures the selected window and removes the transient image', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const values = new Map<string, string>();
        const storage = { read: async (key: string) => values.get(key), write: async (key: string, value: string | null) => { if (value === null) values.delete(key); else values.set(key, value); } };
        const capture = mock(async () => 'cG5n');
        const wake = () => { void respondToMacSnapshot(42, () => ({ layoutId: 'hunt', overlayId: 'one' }), storage, capture); };
        // ============================================================================
        // ACT
        // ============================================================================
        const image = await requestMacSnapshot({ pid: 42, overlayId: 'one' }, 'hunt', storage, wake, Date.now, () => new Promise(resolve => setTimeout(resolve, 1)));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(image).toBe('cG5n');
        expect(capture).toHaveBeenCalledTimes(1);
        expect([...values.keys()]).toEqual([]);
    });

    it('returns a WebKit snapshot failure through the complete capture exchange', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const values = new Map<string, string>();
        const storage = { read: async (key: string) => values.get(key), write: async (key: string, value: string | null) => { if (value === null) values.delete(key); else values.set(key, value); } };
        const target = { pid: 42, overlayId: 'one' };
        const wake = () => { void respondToMacSnapshot(42, () => ({ layoutId: 'hunt', overlayId: 'one' }), storage, async () => { throw new Error('Overlay WebKit snapshot failed (WebKit code 1).'); }); };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await captureOverlayScreenshot('hunt', undefined, () => [target], 'Darwin', '/app', async () => ({ exitCode: 0, stdOut: '' }),
            (instance, layout) => requestMacSnapshot(instance, layout, storage, wake, Date.now, () => new Promise(resolve => setTimeout(resolve, 1))));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual({ error: 'Overlay WebKit snapshot failed (WebKit code 1).' });
        expect([...values.keys()]).toEqual([]);
    });

    it('refuses a request when the target has changed and cleans expired replies', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const values = new Map<string, string>();
        const storage = { read: async (key: string) => values.get(key), write: async (key: string, value: string | null) => { if (value === null) values.delete(key); else values.set(key, value); } };
        const capture = mock(async () => 'cG5n');
        const wake = () => { void respondToMacSnapshot(42, () => ({ layoutId: 'other', overlayId: 'one' }), storage, capture); };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = requestMacSnapshot({ pid: 42, overlayId: 'one' }, 'hunt', storage, wake, Date.now, () => new Promise(resolve => setTimeout(resolve, 1)));
        await expect(result).rejects.toThrow('changed before capture');
        values.set('ocap-11111111-1111-4111-8111-111111111111', JSON.stringify({ data: 'private', deadline: 1 }));
        await clearExpiredSnapshots([...values.keys()], storage, 2);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(capture).not.toHaveBeenCalled();
        expect([...values.keys()]).toEqual([]);
    });

    it('does not return an image if the overlay switches during capture', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const values = new Map<string, string>();
        const storage = { read: async (key: string) => values.get(key), write: async (key: string, value: string | null) => { if (value === null) values.delete(key); else values.set(key, value); } };
        let layoutId = 'hunt';
        const wake = () => { void respondToMacSnapshot(42, () => ({ layoutId, overlayId: 'one' }), storage, async () => { layoutId = 'other'; return 'cG5n'; }); };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = requestMacSnapshot({ pid: 42, overlayId: 'one' }, 'hunt', storage, wake, Date.now, () => new Promise(resolve => setTimeout(resolve, 1)));
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(result).rejects.toThrow('changed during capture');
        expect([...values.values()]).not.toContain('cG5n');
    });
});

it('inspects bounded current variables from the selected overlay', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { serializeOverlayVariables, inspectOverlayVariables } = await import('./overlayScreenshot');
    const instances = () => [{ pid: 42, overlayId: 'one' }, { pid: 43, overlayId: 'two' }];
    const data = { empty: '', zero: 0, nothing: null, choices: ['all'], large: 'x'.repeat(13000) };
    // ============================================================================
    // ACT
    // ============================================================================
    const result: any = await inspectOverlayVariables('layout', 'two', ['empty', 'zero', 'nothing', 'choices', 'missing', 'large'], instances, async () => serializeOverlayVariables(data, ['empty', 'zero', 'nothing', 'choices', 'missing', 'large']));
    const ambiguous: any = await inspectOverlayVariables('layout', undefined, ['zero'], instances, async () => '');
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.overlayId).toBe('two');
    expect(result.values.slice(0, 5)).toEqual([{ name: 'empty', status: 'available', value: '', truncated: false }, { name: 'zero', status: 'available', value: 0, truncated: false }, { name: 'nothing', status: 'available', value: null, truncated: false }, { name: 'choices', status: 'available', value: ['all'], truncated: false }, { name: 'missing', status: 'unavailable' }]);
    expect(result.values[5].truncated).toBe(true);
    expect(ambiguous.overlays).toEqual(['one', 'two']);
});

it('reads current values through the transient overlay exchange and cleans up', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { requestOverlayData, serializeOverlayVariables } = await import('./overlayScreenshot');
    const values = new Map<string, string>();
    const storage = { read: async (key: string) => values.get(key), write: async (key: string, value: string | null) => { if (value === null) values.delete(key); else values.set(key, value); } };
    const wake = () => { void respondToMacSnapshot(42, () => ({ layoutId: 'hunt', overlayId: 'one' }), storage, async () => '', Date.now, undefined, names => serializeOverlayVariables({ count: 42 }, names)); };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = JSON.parse(await requestOverlayData({ pid: 42, overlayId: 'one' }, 'hunt', 'variables', storage, wake, Date.now, ms => new Promise(resolve => setTimeout(resolve, ms)), ['count']));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.values[0].value).toBe(42);
    expect(values.size).toBe(0);
});
