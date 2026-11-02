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
function sanitize(value: unknown, secret = ''): string {
    let text = JSON.stringify(value, null, 2) ?? '';
    if (secret) text = text.split(secret).join('[redacted]');
    return text.replace(/AIza[0-9A-Za-z_-]{30,}/g, '[redacted]');
}
async function writeDebug(id: string, category: string, item: string, value: unknown, secret = ''): Promise<void> {
    await Neutralino.storage.setData(await key(id, category, item), sanitize(value, secret));
}
async function readDebug(id: string): Promise<{ category: string; item: string; value: any }[]> {
    const base = await prefix(id);
    const keys = (await Neutralino.storage.getKeys()).filter(name => name.startsWith(base));
    const values = await Promise.all(keys.map(async name => {
        const suffix = name.slice(base.length); const split = suffix.indexOf('_');
        try { return { category: categoryNames[suffix.slice(0, split)], item: suffix.slice(split + 1), value: JSON.parse(await Neutralino.storage.getData(name)) }; }
        catch { return undefined; }
    }));
    return values.filter((entry): entry is { category: string; item: string; value: any } => !!entry && !!entry.category);
}
async function clearDebug(id: string): Promise<void> {
    const base = await prefix(id);
    const keys = (await Neutralino.storage.getKeys()).filter(name => name.startsWith(base));
    await Promise.all(keys.map(name => Neutralino.storage.setData(name, null!)));
}
async function clearConversationDebug(id: string): Promise<void> {
    const base = await prefix(id);
    const keys = (await Neutralino.storage.getKeys()).filter(name => name.startsWith(`${base}e_`) || name.startsWith(`${base}a_`));
    await Promise.all(keys.map(name => Neutralino.storage.setData(name, null!)));
}
async function clearVoiceDebug(id: string, sessionId: string): Promise<void> {
    const base = await prefix(id);
    const keys = (await Neutralino.storage.getKeys()).filter(name => name.startsWith(base));
    await Promise.all(keys.map(async name => {
        try {
            const value = JSON.parse(await Neutralino.storage.getData(name));
            if (value?.sessionId === sessionId) await Neutralino.storage.setData(name, null!);
        } catch { /* Missing records have already been removed. */ }
    }));
}
export { writeDebug, readDebug, clearDebug, clearConversationDebug, clearVoiceDebug, sanitize, prefix as layoutDebugPrefix };
