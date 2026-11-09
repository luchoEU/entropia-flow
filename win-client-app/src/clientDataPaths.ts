import { developmentClient } from './buildMode';

/** Resolve one shared data root for all windows and diagnostic producers. */
export async function clientDataPaths(development = developmentClient, root?: string, documents = () => Neutralino.os.getPath('documents')): Promise<{ base: string; storage: string; diagnostics: string }> {
    const location = (development ? (root ?? NL_PATH) : await documents()).replace(/[\\/]+$/, '');
    if (!location) throw new Error('Client data location is unavailable.');
    const base = development ? location : `${location}/Entropia Flow`;
    return { base, storage: `${base}/storage`, diagnostics: `${base}/diagnostics` };
}

/** Create new empty roots without changing existing files or importing another mode's data. */
export async function prepareClientDataPaths(paths: { base: string; storage: string; diagnostics: string }, fs: Pick<typeof Neutralino.filesystem, 'createDirectory' | 'getStats'>): Promise<void> {
    for (const path of [paths.base, paths.storage, paths.diagnostics]) {
        try { await fs.createDirectory(path); }
        catch (error) {
            const stats = await fs.getStats(path).catch(() => undefined);
            if (!stats?.isDirectory) throw error;
        }
    }
}
