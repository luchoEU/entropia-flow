import { STORE_VER } from './const';
import { interpolate } from './utils';
import { markPublicationTiming, type ItemActionTiming } from '../../chrome-extension/src/stream/itemActionTiming';

/** Stream publications are complete snapshots; nested values absent from one are gone. */
function receiveStreamSnapshot<T extends object>(current: T, snapshot: Partial<T>): T {
    return { ...current, ...snapshot };
}

/** Transport metadata is not stream data, including when a stream is empty. */
function stripDirectSnapshotMetadata(snapshot: any): any {
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return snapshot;
    const { __directEpoch, __directSequence, ...stream } = snapshot;
    return stream;
}

/** Publish each channel's data and version in order, without blocking other channels. */
class WindowDataPublisher {
    private readonly pending = new Map<string, Promise<void>>();
    constructor(private readonly write: (key: string, value: string) => Promise<void>) {}
    send(name: string, version: number, data: unknown, timing?: ItemActionTiming): Promise<void> {
        const start = performance.now();
        const serialized = JSON.stringify(data);
        markPublicationTiming(timing, 'serialize', performance.now() - start);
        const queued = performance.now();
        const previous = this.pending.get(name) ?? Promise.resolve();
        const current = previous.catch(() => {}).then(async () => {
            markPublicationTiming(timing, 'queue', performance.now() - queued);
            let started = performance.now();
            await this.write(name, serialized);
            markPublicationTiming(timing, 'snapshot-write', performance.now() - started);
            started = performance.now();
            await this.write(interpolate(STORE_VER, name), version.toString());
            markPublicationTiming(timing, 'version-write', performance.now() - started);
        });
        this.pending.set(name, current);
        void current.then(() => { if (this.pending.get(name) === current) this.pending.delete(name); }, () => { if (this.pending.get(name) === current) this.pending.delete(name); });
        return current;
    }
}
export { WindowDataPublisher, receiveStreamSnapshot, stripDirectSnapshotMetadata };
