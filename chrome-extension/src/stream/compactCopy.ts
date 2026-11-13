/** Keep large copy values out of repeated stream snapshots without losing data. */
const cache = new Map<string, Promise<{ value: string; compressed: boolean }>>();

export function compactCopy(value: string): Promise<{ value: string; compressed: boolean }> {
    if (value.length < 16384 || typeof CompressionStream === 'undefined') return Promise.resolve({ value, compressed: false });
    const existing = cache.get(value);
    if (existing) return existing;
    const result = (async () => {
        try {
            const bytes = new Uint8Array(await new Response(new Blob([value]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
            const chunks: string[] = [];
            for (let offset = 0; offset < bytes.length; offset += 8192) chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
            const encoded = btoa(chunks.join(''));
            return encoded.length < value.length ? { value: encoded, compressed: true } : { value, compressed: false };
        } catch { return { value, compressed: false }; }
    })();
    cache.set(value, result);
    if (cache.size > 12) cache.delete(cache.keys().next().value!);
    return result;
}

export async function restoreCopy(value: string, compressed: boolean): Promise<string> {
    if (!compressed) return value;
    const raw = atob(value);
    const bytes = Uint8Array.from(raw, character => character.charCodeAt(0));
    return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}
