import { clientDataPaths } from './clientDataPaths';

/** Neutralino storage keys must match /^[a-zA-Z-_0-9]{1,50}$/. */
const categories: Record<string, string> = { editing: 'e', voice: 'v', activity: 'a', update: 'u' };
const categoryNames: Record<string, string> = { e: 'editing', v: 'voice', a: 'activity', u: 'update' };
async function hash(value: string): Promise<string> {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(bytes).slice(0, 10), byte => byte.toString(16).padStart(2, '0')).join('');
}
async function prefix(id: string): Promise<string> { return `ld_${await hash(id)}_`; }
async function key(id: string, category: string, item: string): Promise<string> {
    const type = categories[category];
    if (!type) throw new Error('Invalid diagnostic category');
    return `${await prefix(id)}${type}_${await hash(item)}`;
}
function sanitize(value: unknown, secret = '', preserveFullText = false): string {
    let text = JSON.stringify(value, null, 2) ?? '';
    if (secret) text = text.split(secret).join('[redacted]');
    text = text.replace(/AIza[0-9A-Za-z_-]{30,}/g, '[redacted]')
        .replace(/([?&](?:key|api_key|token)=)[^&\s"\\]+/gi, '$1[redacted]')
        .replace(/Bearer\s+[^\s"\\]+/gi, 'Bearer [redacted]');
    return !preserveFullText && text.length > 200000 ? JSON.stringify({ truncated: true, preview: text.slice(0, 200000) }) : text;
}
const migrations = new Map<string, Promise<string>>();
async function diagnosticDirectory(): Promise<string | undefined> {
    if (typeof NL_OS === 'undefined') return undefined;
    if (NL_OS === 'Darwin' || NL_OS === 'Windows') {
        const base = (await clientDataPaths()).diagnostics;
        if (!migrations.has(base)) migrations.set(base, (async () => {
            const directory = `${base}/chat`;
            try { await Neutralino.filesystem.createDirectory(directory); }
            catch (error) { if (!(await Neutralino.filesystem.getStats(directory).catch(() => undefined))?.isDirectory) throw error; }
            const entries = await Neutralino.filesystem.readDirectory(base);
            for (const entry of entries) {
                if (entry.type !== 'FILE' || !/^ld_[a-f0-9]{20}_[evau]_[a-f0-9]{20}\.json$/.test(entry.entry)) continue;
                const source = `${base}/${entry.entry}`, target = `${directory}/${entry.entry}`;
                const existing = await Neutralino.filesystem.getStats(target).catch(() => undefined);
                const content = await Neutralino.filesystem.readFile(source);
                if (existing) {
                    if (existing.isDirectory || await Neutralino.filesystem.readFile(target) !== content) throw new Error(`Diagnostic migration conflict: ${entry.entry}`);
                } else await Neutralino.filesystem.writeFile(target, content);
                await Neutralino.filesystem.remove(source);
            }
            return directory;
        })().catch(error => { migrations.delete(base); throw error; }));
        return migrations.get(base)!;
    }
    return undefined;
}
async function diagnosticKeys(base: string): Promise<string[]> {
    const directory = await diagnosticDirectory();
    if (!directory) {
        try { return (await Neutralino.storage.getKeys()).filter(name => name.startsWith(base)); }
        catch (error) { if ((error as { code?: string })?.code === 'NE_ST_NOSTDIR') return []; throw error; }
    }
    const entries = await Neutralino.filesystem.readDirectory(directory);
    return entries.filter(entry => entry.type === 'FILE' && entry.entry.startsWith(base) && entry.entry.endsWith('.json')).map(entry => entry.entry.slice(0, -5));
}
async function readDiagnostic(name: string): Promise<string> {
    const directory = await diagnosticDirectory();
    return directory ? Neutralino.filesystem.readFile(`${directory}/${name}.json`) : Neutralino.storage.getData(name);
}
async function removeDiagnostic(name: string): Promise<void> {
    const directory = await diagnosticDirectory();
    if (directory) await Neutralino.filesystem.remove(`${directory}/${name}.json`);
    else await Neutralino.storage.setData(name, null!);
}
let diagnosticFailureReported = false;
type RequestLog = { record: Record<string, any>; writes: Promise<void>; submittedAt: number; session: Promise<string> };
const requestLogs = new Map<string, RequestLog>();

/** Each window owns one file for a request; queued writes merge its independent stages. */
function updateRequestDebug(id: string, requestId: string, source: 'main' | 'chat', section: string, value: unknown, submittedAt = Date.now(), secret = ''): Promise<void> {
    const identity = `${id}:${requestId}:${source}`;
    let entry = requestLogs.get(identity);
    if (!entry) {
        const session = (async () => {
            let marker = '';
            try { marker = await Neutralino.storage.getData(`ldc_${await hash(id)}`) || ''; }
            catch (error) { if (!['NE_ST_NOSTKEX', 'NE_ST_NOSTDIR'].includes((error as { code?: string })?.code ?? '')) throw error; }
            return hash(`${id}:${marker}`);
        })();
        entry = { record: { requestId, source }, writes: Promise.resolve(), submittedAt, session };
        requestLogs.set(identity, entry);
        if (requestLogs.size > 512) requestLogs.delete(requestLogs.keys().next().value!);
    }
    const current = entry;
    current.submittedAt = Math.min(current.submittedAt, submittedAt);
    current.record[section] = JSON.parse(sanitize(value, secret, true));
    current.writes = current.writes.catch(() => {}).then(async () => {
        current.record.sessionId = await current.session;
        await writeDebug(id, 'activity', `request-${requestId}-${source}`, current.record, '', true, current.submittedAt);
    });
    return current.writes;
}
async function writeDebug(id: string, category: string, item: string, value: unknown, secret = '', preserveFullText = false, submittedAt?: number): Promise<void> {
    try {
        const name = await key(id, category, item);
        const marker = submittedAt === undefined ? undefined : `ldc_${await hash(id)}`;
        const cleared = async () => {
            if (!marker || submittedAt === undefined) return false;
            try { const value = await Neutralino.storage.getData(marker); return Number(value) >= submittedAt; }
            catch (error) { if (['NE_ST_NOSTKEX', 'NE_ST_NOSTDIR'].includes((error as { code?: string })?.code ?? '')) return false; throw error; }
        };
        if (await cleared()) return;
        const directory = await diagnosticDirectory();
        const sanitized = sanitize(value, secret, preserveFullText);
        if (!directory) await Neutralino.storage.setData(name, sanitized);
        else {
            await Neutralino.filesystem.writeFile(`${directory}/${name}.json`, sanitized);
            const names = await diagnosticKeys(await prefix(id));
            if (names.length > 100) {
                const stats = await Promise.all(names.map(async item => ({ item, modified: (await Neutralino.filesystem.getStats(`${directory}/${item}.json`)).modifiedAt })));
                stats.sort((a, b) => b.modified - a.modified);
                await Promise.all(stats.slice(100).filter(entry => entry.item !== name).map(entry => removeDiagnostic(entry.item)));
            }
        }
        if (await cleared()) { try { await removeDiagnostic(name); } catch (error) { if (!['NE_FS_NOPAT', 'NE_ST_NOSTKEX', 'ENOENT'].includes((error as { code?: string })?.code ?? '')) throw error; } }
        diagnosticFailureReported = false;
    } catch (error) {
        if (!diagnosticFailureReported) {
            diagnosticFailureReported = true;
            console.error('Could not save layout diagnostics.');
            if (typeof Neutralino !== 'undefined') void Neutralino.os?.showNotification?.('Diagnostics unavailable', 'Could not save layout diagnostics. Check access to the diagnostics folder.').catch(() => {});
        }
        throw error;
    }
}

async function readDebug(id: string): Promise<{ category: string; item: string; value: any }[]> {
    const base = await prefix(id);
    const keys = await diagnosticKeys(base);
    const values = await Promise.all(keys.map(async name => {
        const suffix = name.slice(base.length); const split = suffix.indexOf('_');
        try { return { category: categoryNames[suffix.slice(0, split)], item: suffix.slice(split + 1), value: JSON.parse(await readDiagnostic(name)) }; }
        catch { return undefined; }
    }));
    return values.filter((entry): entry is { category: string; item: string; value: any } => !!entry && !!entry.category);
}
// Recording files are kept separately from transient voice session logs.
const recordingQueues = new Map<string, Promise<void>>();
function recordingOperation(id: string, operation: () => Promise<void>): Promise<void> {
    const prior = recordingQueues.get(id) ?? Promise.resolve();
    const next = prior.catch(() => {}).then(operation);
    recordingQueues.set(id, next);
    void next.finally(() => { if (recordingQueues.get(id) === next) recordingQueues.delete(id); }).catch(() => {});
    return next;
}
async function recordingFiles(id: string): Promise<{ directory: string; names: string[] }> {
    const directory = await diagnosticDirectory();
    if (!directory) throw new Error('Voice recording diagnostics are unavailable on this platform.');
    const base = `${await prefix(id)}recording_`;
    const names = (await Neutralino.filesystem.readDirectory(directory)).filter(entry => entry.type === 'FILE' && entry.entry.startsWith(base) && /\.(wav|json)$/.test(entry.entry)).map(entry => entry.entry);
    return { directory, names };
}
async function clearVoiceRecordings(id: string): Promise<void> {
    await recordingOperation(id, async () => {
        if (!await diagnosticDirectory()) return;
        const { directory, names } = await recordingFiles(id);
        await Promise.all(names.map(name => Neutralino.filesystem.remove(`${directory}/${name}`)));
    });
}
function saveVoiceRecording(id: string, sessionId: string, provider: string, audio: ArrayBuffer, metadata: { text: string; start: number; end: number; sampleRate: number; truncated: boolean; association: string }): Promise<void> {
    return recordingOperation(id, async () => {
        const marker = `ldc_${await hash(id)}`;
        const cleared = async () => { try { return Number(await Neutralino.storage.getData(marker)) >= metadata.start; } catch (error) { if (['NE_ST_NOSTKEX', 'NE_ST_NOSTDIR'].includes((error as { code?: string })?.code ?? '')) return false; throw error; } };
        if (await cleared()) return;
        const { directory, names } = await recordingFiles(id);
        const name = `${await prefix(id)}recording_${String(metadata.end).padStart(13, '0')}_${crypto.randomUUID()}`;
        const wav = `${directory}/${name}.wav`, json = `${directory}/${name}.json`;
        try {
            await Neutralino.filesystem.writeBinaryFile(wav, audio);
            await Neutralino.filesystem.writeFile(json, JSON.stringify({ ...metadata, sessionId, provider, audio: `${name}.wav` }, null, 2));
            if (await cleared()) { await Neutralino.filesystem.remove(wav); await Neutralino.filesystem.remove(json); return; }
            const roots = [...new Set([...names.map(file => file.replace(/\.(wav|json)$/, '')), name])].sort().reverse();
            await Promise.all(roots.slice(3).flatMap(root => ['wav', 'json'].map(async extension => {
                const filename = `${directory}/${root}.${extension}`;
                try { await Neutralino.filesystem.remove(filename); } catch (error) { if (!['NE_FS_NOPAT', 'ENOENT'].includes((error as { code?: string })?.code ?? '')) throw error; }
            })));
        } catch (error) {
            await Promise.all([wav, json].map(path => Neutralino.filesystem.remove(path).catch(() => {})));
            throw error;
        }
    });
}
async function clearDebug(id: string): Promise<void> {
    await clearVoiceRecordings(id);
    await Promise.all((await diagnosticKeys(await prefix(id))).map(removeDiagnostic));
}
async function clearConversationDebug(id: string): Promise<void> {
    await Neutralino.storage.setData(`ldc_${await hash(id)}`, String(Date.now()));
    await clearVoiceRecordings(id);
    const base = await prefix(id);
    const keys = (await diagnosticKeys(base)).filter(name => name.startsWith(`${base}e_`) || name.startsWith(`${base}a_`));
    await Promise.all(keys.map(removeDiagnostic));
}
async function clearVoiceDebug(id: string, sessionId: string): Promise<void> {
    const keys = await diagnosticKeys(await prefix(id));
    await Promise.all(keys.map(async name => {
        try { const value = JSON.parse(await readDiagnostic(name)); if (value?.sessionId === sessionId) await removeDiagnostic(name); }
        catch (error) { if (!(error instanceof SyntaxError) && !['NE_FS_NOPAT', 'NE_ST_NOSTKEX', 'ENOENT'].includes((error as { code?: string })?.code ?? '')) throw error; }
    }));
}
/** Reset transactions use the same physical store as layout diagnostics. */
function validateDiagnosticName(name: string): void {
    if (!/^ld_[a-f0-9]{20}_[evau]_[a-f0-9]{20}$/.test(name)) throw new Error('Invalid diagnostic name.');
}
const diagnosticStore = {
    keys: () => diagnosticKeys('ld_'),
    get: async (name: string): Promise<string | undefined> => {
        validateDiagnosticName(name);
        try { return await readDiagnostic(name); }
        catch (error) { if (['NE_FS_NOPAT', 'NE_ST_NOSTKEX', 'ENOENT'].includes((error as { code?: string })?.code ?? '')) return undefined; throw error; }
    },
    set: async (name: string, value: unknown): Promise<void> => {
        validateDiagnosticName(name);
        const directory = await diagnosticDirectory();
        if (typeof value !== 'string') throw new Error('Invalid diagnostic backup.');
        if (directory) await Neutralino.filesystem.writeFile(`${directory}/${name}.json`, value);
        else await Neutralino.storage.setData(name, value);
    },
    remove: async (name: string): Promise<void> => {
        validateDiagnosticName(name);
        try { await removeDiagnostic(name); }
        catch (error) { if (!['NE_FS_NOPAT', 'NE_ST_NOSTKEX', 'ENOENT'].includes((error as { code?: string })?.code ?? '')) throw error; }
    },
};
export { saveVoiceRecording, clearVoiceRecordings, diagnosticStore, writeDebug, updateRequestDebug, readDebug, clearDebug, clearConversationDebug, clearVoiceDebug, sanitize, prefix as layoutDebugPrefix };
