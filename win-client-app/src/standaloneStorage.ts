import type IStorageArea from '../../chrome-extension/src/chrome/IStorageArea';

interface KeyValueStorage {
    getData(key: string): Promise<string>;
    setData(key: string, value: string | null): Promise<void>;
    getKeys(): Promise<string[]>;
}

/** Stores shared extension data in an isolated Neutralino storage namespace. */
class StandaloneStorage implements IStorageArea {
    private readonly prefix: Promise<string>;

    constructor(private readonly storage: KeyValueStorage, namespace: string) {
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
        try {
            return JSON.parse(await this.storage.getData(await this.key(name)));
        } catch (error) {
            if ((error as { code?: string })?.code === 'NE_ST_NOSTKEX') return undefined;
            throw error;
        }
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
