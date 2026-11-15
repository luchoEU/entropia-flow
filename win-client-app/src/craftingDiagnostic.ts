import { clientDataPaths } from './clientDataPaths';

/** Record failures before the relay can create its own capture report. */
export async function saveCraftingPreflightFailure(stage: string, reason: string): Promise<string> {
    try {
        const paths = await clientDataPaths(), sep = paths.base.includes('\\') ? '\\' : '/';
        const dir = `${paths.diagnostics}${sep}crafting-scan-failure`;
        for (const path of [paths.base, paths.diagnostics, dir]) {
            try { await Neutralino.filesystem.createDirectory(path); }
            catch (error) { if (!(await Neutralino.filesystem.getStats(path).catch(() => null))?.isDirectory) throw error; }
        }
        const file = `${dir}${sep}client-failure.json`;
        await Neutralino.filesystem.writeFile(file, JSON.stringify({ time: new Date().toISOString(), stage, outcome: 'failure', error: reason.slice(0, 500) }, null, 2));
        return `Diagnostic saved at ${file}`;
    } catch { return 'Diagnostic could not be saved; check the client diagnostics directory permissions.'; }
}
