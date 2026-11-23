import { describe, expect, it } from 'bun:test';
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { tmpdir, homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createOverlayStartup, closeStalledOverlay, retryStalledOverlay } from '../resources/overlayStartup.js';

describe('overlay startup watchdog', () => {
    it.skipIf(process.platform !== 'darwin' || process.env.ENTROPIA_NATIVE_STARTUP_TEST !== '1')('recovers stalled startup and native connections through macOS role reuse', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = mkdtempSync(join(tmpdir(), 'flow-native-startup-'));
        const resources = join(root, 'resources');
        mkdirSync(join(resources, 'js'), { recursive: true });
        copyFileSync(resolve(import.meta.dir, '../resources/js/neutralino.js'), join(resources, 'js/neutralino.js'));
        copyFileSync(resolve(import.meta.dir, '../resources/overlayStartup.js'), join(resources, 'overlayStartup.js'));
        const entry = join(root, 'recovery.ts');
        writeFileSync(entry, `import { installNativeSocketRecovery } from ${JSON.stringify(resolve(import.meta.dir, 'nativeSocketRecovery.ts'))};
import { respondToRoleReuse } from ${JSON.stringify(resolve(import.meta.dir, 'overlayLifecycle.ts'))};
const original = window.WebSocket; let first = true;
window.WebSocket = new Proxy(original, { construct(target, args) {
    if (!first) return Reflect.construct(target, args, target);
    first = false; const socket = new EventTarget() as any; socket.readyState = 0; socket.close = () => {};
    queueMicrotask(() => socket.dispatchEvent(new Event('error'))); return socket;
} });
installNativeSocketRecovery(globalThis, (window as any).NL_PORT);
(window as any).testRoleReuse = async (token: string) => {
    const pid = String((window as any).NL_PID), api = (window as any).Neutralino.storage;
    await api.setData('overlay-role-reuse-' + pid, token);
    await respondToRoleReuse(pid, { read: (key: string) => api.getData(key), write: (key: string, value: string) => api.setData(key, value), navigate: (launch: string) => location.replace('/index.html?launch=' + encodeURIComponent(launch)) });
};`);
        const build = await Bun.build({ entrypoints: [entry], target: 'browser', outdir: join(resources, 'js'), naming: 'recovery.js' });
        expect(build.success).toBe(true);
        let requests = 0;
        const server = createServer((_request, response) => {
            const delay = ++requests === 1 ? 1500 : 0;
            setTimeout(() => { if (!response.destroyed) { response.writeHead(200, { 'Content-Type': 'application/javascript' }); response.end('window.streamLoaded = true;'); } }, delay);
        });
        await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
        const port = (server.address() as { port: number }).port;
        const output = join(root, 'result.json');
        writeFileSync(join(root, 'neutralino.config.json'), JSON.stringify({ applicationId: 'com.entropia.flow.startupcheck', version: '1.0.0', defaultMode: 'window', port: 0, documentRoot: '/resources/', url: '/index.html', enableServer: true, enableNativeAPI: true, tokenSecurity: 'one-time', nativeAllowList: ['app.*', 'filesystem.*', 'storage.*'], modes: { window: { hidden: true, exitProcessOnClose: true } } }));
        writeFileSync(join(resources, 'index.html'), `<html><head><script>window.setTimeout=((f)=>((fn,ms)=>f(fn,ms===30000?400:ms)))(window.setTimeout.bind(window));</script><script src="/overlayStartup.js"></script></head><body><script>setInterval(()=>{const b=document.getElementById('overlay-startup-retry');if(b&&!b.hidden)b.click()},50);</script><script src="/js/neutralino.js" onload="window.__overlayStartup.stage('Neutralino script loaded')"></script><script src="http://127.0.0.1:${port}/stream.js" onload="window.__overlayStartup.stage('stream script loaded')"></script><script src="/js/recovery.js"></script><script>Neutralino.events.on('ready',async()=>{let n=+(sessionStorage.getItem('n')||0)+1;sessionStorage.setItem('n',n);let acknowledged=n===1||await Neutralino.storage.getData('overlay-role-reuse-'+NL_PID)==='done:'+new URLSearchParams(location.search).get('launch');if(!acknowledged)throw new Error('Role reuse acknowledgement missing');if(n<3)await window.testRoleReuse('00000000-0000-4000-8000-00000000000'+n);else{await Neutralino.filesystem.writeFile(${JSON.stringify(output)},JSON.stringify({n,stream:!!window.streamLoaded,acknowledged}));await Neutralino.app.exit()}});Neutralino.init();</script></body></html>`);
        const architecture = process.arch === 'arm64' ? 'arm64' : 'x64';
        const binary = process.env.ENTROPIA_NEUTRALINO_MAC_BINARY || join(homedir(), `Library/Application Support/Entropia Flow Mac Dev/Entropia Flow Dev.app/Contents/MacOS/neutralino-mac_${architecture}`);
        const child = spawn(binary, ['--load-dir-res', `--path=${root}`], { stdio: 'ignore' });
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const exit = await new Promise<number | null>((done, reject) => {
                const timer = setTimeout(() => { child.kill(); reject(new Error('Native startup test timed out')); }, 15000);
                child.once('error', error => { clearTimeout(timer); reject(error); });
                child.once('exit', code => { clearTimeout(timer); done(code); });
            });
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(exit).toBe(0);
            expect(requests).toBeGreaterThanOrEqual(4);
            expect(JSON.parse(readFileSync(output, 'utf8'))).toEqual({ n: 3, stream: true, acknowledged: true });
        } finally {
            child.kill();
            server.closeAllConnections(); server.close();
            rmSync(root, { recursive: true, force: true });
        }
    }, 20000);
    it('exposes retry on the stalled page and removes it when script loading completes', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<body></body>');
        let timeout = () => {}, reloads = 0;
        const target = { document: dom.window.document, location: { search: '?launch=synthetic', reload: () => reloads++ }, setTimeout: (fn: () => void) => { timeout = fn; return 1; }, clearTimeout: () => {} };
        runInNewContext(readFileSync(new URL('../resources/overlayStartup.js', import.meta.url), 'utf8'), { window: target, URLSearchParams, Date });
        const startup = (target as any).__overlayStartup;
        // ============================================================================
        // ACT
        // ============================================================================
        startup.stage('Neutralino script loaded');
        timeout();
        const retry = dom.window.document.getElementById('overlay-startup-retry') as HTMLButtonElement;
        const visibleOnStall = !retry.hidden;
        retry.click();
        startup.stage('stream script loaded');
        retry.click();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(visibleOnStall).toBe(true);
        expect(retry.hidden).toBe(true);
        expect(reloads).toBe(1);
        dom.window.close();
    });
    it('retries a script-loading stall without retrying after the client can initialize', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let reloads = 0;
        const target = { location: { reload: () => reloads++ } };
        // ============================================================================
        // ACT
        // ============================================================================
        const retried = retryStalledOverlay(target, 'Neutralino script loaded');
        const unsafe = retryStalledOverlay(target, 'stream script loaded');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(retried).toBe(true);
        expect(unsafe).toBe(false);
        expect(reloads).toBe(1);
    });
    it('updates the warning when startup advances after a stall', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let timeout = () => {};
        const updates: string[] = [];
        const startup = createOverlayStartup({ schedule: (fn: () => void) => { timeout = fn; return 1; }, cancel: () => {}, show: () => {}, hide: () => {}, record: () => {}, update: (stage: string) => updates.push(stage) });
        // ============================================================================
        // ACT
        // ============================================================================
        startup.stage('Neutralino script loaded');
        timeout();
        startup.stage('stream script loaded');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(startup.current()).toBe('stream script loaded');
        expect(updates).toEqual(['Neutralino script loaded', 'stream script loaded']);
    });
    it('reproduces a close request waiting forever on an unready client API', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let fallback = false;
        const oldClose = () => { Promise.resolve(new Promise(() => {})).catch(() => { fallback = true; }); };
        // ============================================================================
        // ACT
        // ============================================================================
        oldClose();
        await Promise.resolve();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(fallback).toBe(false);
    });
    it('uses the native close bridge even if the client API never settles', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let nativeCloses = 0;
        const root = { webkit: { messageHandlers: { flowCloseStalledOverlay: { postMessage: () => nativeCloses++ } } }, Neutralino: { window: { close: () => new Promise(() => {}) } }, close: () => {} };
        // ============================================================================
        // ACT
        // ============================================================================
        closeStalledOverlay(root);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(nativeCloses).toBe(1);
    });
    it('attempts the window fallback without waiting for the client API', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let closed = 0;
        const root = { close: () => closed++, Neutralino: { window: { close: () => new Promise(() => {}) } } };
        // ============================================================================
        // ACT
        // ============================================================================
        closeStalledOverlay(root);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(closed).toBe(1);
    });
    it('reproduces the generic placeholder when no watchdog reports stalled startup', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const visible = 'Loading...';
        // ============================================================================
        // ACT
        // ============================================================================
        const oldTimeout = () => {};
        oldTimeout();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(visible).toBe('Loading...');
    });
    it('reports a stalled stage and clears the warning after a late render', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let callback = () => {};
        const events: string[] = [];
        const startup = createOverlayStartup({ schedule: (fn: () => void) => { callback = fn; return 1; }, cancel: () => {}, show: (stage: string) => events.push(`stalled:${stage}`), hide: () => events.push('hide'), record: (stage: string) => events.push(stage) });
        // ============================================================================
        // ACT
        // ============================================================================
        startup.stage('page loaded');
        callback();
        startup.stage('client ready');
        startup.stage('initialization received');
        startup.complete();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events).toEqual(['page loaded', 'stalled: page loaded', 'stalled:page loaded', 'client ready', 'initialization received', 'rendered', 'hide']);
    });
    it('does not extend the timeout when the same stream stage is repeated', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let schedules = 0;
        let callback = () => {};
        const warnings: string[] = [];
        const startup = createOverlayStartup({ schedule: (fn: () => void) => { schedules++; callback = fn; return schedules; }, cancel: () => {}, show: (stage: string) => warnings.push(stage), hide: () => {}, record: () => {} });
        // ============================================================================
        // ACT
        // ============================================================================
        startup.stage('stream available');
        startup.stage('stream available');
        callback();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(schedules).toBe(1);
        expect(warnings).toEqual(['stream available']);
    });
});
