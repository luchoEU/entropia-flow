import { sendMessageToMain } from './messages';
import type { OverlayGeometry } from './overlayLifecycle';

type InstanceAction = 'initialize-overlay';
type InstancePayload = { overlayId: string; layoutId: string; sourceOverlayId?: string; snapshotId?: string };
type GeometryAction = 'prepare' | 'remember';
type GeometryPayload = { layoutId: string; pid: number; overlayId?: string; chooserPosition?: { x: number; y: number }; geometry?: OverlayGeometry };

export interface OverlayRequestTransport {
    send(type: string, payload: unknown): Promise<void>;
    read(key: string): Promise<string>;
    remove(key: string): Promise<void>;
    sleep(ms: number): Promise<void>;
    now(): number;
    uuid(): string;
}

/** Wait for a backend acknowledgement before changing the visible overlay. */
export async function requestOverlayResult<T>(type: string, prefix: string, payload: object, transport: OverlayRequestTransport): Promise<T> {
    const requestId = transport.uuid();
    const key = `${prefix}-${requestId.replace(/-/g, '')}`;
    const deadline = transport.now() + 20000;
    try {
        await transport.send(type, { ...payload, requestId });
        while (transport.now() < deadline) {
            try {
                const reply = JSON.parse(await transport.read(key)) as { ok?: boolean; result?: T; error?: string };
                if (reply.error) throw new Error(reply.error);
                if (reply.ok !== true) throw new Error('Invalid overlay response.');
                return reply.result as T;
            } catch (error) {
                if ((error as { code?: string })?.code !== 'NE_ST_NOSTKEX') throw error;
            }
            await transport.sleep(100);
        }
        if (type === 'overlay-geometry-request' && (payload as { action?: string }).action === 'remember') {
            try { void Neutralino.debug?.log?.('Overlay close: acknowledgement timed out after delivery.').catch(() => {}); } catch { /* Optional diagnostics. */ }
            throw new Error('Could not confirm saving this layout before closing. Please try again.');
        }
        throw new Error('The client did not confirm the overlay operation.');
    } finally { await transport.remove(key).catch(() => {}); }
}

function transport(): OverlayRequestTransport {
    return {
        send: (type, payload) => sendMessageToMain(type, payload),
        read: key => Neutralino.storage.getData(key),
        remove: key => Neutralino.storage.setData(key, null!),
        sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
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
