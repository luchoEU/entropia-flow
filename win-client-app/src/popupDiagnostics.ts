import { clientDataPaths } from './clientDataPaths';

const MAX_POPUP_RECORDS = 100;
export function errorDescription(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (error && typeof error === 'object') {
        const value = error as { message?: unknown; code?: unknown };
        const message = typeof value.message === 'string' && value.message ? value.message : 'The operation failed.';
        return typeof value.code === 'string' && value.code ? `${message} (${value.code})` : message;
    }
    return String(error);
}
/** Preserve exactly what was displayed so the popup can be diagnosed later. */
export function popupDiagnostic(title: string, message: string, component: string, time = new Date().toISOString()): { time: string; component: string; title: string; description: string } {
    return { time, component: /^[a-z-]{1,40}$/.test(component) ? component : 'client', title: String(title), description: String(message) };
}

export interface PopupDiagnosticFiles {
    directory(): Promise<string>;
    ensure(path: string): Promise<void>;
    write(path: string, content: string): Promise<void>;
    list(path: string): Promise<string[]>;
    remove(path: string): Promise<void>;
    id(): string;
}

/** Unique records avoid cross-window write races; each writer prunes the shared oldest records. */
export async function writePopupDiagnostic(record: ReturnType<typeof popupDiagnostic>, files: PopupDiagnosticFiles): Promise<void> {
    const directory = await files.directory();
    await files.ensure(directory);
    const name = `popup-error-${Date.now().toString().padStart(13, '0')}-${files.id()}.json`;
    await files.write(`${directory}/${name}`, JSON.stringify(record, null, 2) + '\n');
    const names = (await files.list(directory)).filter(item => /^popup-error-\d{13}-[a-f0-9-]{36}\.json$/.test(item)).sort().reverse();
    await Promise.all(names.slice(MAX_POPUP_RECORDS).filter(item => item !== name).map(item => files.remove(`${directory}/${item}`).catch(() => {})));
}

function files(): PopupDiagnosticFiles {
    const ensure = async (path: string) => { try { await Neutralino.filesystem.createDirectory(path); } catch (error) { if (!(await Neutralino.filesystem.getStats(path).catch(() => undefined))?.isDirectory) throw error; } };
    return {
        directory: async () => {
            const base = (await clientDataPaths()).diagnostics;
            const directory = `${base}/popup-error`;
            await ensure(base);
            await ensure(directory);
            const entries = await Neutralino.filesystem.readDirectory(base);
            for (const entry of entries) {
                if (entry.type !== 'FILE' || !/^popup-error-\d{13}-[a-f0-9-]{36}\.json$/.test(entry.entry)) continue;
                const source = `${base}/${entry.entry}`, target = `${directory}/${entry.entry}`;
                try {
                    try { await Neutralino.filesystem.copy(source, target, { recursive: false, overwrite: false, skip: false }); }
                    catch (error) {
                        const [original, existing] = await Promise.all([Neutralino.filesystem.readFile(source), Neutralino.filesystem.readFile(target)]);
                        if (original !== existing) throw error;
                    }
                    await Neutralino.filesystem.remove(source);
                } catch { console.error('Could not migrate a popup diagnostic; the original was retained.'); }
            }
            return directory;
        },
        ensure,
        write: (path, content) => Neutralino.filesystem.writeFile(path, content),
        list: async path => (await Neutralino.filesystem.readDirectory(path)).filter(entry => entry.type === 'FILE').map(entry => entry.entry),
        remove: path => Neutralino.filesystem.remove(path),
        id: () => crypto.randomUUID(),
    };
}

export async function showLoggedPopup<T>(write: () => Promise<void>, show: () => Promise<T>, timeoutMs = 1000): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        await Promise.race([Promise.resolve().then(write).catch(() => {}), new Promise<void>(resolve => { timer = setTimeout(resolve, timeoutMs); })]);
    } finally { if (timer) clearTimeout(timer); }
    return show();
}

export function showPopupError(title: string, error: unknown, component: string, choice?: Neutralino.os.MessageBoxChoice, icon?: Neutralino.os.Icon): Promise<string> {
    const message = typeof error === 'string' ? error : errorDescription(error);
    const record = popupDiagnostic(title, message, component);
    return showLoggedPopup(() => writePopupDiagnostic(record, files()), () => Neutralino.os.showMessageBox(title, message, choice, icon));
}

export function recordPopupError(title: string, message: string, component: string): Promise<void> {
    return writePopupDiagnostic(popupDiagnostic(title, message, component), files());
}
