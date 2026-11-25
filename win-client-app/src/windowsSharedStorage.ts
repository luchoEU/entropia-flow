import { clientDataPaths } from './clientDataPaths';

type SharedStorageFiles = {
    readFile(path: string): Promise<string>;
    writeFile(path: string, data: string): Promise<unknown>;
    move(source: string, destination: string): Promise<unknown>;
    remove(path: string): Promise<unknown>;
    getStats(path: string): Promise<unknown>;
    readDirectory(path: string): Promise<{ entry: string; type: string }[]>;
};

const missing = (error: unknown) => ['NE_FS_NOPATHE', 'NE_FS_NOPAT', 'ENOENT'].includes((error as { code?: string })?.code ?? '');
const storageError = (code: string) => ({ code, message: code });

export function createWindowsSharedStorage(directory: () => Promise<string>, fs: SharedStorageFiles) {
    const pathFor = async (key: string) => {
        if (!/^[A-Za-z0-9_-]{1,50}$/.test(key)) throw storageError('NE_ST_INVSTKY');
        return `${(await directory()).replace(/[\\/]+$/, '')}/${key}.neustorage`;
    };
    const remove = async (key: string) => {
        const path = await pathFor(key);
        try { await fs.getStats(path); } catch (error) { if (missing(error)) return; throw error; }
        try { await fs.remove(path); } catch (error) { if (!missing(error)) throw error; }
    };
    const getKeys = async () => (await fs.readDirectory(await directory())).filter(item => item.type === 'FILE' && /^[A-Za-z0-9_-]{1,50}\.neustorage$/.test(item.entry)).map(item => item.entry.slice(0, -'.neustorage'.length));
    return {
        getData: async (key: string) => {
            const path = await pathFor(key);
            let value: string;
            try { value = await fs.readFile(path); } catch (error) {
                if (missing(error)) throw storageError('NE_ST_NOSTKEX');
                // Some versions report a generic read error for a missing file.
                try { await fs.getStats(path); } catch (statError) { if (missing(statError)) throw storageError('NE_ST_NOSTKEX'); throw statError; }
                throw error;
            }
            // Some native implementations return an empty string for a missing
            // file. Check only that ambiguous case; nonempty reads prove it exists.
            if (value === '') try { await fs.getStats(path); } catch (error) { if (missing(error)) throw storageError('NE_ST_NOSTKEX'); throw error; }
            return value;
        },
        setData: async (key: string, data: string | null) => {
            if (data === null) return remove(key);
            const path = await pathFor(key);
            // Rename a unique sibling so other windows never read a partial write.
            const temporary = `${path}.${crypto.randomUUID()}.tmp`;
            let replacing = false;
            try {
                await fs.writeFile(temporary, data);
                replacing = true;
                await fs.move(temporary, path);
            } catch (error) {
                let exists = true;
                try {
                    try { await fs.getStats(temporary); } catch (statError) { if (missing(statError)) exists = false; else throw statError; }
                    if (exists) try { await fs.remove(temporary); } catch (removeError) { if (!missing(removeError)) throw removeError; }
                } catch (cleanupError) {
                    const failure = new Error(`Storage write failed and its temporary file could not be removed: ${String(cleanupError)}`) as Error & { cause?: unknown };
                    failure.cause = error;
                    throw failure;
                }
                if (replacing && !exists) {
                    const failure = new Error('Storage replacement outcome is unknown.') as Error & { cause?: unknown };
                    failure.cause = error;
                    throw failure;
                }
                throw error;
            }
        },
        removeData: remove,
        getKeys,
        clear: async () => { for (const key of await getKeys()) await remove(key); },
    };
}

export function installWindowsSharedStorage(): void {
    if (NL_OS !== 'Windows' && NL_OS !== 'Darwin') return;
    let cached: Promise<string> | undefined;
    const directory = () => cached ??= clientDataPaths().then(paths => paths.storage);
    Object.assign(Neutralino.storage, createWindowsSharedStorage(directory, Neutralino.filesystem));
}

if (typeof NL_OS !== 'undefined' && typeof Neutralino !== 'undefined') installWindowsSharedStorage();
