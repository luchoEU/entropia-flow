/** Platform-independent sequencing for a calibrated skill scan. */
export interface SkillScanRow {
    name: string;
    points: string;
    page: number;
    maximum: string;
}

export interface SkillScanAdapter {
    /** Returns each fully visible row once, accounting for scrolling and overlap. */
    rows(page: number, signal: AbortSignal): AsyncIterable<{ name: string; points: string }>;
    /** Selects the row, opens extraction, increments ten times and reads the result. */
    readMaximum(row: { name: string; points: string }, signal: AbortSignal): Promise<string>;
    nextPage(page: number, signal: AbortSignal): Promise<void>;
}

export async function scanSkills(adapter: SkillScanAdapter, signal: AbortSignal, onRow: (row: SkillScanRow) => void, onPage: (page: number) => void): Promise<void> {
    // Skills are unique across pages. A repeated name can indicate that page
    // navigation or overlap handling failed; stop rather than click it again.
    const names = new Set<string>();
    for (let page = 1; page <= 7; page++) {
        signal.throwIfAborted();
        onPage(page);
        signal.throwIfAborted();
        let pageRows = 0;
        const iterator = adapter.rows(page, signal)[Symbol.asyncIterator]();
        try {
          while (true) {
            // The adapter may scroll or click while finding the next row, so
            // check before requesting it as well as after it returns.
            signal.throwIfAborted();
            const next = await iterator.next();
            signal.throwIfAborted();
            if (next.done) break;
            const row = next.value;
            if (!row.name.trim() || !/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(row.points.trim())) throw new Error('Could not read a skill row');
            const name = row.name.trim().toLowerCase();
            if (names.has(name)) throw new Error(`Duplicate skill row: ${row.name}`);
            const maximum = await adapter.readMaximum(row, signal);
            signal.throwIfAborted();
            if (!/^\d+$/.test(maximum)) throw new Error(`Could not read the maximum for ${row.name}`);
            names.add(name);
            pageRows++;
            onRow({ ...row, maximum, page });
          }
        } finally {
            await iterator.return?.();
        }
        signal.throwIfAborted();
        if (!pageRows) throw new Error(`No skill rows found on page ${page}`);
        if (page < 7) await adapter.nextPage(page, signal);
    }
}

export function skillScanCsv(rows: SkillScanRow[]): string {
    const escape = (value: string | number) => `"${String(value).replace(/"/g, '""')}"`;
    return [ ['Skill name', 'Skill points', 'Maximum extraction', 'Page'],
        ...rows.map(row => [row.name, row.points, row.maximum, row.page])
    ].map(row => row.map(escape).join(',')).join('\r\n') + '\r\n';
}
