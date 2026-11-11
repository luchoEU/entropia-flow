import { writeDebug } from './layoutDebug';

type DeliveryPath = 'direct' | 'storage';
type EventDetails = { at: number; path?: DeliveryPath; count?: number; outcome?: string };
type Pending = { events: Record<string, EventDetails>; timer?: ReturnType<typeof setTimeout>; writes: Promise<void> };
const requestIdPattern = /^[0-9a-f-]{36}$/i;
const pending = new Map<string, Pending>();

/** Record correlation-safe boundaries in small, non-blocking per-process batches. */
export function recordConversationDelivery(payload: any, event: string, details: { path?: DeliveryPath; at?: number; count?: number; outcome?: string } = {}): void {
    if (typeof payload?.id !== 'string' || !payload.id || typeof payload?.timing?.requestId !== 'string' || !requestIdPattern.test(payload.timing.requestId) || !Number.isFinite(payload?.timing?.submittedAt)) return;
    if (!/^[a-z-]{1,60}$/.test(event)) return;
    const requestId = payload.timing.requestId;
    const origin = event.startsWith('sender-') ? 'sender' : event.startsWith('status-') && event.endsWith('-displayed') ? 'display' : event.startsWith('status-') ? 'status' : 'main';
    const mapKey = `${payload.id}:${requestId}:${origin}`;
    let group = pending.get(mapKey);
    if (!group) {
        group = { events: {}, writes: Promise.resolve() }; pending.set(mapKey, group);
        if (pending.size > 512) { const oldest = pending.keys().next().value; if (oldest) pending.delete(oldest); }
    }
    group.events[event] = { at: details.at ?? Date.now(), ...(details.path ? { path: details.path } : {}), ...(Number.isSafeInteger(details.count) && details.count! >= 0 ? { count: details.count } : {}), ...(details.outcome && /^[a-z-]{1,30}$/.test(details.outcome) ? { outcome: details.outcome } : {}) };
    if (group.timer) clearTimeout(group.timer);
    const current = group;
    group.timer = setTimeout(() => {
        current.timer = undefined;
        const record = { source: 'conversation delivery', requestId, origin, events: { ...current.events } };
        current.writes = current.writes.then(() => writeDebug(payload.id, 'activity', `delivery-${requestId}-${origin}`, record, '', false, payload.timing.submittedAt)).catch(() => {});
    }, 100);
}
