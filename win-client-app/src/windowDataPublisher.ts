import { STORE_VER } from './const';
import { interpolate } from './utils';

/** Stream publications are complete snapshots; nested values absent from one are gone. */
function receiveStreamSnapshot<T extends object>(current: T, snapshot: Partial<T>): T {
    return { ...current, ...snapshot };
}

/** Publish each channel's data and version in order, without blocking other channels. */
class WindowDataPublisher {
    private readonly pending = new Map<string, Promise<void>>();
    constructor(private readonly write: (key: string, value: string) => Promise<void>) {}
    send(name: string, version: number, data: unknown): Promise<void> {
        const serialized = JSON.stringify(data);
        const previous = this.pending.get(name) ?? Promise.resolve();
        const current = previous.catch(() => {}).then(async () => {
            await this.write(name, serialized);
            await this.write(interpolate(STORE_VER, name), version.toString());
        });
        this.pending.set(name, current);
        void current.then(() => { if (this.pending.get(name) === current) this.pending.delete(name); }, () => { if (this.pending.get(name) === current) this.pending.delete(name); });
        return current;
    }
}
export { WindowDataPublisher, receiveStreamSnapshot };
