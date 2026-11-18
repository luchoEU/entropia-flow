import { sendMessageToMain } from './messages';
import type { OverlayGeometry } from './overlayLifecycle';

type InstanceAction = 'initialize-overlay';
type InstancePayload = { overlayId: string; layoutId: string; sourceOverlayId?: string; snapshotId?: string };
type GeometryAction = 'prepare' | 'prepare-and-initialize' | 'remember';
type GeometryPayload = { layoutId: string; pid: number; overlayId?: string; chooserPosition?: { x: number; y: number }; geometry?: OverlayGeometry; openingTraceId?: string };

export interface OverlayRequestTransport {
    send(type: string, payload: unknown): Promise<void>;
    read(key: string): Promise<string>;
    remove(key: string): Promise<void>;
    sleep(ms: number): Promise<void>;
    wakeVersion?(): number;
    sleepUntilWake?(ms: number, version: number): Promise<void>;
    now(): number;
    uuid(): string;
}

/** A wake is advisory; a monotonically increasing version preserves read races. */
export class OverlayResultWake {
    version = 0;
    private readonly waiters = new Set<() => void>();
    notify(): void { this.version++; for (const finish of [...this.waiters]) finish(); }
    wait(ms: number, version: number): Promise<void> {
        if (this.version !== version) return Promise.resolve();
        return new Promise(resolve => {
            const finish = () => { clearTimeout(timer); this.waiters.delete(finish); resolve(); };
            const timer = setTimeout(finish, ms);
            this.waiters.add(finish);
        });
    }
}
const resultWake = new OverlayResultWake();
export function notifyOverlayResultWake(): void { resultWake.notify(); }

/** Native storage can report a missing key as a file read failure. */
export async function readOverlayResult(key: string, storage: { getData(key: string): Promise<string>; getKeys(): Promise<string[]> }): Promise<string> {
    try { return await storage.getData(key); }
    catch (error) {
        if ((error as { code?: string })?.code !== 'NE_FS_FILRDER') throw error;
        if (!(await storage.getKeys()).includes(key)) throw { code: 'NE_ST_NOSTKEX' };
        // The acknowledgement may have appeared between the read and listing.
        try { return await storage.getData(key); } catch { throw error; }
    }
}

/** Wait for a backend acknowledgement before changing the visible overlay. */
export async function requestOverlayResult<T>(type: string, prefix: string, payload: object, transport: OverlayRequestTransport): Promise<T> {
    const requestId = transport.uuid();
    const key = `${prefix}-${requestId.replace(/-/g, '')}`;
    const isClose = type === 'overlay-geometry-request' && (payload as { action?: string }).action === 'remember';
    let deliveryUnknown = false;
    try {
        const reconnectDeadline = transport.now() + 20000;
        while (true) {
            try { await transport.send(type, { ...payload, requestId }); break; }
            catch (error) {
                if (isClose && error instanceof Error && error.message === 'A previous direct command has an unknown outcome. Reconnect before making another change.') {
                    if (transport.now() >= reconnectDeadline) throw new Error('Could not reconnect to save this layout before closing. Please try again.');
                    await transport.sleep(Math.min(100, reconnectDeadline - transport.now()));
                    continue;
                }
                if (!isClose || !(error instanceof Error) || error.message !== 'The direct command outcome is unknown.') throw error;
                deliveryUnknown = true;
                break;
            }
        }
        let deadline = transport.now() + 20000;
        const hardDeadline = transport.now() + 120000;
        let lastProgress: number | undefined;
        while (transport.now() < deadline && (!isClose || transport.now() < hardDeadline)) {
            const wakeVersion = transport.wakeVersion?.();
            const wait = () => wakeVersion !== undefined && transport.sleepUntilWake ? transport.sleepUntilWake(100, wakeVersion) : transport.sleep(100);
            try {
                const raw = await transport.read(key);
                let reply: { ok?: boolean; result?: T; error?: string; pending?: number };
                try { reply = JSON.parse(raw); }
                catch (error) {
                    if (!isClose || !(error instanceof SyntaxError)) throw error;
                    await wait();
                    continue;
                }
                if (reply.error) throw new Error(reply.error);
                if (isClose && Number.isSafeInteger(reply.pending) && reply.pending! >= 0) {
                    if (reply.pending !== lastProgress) { lastProgress = reply.pending; deadline = transport.now() + 20000; }
                    await wait();
                    continue;
                }
                if (reply.ok !== true) throw new Error('Invalid overlay response.');
                return reply.result as T;
            } catch (error) {
                if ((error as { code?: string })?.code !== 'NE_ST_NOSTKEX') throw error;
            }
            await wait();
        }
        if (isClose) {
            try { void Neutralino.debug?.log?.('Overlay close: acknowledgement timed out after delivery.').catch(() => {}); } catch { /* Optional diagnostics. */ }
            if (deliveryUnknown) throw new Error('The close save outcome is unknown. Please try again after the client reconnects.');
            throw new Error('Could not confirm saving this layout before closing. Please try again.');
        }
        throw new Error('The client did not confirm the overlay operation.');
    } finally { await transport.remove(key).catch(() => {}); }
}

function transport(): OverlayRequestTransport {
    return {
        send: (type, payload) => sendMessageToMain(type, payload),
        read: key => readOverlayResult(key, Neutralino.storage),
        remove: key => Neutralino.storage.setData(key, null!),
        sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
        wakeVersion: () => resultWake.version,
        sleepUntilWake: (ms, version) => resultWake.wait(ms, version),
        now: () => Date.now(),
        uuid: () => crypto.randomUUID(),
    };
}

export function requestOverlayInstance(action: InstanceAction, payload: InstancePayload): Promise<void> {
    return requestOverlayResult('overlay-instance-request', 'oi-r', { action, ...payload }, transport());
}

export function requestOverlayGeometry<T>(action: GeometryAction, payload: GeometryPayload): Promise<T> {
    return requestOverlayResult<T>('overlay-geometry-request', 'og-r', { action, ...payload }, transport());
}

export function requestConversationTarget(overlayId: string, layoutId: string, target: string, allowReadonly = false): Promise<void> {
    return requestOverlayResult('conversation-target-request', 'ct-r', { overlayId, layoutId, target, allowReadonly }, transport());
}

export function requestRoleSwitch(role: string, pid: number): Promise<void> {
    return requestOverlayResult('overlay-role-request', 'or-r', { role, pid }, transport());
}
