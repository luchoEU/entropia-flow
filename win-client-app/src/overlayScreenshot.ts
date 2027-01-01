import type { OverlayScreenshotResult } from '../../chrome-extension/src/view/services/geminiService';
import { RELAY_PATH } from './const';

type Instance = { pid: number; overlayId: string };
type CommandResult = { exitCode: number; stdOut: string };
export type ScreenshotStorage = { read(key: string): Promise<string | undefined>; write(key: string, value: string | null): Promise<void> };
type CaptureRequest = { token: string; layoutId: string; overlayId: string; deadline: number; kind?: 'screenshot' | 'html' | 'variables'; names?: string[] };
const requestKey = (pid: number) => `overlay-capture-${pid}`;
const resultKey = (token: string) => `ocap-${token}`;
const storageErrorCodes = new Set(['NE_ST_INVSTKY', 'NE_ST_NOSTKEX', 'NE_ST_STKEYWE', 'NE_ST_STKEYRE', 'NE_ST_NOSTDIR', 'NE_ST_NOTOK']);

/** Neutralino rejects with plain objects whose messages may contain private paths. */
function inspectionStorageError(kind: CaptureRequest['kind'], stage: 'request write' | 'response read', error: unknown): Error {
    const code = (error as { code?: unknown } | null)?.code;
    const detail = typeof code === 'string' && storageErrorCodes.has(code) ? ` (${code})` : '';
    return new Error(`Overlay ${kind === 'screenshot' ? 'capture' : 'inspection'} storage ${stage} failed${detail}.`);
}

/** Ask the local WebKit view to snapshot itself without screen-recording access. */
export function captureMacWebView(token: string, view: Window): Promise<string> {
    const handler = (view as any).webkit?.messageHandlers?.flowCaptureOverlay;
    if (!handler || typeof handler.postMessage !== 'function') return Promise.reject(new Error('Overlay screenshot support is unavailable.'));
    return new Promise((resolve, reject) => {
        const finish = (error?: string, data?: string) => {
            clearTimeout(timer); view.removeEventListener('flow-overlay-snapshot', receive);
            if (error || !data) reject(new Error(error || 'Overlay image is unavailable.')); else resolve(data);
        };
        const receive = (event: Event) => {
            const detail = (event as CustomEvent).detail;
            if (!detail || detail.token !== token) return;
            finish(typeof detail.error === 'string' ? detail.error : undefined, typeof detail.data === 'string' ? detail.data : undefined);
        };
        const timer = setTimeout(() => finish('Overlay capture timed out.'), 8000);
        view.addEventListener('flow-overlay-snapshot', receive);
        try { handler.postMessage(token); } catch { finish('Overlay capture request to WebKit failed.'); }
    });
}

/** The main client waits for one specific overlay to return a transient image. */
export async function requestMacSnapshot(target: Instance, layoutId: string, storage: ScreenshotStorage,
    wake: () => void, now: () => number = Date.now, sleep: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms))): Promise<string> {
    return requestOverlayData(target, layoutId, 'screenshot', storage, wake, now, sleep);
}

export async function requestRenderedOverlay(target: Instance, layoutId: string, storage: ScreenshotStorage,
    wake: () => void, now: () => number = Date.now, sleep: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms))): Promise<string> {
    return requestOverlayData(target, layoutId, 'html', storage, wake, now, sleep);
}

export async function requestOverlayData(target: Instance, layoutId: string, kind: 'screenshot' | 'html' | 'variables', storage: ScreenshotStorage,
    wake: () => void, now: () => number = Date.now, sleep: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms)), names?: string[]): Promise<string> {
    const token = crypto.randomUUID();
    const request: CaptureRequest = { token, layoutId, overlayId: target.overlayId, deadline: now() + 10000, kind, names };
    try { await storage.write(requestKey(target.pid), JSON.stringify(request)); }
    catch (error) { throw inspectionStorageError(kind, 'request write', error); }
    wake();
    try {
        while (now() < request.deadline) {
            let raw: string | undefined;
            try { raw = await storage.read(resultKey(token)); }
            catch (error) { throw inspectionStorageError(kind, 'response read', error); }
            if (raw) {
                const result = JSON.parse(raw) as { data?: unknown; error?: unknown };
                if (typeof result.error === 'string' && result.error) throw new Error(result.error);
                if (typeof result.data !== 'string') throw new Error('Overlay image is unavailable.');
                return result.data;
            }
            await sleep(100);
        }
        throw new Error('Overlay capture timed out.');
    } finally {
        const pending = await storage.read(requestKey(target.pid)).catch(() => undefined);
        if (pending) { try { if ((JSON.parse(pending) as CaptureRequest).token === token) await storage.write(requestKey(target.pid), null); } catch { /* A malformed or changed request is not ours to remove. */ } }
        await storage.write(resultKey(token), null).catch(() => {});
    }
}

/** An overlay responds only while the requested identity remains selected. */
export async function respondToMacSnapshot(pid: number, identity: () => { layoutId: string; overlayId: string }, storage: ScreenshotStorage,
    capture: (token: string) => Promise<string>, now: () => number = Date.now, renderedHtml?: () => string, variables?: (names: string[]) => string): Promise<void> {
    const key = requestKey(pid), raw = await storage.read(key);
    if (!raw) return;
    let request: CaptureRequest;
    try { request = JSON.parse(raw); } catch { await storage.write(key, null); return; }
    if (typeof request.token !== 'string' || !/^[a-f0-9-]{36}$/i.test(request.token) || typeof request.layoutId !== 'string' || typeof request.overlayId !== 'string' || (request.kind !== undefined && request.kind !== 'screenshot' && request.kind !== 'html' && request.kind !== 'variables') || !Number.isFinite(request.deadline) || request.deadline <= now() || request.deadline > now() + 15000) { await storage.write(key, null); return; }
    await storage.write(key, null);
    const matches = () => { const current = identity(); return current.layoutId === request.layoutId && current.overlayId === request.overlayId; };
    let result: { data?: string; error?: string };
    try {
        if (!matches()) throw new Error('The overlay changed before capture.');
        const data = request.kind === 'variables' ? (variables && Array.isArray(request.names) && request.names.length > 0 && request.names.length <= 20 && request.names.every(name => typeof name === 'string' && name.length <= 200) ? variables(request.names) : (() => { throw new Error('Variable inspection is unavailable.'); })()) : request.kind === 'html' ? (renderedHtml ? renderedHtml() : (() => { throw new Error('Rendered HTML is unavailable.'); })()) : await capture(request.token);
        if (!matches()) throw new Error('The overlay changed during capture.');
        result = { data };
    } catch (error) { result = { error: error instanceof Error ? error.message : 'Overlay capture failed.' }; }
    if (now() >= request.deadline) return;
    const reply = resultKey(request.token);
    await storage.write(reply, JSON.stringify({ ...result, deadline: request.deadline }));
    // Clean up a response if the requesting client closes before reading it.
    const cleanup = setTimeout(() => { void storage.write(reply, null).catch(() => {}); }, Math.max(0, request.deadline - now()) + 1000);
    (cleanup as any).unref?.();
}

/** Serialize the overlay DOM and accessible stylesheets without embedded image bytes. */
export function renderedOverlayHtml(document: Document): string {
    const root = document.querySelector('#entropia-flow-client-hover-area');
    if (!root) throw new Error('The rendered overlay is unavailable.');
    const clone = root.cloneNode(true) as HTMLElement;
    for (const element of [clone, ...Array.from(clone.querySelectorAll('*'))]) {
        for (const attribute of Array.from(element.attributes)) {
            if (/data:image\//i.test(attribute.value)) element.setAttribute(attribute.name, '[embedded image omitted]');
        }
    }
    const styles: string[] = [];
    let unavailableStylesheets = 0;
    for (const sheet of Array.from(document.styleSheets)) {
        try { styles.push(Array.from(sheet.cssRules).map(rule => rule.cssText).join('\n')); }
        catch { unavailableStylesheets++; }
    }
    const html = clone.outerHTML.replace(/data:image\/[^\s)"']+/gi, '[embedded image omitted]');
    const css = styles.join('\n').replace(/data:image\/[^\s)"']+/gi, '[embedded image omitted]');
    if (html.length + css.length > 500000) throw new Error('The rendered overlay is too large to inspect.');
    return JSON.stringify({ html, css, unavailableStylesheets });
}

export async function inspectRenderedOverlay(layoutId: string, overlayId: string | undefined, instances: (layoutId: string) => Instance[],
    read: (target: Instance, layoutId: string) => Promise<string>): Promise<unknown> {
    if (!layoutId || typeof layoutId !== 'string' || (overlayId !== undefined && typeof overlayId !== 'string')) return { error: 'Invalid overlay selection.' };
    const candidates = instances(layoutId).filter(item => overlayId === undefined || item.overlayId === overlayId);
    if (!candidates.length) return { error: 'No matching open overlay is available.' };
    if (candidates.length !== 1) return { error: 'Multiple overlays match; choose an overlay ID.', overlays: candidates.map(item => item.overlayId) };
    const target = candidates[0];
    try {
        const data = JSON.parse(await read(target, layoutId));
        if (!instances(layoutId).some(item => item.pid === target.pid && item.overlayId === target.overlayId)) return { error: 'The overlay changed during inspection.' };
        if (typeof data?.html !== 'string' || typeof data?.css !== 'string' || data.html.length + data.css.length > 500000) return { error: 'Rendered overlay data is invalid.' };
        return { type: 'rendered_overlay', layoutId, overlayId: target.overlayId, html: data.html, css: data.css, unavailableStylesheets: Number.isSafeInteger(data.unavailableStylesheets) ? data.unavailableStylesheets : 0, note: 'CSS includes accessible stylesheets; computed styles and inaccessible stylesheets are not included.' };
    } catch (error) { return { error: error instanceof Error ? error.message : 'Rendered overlay is unavailable.' }; }
}


/** Return bounded named values from the selected overlay's current render context. */
export function serializeOverlayVariables(data: Record<string, unknown> | undefined, names: string[]): string {
    if (!data) throw new Error('Overlay values are unavailable.');
    const values = names.map(name => {
        if (!Object.prototype.hasOwnProperty.call(data, name) || data[name] === undefined) return { name, status: 'unavailable' };
        try {
            const serialized = JSON.stringify(data[name]);
            if (serialized === undefined) return { name, status: 'unavailable' };
            return serialized.length > 12000 ? { name, status: 'available', value: serialized.slice(0, 12000), truncated: true } : { name, status: 'available', value: JSON.parse(serialized), truncated: false };
        } catch { return { name, status: 'unavailable' }; }
    });
    return JSON.stringify({ values });
}

export async function inspectOverlayVariables(layoutId: string, overlayId: string | undefined, names: string[], instances: (id: string) => Instance[], read: (target: Instance, id: string, names: string[]) => Promise<string>): Promise<unknown> {
    if (!layoutId || !Array.isArray(names) || !names.length || names.length > 20 || !names.every(n => typeof n === 'string' && n.length > 0 && n.length <= 200) || (overlayId !== undefined && typeof overlayId !== 'string')) return { error: 'A layout ID and 1–20 variable names are required.' };
    const candidates = instances(layoutId).filter(item => overlayId === undefined || item.overlayId === overlayId);
    if (!candidates.length) return { error: 'No matching open overlay is available.' };
    if (candidates.length !== 1) return { error: 'Multiple overlays match; choose an overlay ID.', overlays: candidates.map(item => item.overlayId) };
    const target = candidates[0];
    try {
        const result = JSON.parse(await read(target, layoutId, names));
        if (!instances(layoutId).some(item => item.pid === target.pid && item.overlayId === target.overlayId)) return { error: 'The overlay changed during inspection.' };
        if (!Array.isArray(result.values)) return { error: 'Overlay values are invalid.' };
        return { type: 'overlay_variables', layoutId, overlayId: target.overlayId, values: result.values };
    } catch (error) { return { error: error instanceof Error ? error.message : 'Overlay values are unavailable.' }; }
}

/** Remove abandoned capture replies left by an interrupted client. */
export async function clearExpiredSnapshots(keys: string[], storage: ScreenshotStorage, now: number): Promise<void> {
    for (const key of keys.filter(name => /^ocap-[a-f0-9-]{36}$/i.test(name))) {
        const raw = await storage.read(key);
        if (!raw) continue;
        let deadline = 0;
        try { deadline = Number(JSON.parse(raw).deadline) || 0; } catch { /* Invalid responses are stale. */ }
        if (deadline <= now || deadline > now + 60000) await storage.write(key, null);
        else {
            const timer = setTimeout(() => { void storage.write(key, null).catch(() => {}); }, deadline - now + 1000);
            (timer as any).unref?.();
        }
    }
}

/** Capture only a currently registered overlay. Never fall back to a desktop crop. */
export async function captureOverlayScreenshot(
    layoutId: string, overlayId: string | undefined,
    instances: (layoutId: string) => Instance[], os: string, root: string,
    exec: (command: string) => Promise<CommandResult>, macCapture?: (target: Instance, layoutId: string) => Promise<string>,
    windowHandle?: (pid: number) => Promise<number>,
): Promise<OverlayScreenshotResult | { error: string; overlays?: string[] }> {
    if (!layoutId || typeof layoutId !== 'string' || (overlayId !== undefined && typeof overlayId !== 'string')) return { error: 'Invalid overlay selection.' };
    const candidates = instances(layoutId);
    const selected = overlayId === undefined ? candidates : candidates.filter(item => item.overlayId === overlayId);
    if (!selected.length) return { error: 'No matching open overlay is available.' };
    if (selected.length !== 1) return { error: 'Multiple overlays match; choose an overlay ID.', overlays: selected.map(item => item.overlayId) };
    const target = selected[0];
    if (!Number.isSafeInteger(target.pid) || target.pid <= 1) return { error: 'Overlay window is unavailable.' };
    let command: string;
    if (os === 'Darwin') {
        if (!macCapture) return { error: 'Overlay capture is unavailable.' };
        let data: string;
        try { data = await macCapture(target, layoutId); }
        catch (error) { return { error: error instanceof Error ? error.message : 'Overlay capture failed.' }; }
        if (data.length > 12 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return { error: 'Overlay capture returned an invalid image.' };
        if (!instances(layoutId).some(item => item.pid === target.pid && item.overlayId === target.overlayId)) return { error: 'The overlay changed during capture.' };
        return { type: 'overlay_screenshot', mimeType: 'image/png', data, layoutId, overlayId: target.overlayId };
    }
    else if (os === 'Windows') {
        const path = root.replace(/\//g, '\\').replace(/\\+$/, '') + '\\' + RELAY_PATH;
        if (!/^(?:[A-Za-z]:\\|\\\\)/.test(path) || /["%!?\r\n]/.test(path)) return { error: 'Overlay capture path is invalid.' };
        const handle = await windowHandle?.(target.pid).catch(() => undefined);
        if (!Number.isSafeInteger(handle) || handle! <= 0) return { error: 'Overlay window is unavailable.' };
        command = `"${path}" --capture-overlay ${handle}`;
    } else return { error: 'Overlay screenshots are unavailable on this platform.' };
    let result: CommandResult;
    try { result = await exec(command); }
    catch { return { error: 'Overlay capture failed.' }; }
    if (result.exitCode !== 0) return { error: 'Overlay capture failed or the window is unavailable.' };
    const data = result.stdOut.trim();
    if (data.length > 12 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return { error: 'Overlay capture returned an invalid image.' };
    if (!instances(layoutId).some(item => item.pid === target.pid && item.overlayId === target.overlayId)) return { error: 'The overlay changed during capture.' };
    return { type: 'overlay_screenshot', mimeType: 'image/png', data, layoutId, overlayId: target.overlayId };
}
