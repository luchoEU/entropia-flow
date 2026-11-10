import type IStorageArea from '../../chrome-extension/src/chrome/IStorageArea';
import { STORAGE_VIEW_STREAM } from '../../chrome-extension/src/common/const';

type CatalogTiming = { state: 'pending' | 'complete' | 'failed'; phase: string; elapsedMs: number; durations: Record<string, number> };
type CatalogTimingOptions = { report(record: CatalogTiming): void; pendingMs?: number; slowMs?: number };
let catalogReports = 0;

interface KeyValueStorage {
    getData(key: string): Promise<string>;
    setData(key: string, value: string | null): Promise<void>;
    getKeys(): Promise<string[]>;
}

/** Stores shared extension data in an isolated Neutralino storage namespace. */
class StandaloneStorage implements IStorageArea {
    private readonly prefix: Promise<string>;

    constructor(private readonly storage: KeyValueStorage, namespace: string, private readonly catalogTiming?: CatalogTimingOptions) {
        if (!namespace) throw new Error('A storage namespace is required');
        this.prefix = this.hash(namespace).then(hash => `sa_${hash}_`);
    }

    private async hash(value: string): Promise<string> {
        const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
        return Array.from(new Uint8Array(bytes).slice(0, 10), byte => byte.toString(16).padStart(2, '0')).join('');
    }

    private async key(name: string): Promise<string> {
        return (await this.prefix) + await this.hash(name);
    }

    async get(name: string): Promise<unknown> {
        if (name !== STORAGE_VIEW_STREAM) {
            try { return JSON.parse(await this.storage.getData(await this.key(name))); }
            catch (error) { if ((error as { code?: string })?.code === 'NE_ST_NOSTKEX') return undefined; throw error; }
        }
        const started = performance.now();
        const durations: Record<string, number> = {};
        let phase = 'hash', pending = false;
        const report = (state: CatalogTiming['state']) => {
            if (!this.catalogTiming && catalogReports++ >= 512) return;
            const record = { state, phase, elapsedMs: Math.round(performance.now() - started), durations: { ...durations } };
            try {
                if (this.catalogTiming) this.catalogTiming.report(record);
                else void Neutralino.debug?.log?.(`Catalog read timing: ${JSON.stringify(record)}`).catch(() => {});
            } catch { /* Optional diagnostics. */ }
        };
        const timer = setTimeout(() => { pending = true; report('pending'); }, this.catalogTiming?.pendingMs ?? 5000);
        try {
            let at = performance.now();
            const key = await this.key(name);
            durations.hash = Math.round(performance.now() - at); phase = 'native-read'; at = performance.now();
            const raw = await this.storage.getData(key);
            durations['native-read'] = Math.round(performance.now() - at); phase = 'parse'; at = performance.now();
            const value = JSON.parse(raw);
            durations.parse = Math.round(performance.now() - at);
            if (pending || performance.now() - started >= (this.catalogTiming?.slowMs ?? 1000)) report('complete');
            return value;
        } catch (error) {
            if (pending || performance.now() - started >= (this.catalogTiming?.slowMs ?? 1000)) report('failed');
            if ((error as { code?: string })?.code === 'NE_ST_NOSTKEX') return undefined;
            throw error;
        } finally { clearTimeout(timer); }
    }

    async set(name: string, value: unknown): Promise<void> {
        const data = JSON.stringify(value);
        if (data === undefined) throw new Error('Storage values must be JSON serializable');
        await this.storage.setData(await this.key(name), data);
    }

    async remove(name: string): Promise<void> {
        await this.storage.setData(await this.key(name), null);
    }

    async clear(): Promise<void> {
        let keys: string[];
        try {
            keys = await this.storage.getKeys();
        } catch (error) {
            if ((error as { code?: string })?.code === 'NE_ST_NOSTDIR') return;
            throw error;
        }
        const prefix = await this.prefix;
        for (const key of keys.filter(key => key.startsWith(prefix))) {
            await this.storage.setData(key, null);
        }
    }
}

export { StandaloneStorage };
