import type { StreamSavedLayout } from './data';

const fields = ['name', 'description', 'layoutSpecification', 'author', 'roles', 'dependencies', 'formulaJavaScript', 'htmlTemplate', 'cssTemplate', 'images', 'resizeMode', 'purpose'] as const;

/** Read-only comparison data for any layout that requests a target in its state. */
export function layoutVersionDiff(layout: StreamSavedLayout | undefined, history: { undo: Partial<StreamSavedLayout>[]; redo: Partial<StreamSavedLayout>[] } | undefined, first: unknown, second: unknown, source?: StreamSavedLayout) {
    if (!layout) return { error: 'This layout is no longer available. Choose another layout.', versions: [], changes: [] };
    type Snapshot = Partial<StreamSavedLayout> & { purpose?: string };
    const normalize = (item: Snapshot) => Object.fromEntries(fields.map(key => [key, key === 'resizeMode' ? item[key] ?? 'scale' : key === 'purpose' ? item[key] ?? 'normal' : item[key]])) as Snapshot;
    const snapshots = [...(history?.undo ?? []), layout, ...(history?.redo ?? []).slice().reverse()].map(normalize);
    const position = (history?.undo?.length ?? 0);
    const seen = new Map<string, number>();
    const versions = snapshots.map((snapshot, index) => {
        const value = JSON.stringify(snapshot);
        let hash = 2166136261;
        for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
        const base = (hash >>> 0).toString(36), occurrence = seen.get(base) ?? 0;
        seen.set(base, occurrence + 1);
        return { id: `${base}-${occurrence}`, label: `Version ${index + 1}`, snapshot };
    });
    const clone = source ? { id: 'cloned', label: 'Cloned', snapshot: normalize({ ...source, name: layout.name, author: layout.author }) } : undefined;
    const matchesClone = (snapshot: Snapshot) => !!clone && JSON.stringify(snapshot) === JSON.stringify(clone.snapshot);
    const matchingClone = versions.find(version => matchesClone(version.snapshot));
    const firstVersions = [
        ...(clone && !matchingClone ? [clone] : []),
        ...versions.filter((version, index) => index !== position || matchesClone(version.snapshot))
            .map(version => matchesClone(version.snapshot) ? { ...version, label: `${version.label} (cloned)` } : version),
    ];
    const firstId = typeof first === 'string' ? first : '', secondId = typeof second === 'string' ? second : '';
    const selectedFirstId = firstId === 'cloned' && matchingClone ? matchingClone.id : firstId;
    const a = firstVersions.find(v => v.id === selectedFirstId) ?? (position > 0 ? firstVersions.find(v => v.id === versions[position - 1].id) : undefined) ?? (matchingClone ? firstVersions.find(v => v.id === matchingClone.id) : clone) ?? firstVersions[0];
    const b = versions.find(v => v.id === secondId) ?? versions[position];
    const changed = (!!firstId && selectedFirstId !== a?.id) || (!!secondId && secondId !== b.id);
    const display = (value: unknown) => value === undefined ? '(not set)' : typeof value === 'string' ? value : JSON.stringify(value, null, 2);
    const changes: { field: string; lines: { kind: string; text: string }[] }[] = [];
    for (const field of a ? fields : []) {
        const oldValue = a!.snapshot[field], newValue = b.snapshot[field];
        if (JSON.stringify(oldValue) === JSON.stringify(newValue)) continue;
        if (field === 'images') {
            const imageMap = (value: unknown) => new Map<string, unknown>((Array.isArray(value) ? value : []).filter(image => image && typeof image === 'object' && typeof image.name === 'string').map(image => [image.name, image] as [string, unknown]));
            const oldImages = imageMap(oldValue), newImages = imageMap(newValue);
            const lines = [...new Set([...oldImages.keys(), ...newImages.keys()])].flatMap(name => {
                const before = oldImages.get(name), after = newImages.get(name);
                if (JSON.stringify(before) === JSON.stringify(after)) return [];
                return [{ kind: before && after ? 'changed' : before ? 'removed' : 'added', text: `${name}: ${before && after ? 'changed' : before ? 'removed' : 'added'}` }];
            });
            changes.push({ field, lines }); continue;
        }
        const oldLines = display(oldValue).split('\n'), newLines = display(newValue).split('\n');
        const table: number[][] = oldLines.length * newLines.length <= 1000000 ? Array.from({ length: oldLines.length + 1 }, () => Array(newLines.length + 1).fill(0)) : [];
        for (let i = oldLines.length - 1; table.length && i >= 0; i--) for (let j = newLines.length - 1; j >= 0; j--) table[i][j] = oldLines[i] === newLines[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
        const lines: { kind: string; text: string }[] = [];
        let i = 0, j = 0;
        while (i < oldLines.length || j < newLines.length) {
            if (table.length && i < oldLines.length && j < newLines.length && oldLines[i] === newLines[j]) { lines.push({ kind: 'same', text: `  ${oldLines[i++]}` }); j++; }
            else if (i < oldLines.length && (j === newLines.length || !table.length || table[i + 1][j] >= table[i][j + 1])) lines.push({ kind: 'removed', text: `− ${oldLines[i++]}` });
            else lines.push({ kind: 'added', text: `+ ${newLines[j++]}` });
        }
        changes.push({ field, lines });
    }
    return { targetName: layout.name, versions: versions.map(v => ({ id: v.id, label: v.label, first: v.id === a?.id, second: v.id === b.id })), firstVersions: firstVersions.map(v => ({ id: v.id, label: v.label, first: v.id === a?.id })), changes, changed, empty: !a, same: !!a && changes.length === 0 };
}
