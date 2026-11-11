import { readFileSync } from 'node:fs';
import { executeLayoutJavaScript } from '../../chrome-extension/src/background/client/formulaJavaScript';
import { expect, it } from 'bun:test';
import { BUNDLED_SKILL_NAMES, BUNDLED_SKILL_SCANNER_WORKFLOW, skillScannerLayout, scanSkills, skillScanCsv, traverseSkillViewports, runSkillLayoutWorkflow, DEFAULT_SKILL_SCANNER_WORKFLOW, SKILL_GRID_DETECTION_WORKFLOW, SKILL_PANEL_DETECTION_WORKFLOW, SKILL_ROW_DETECTION_WORKFLOW, SKILL_SCROLLBAR_WORKFLOW, SKILL_BUTTON_WORKFLOW, SKILL_NAME_WORKFLOW, SKILL_READ_VIEW_WORKFLOW, SKILL_PAGE_ARROW_WORKFLOW, GENERIC_SKILL_SCAN_BODY, createGenericSkillScanWorkflow, type SkillScanAdapter, type SkillScanRow } from './skillScan';

it('identifies the disabled extraction button from generic observations of the saved capture', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const window = { left: 0, top: 0, right: 1512, bottom: 846 };
    const lines = [
        { text: 'Sklll', bounds: { left: 42, top: 199, right: 61, bottom: 207 } },
        { text: 'Name', bounds: { left: 65, top: 199, right: 91, bottom: 207 } },
        { text: 'Points', bounds: { left: 1009, top: 199, right: 1037, bottom: 207 } },
        { text: '2/14', bounds: { left: 996, top: 153, right: 1025, bottom: 163 } },
    ];
    const components = [
        { bounds: { left: 1039, top: 613, right: 1059, bottom: 632 }, pixels: 272 },
        { bounds: { left: 1001, top: 615, right: 1021, bottom: 632 }, pixels: 286 },
        { bounds: { left: 1085, top: 253, right: 1086, bottom: 254 }, pixels: 1 },
    ];
    const calls: string[] = [];
    const primitives = {
        hideOverlays: async () => { calls.push('hide'); return { window: { bounds: window } }; },
        ocr: async () => { calls.push('ocr'); return { lines }; },
        components: async () => { calls.push('components'); return { components }; },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_GRID_DETECTION_WORKFLOW, primitives, new AbortController().signal, executeLayoutJavaScript) as { buttons: { right: typeof window } };
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(calls).toEqual(['hide', 'ocr', 'components']);
    expect(result.buttons.right).toEqual(components[0].bounds);
});

it('locates a covered skill header on page two from the category and aligned headers', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const bounds = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
    const lines = [
        { text: 'ALL CATEGORIES', bounds: bounds(30, 115, 137, 125) },
        { text: '2/14', bounds: bounds(986, 116, 1015, 126) },
        { text: 'Rank', bounds: bounds(288, 163, 310, 170) },
        { text: 'Points', bounds: bounds(985, 163, 1024, 170) },
    ];
    const components = [
        { bounds: bounds(992, 578, 1011, 596), pixels: 272 },
        { bounds: bounds(1030, 577, 1049, 596), pixels: 286 },
    ];
    const primitives = { hideOverlays: async () => ({ window: { bounds: bounds(0, 0, 1512, 846) } }), ocr: async () => ({ lines }), components: async () => ({ components }) };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_GRID_DETECTION_WORKFLOW, primitives, new AbortController().signal, executeLayoutJavaScript) as { nameHeader: ReturnType<typeof bounds>; rankHeader: ReturnType<typeof bounds> };
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.nameHeader).toEqual(bounds(30, 163, 137, 170));
    expect(result.rankHeader).toEqual(bounds(288, 163, 310, 170));
});

it('finds the leftmost increment and full value for mixed-color two- and four-digit controls', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const bounds = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
    const lines = [
        { text: 'EXTRACT SKILL', bounds: bounds(66, 19, 195, 30) },
        { text: 'EXTRACT SKILL', bounds: bounds(802, 378, 931, 388) },
        { text: 'X', bounds: bounds(1099, 377, 1108, 388) },
        { text: 'CONFIRM', bounds: bounds(1037, 627, 1098, 637) },
    ];
    const run = async (count: number, closeMissing = false, ambiguousClose = false, allWhite = false) => {
        const white: unknown[] = [], green: unknown[] = [];
        // Explanatory text above the controls must not count as digit candidates.
        for (let i = 0; i < 80; i++) white.push({ bounds: bounds(760 + i * 4, 475, 763 + i * 4, 485), pixels: 12 });
        for (let i = 0; i < count; i++) {
            const x = 914 + 26 * i;
            white.push({ bounds: bounds(x, 538, x + 9, 543), pixels: 23 });
            white.push({ bounds: bounds(x, 583, x + 9, 588), pixels: 23 });
            (allWhite || i === 0 ? white : green).push({ bounds: bounds(x + 3, 556, x + 8, 566), pixels: 28 });
        }
        const primitives = {
            hideOverlays: async () => ({ window: { bounds: bounds(0, 0, 1512, 846) } }),
            ocr: async () => ({ lines: closeMissing ? lines.filter(line => line.text !== 'X') : lines }),
            edges: async (args: unknown) => {
                const value = args as { axis: string; region: { left: number } };
                const positions = value.axis === 'horizontal' ? [661, 664, 666] : value.region.left < 800 ? [735, 739] : [1124, 1127, 1128];
                return { edges: positions.map(position => ({ position, coverage: 95 })) };
            },
            components: async (args: unknown) => { const input = args as { region: { top: number }; colorFilter: { minRed?: number } }; return { components: input.colorFilter.minRed ? (input.region.top < 400 ? [{ bounds: bounds(1099, 377, 1107, 388), pixels: 41 }, ...(ambiguousClose ? [{ bounds: bounds(1120, 377, 1128, 388), pixels: 41 }] : [])] : white) : green }; },
        };
        return await runSkillLayoutWorkflow(SKILL_PANEL_DETECTION_WORKFLOW, primitives, new AbortController().signal, executeLayoutJavaScript) as { increment: { x: number; y: number }; value: { left: number; right: number }; forbidden: { left: number; top: number; right: number; bottom: number }; pairs: unknown[] };
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const two = await run(2), four = await run(4), withoutCloseText = await run(2, true), lightOnly = await run(2, false, false, true);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(two.increment).toEqual({ x: 918, y: 540 });
    expect(two.forbidden).toEqual(bounds(737, 597, 1127, 665));
    expect(four.increment).toEqual(two.increment);
    expect(two.pairs).toHaveLength(2);
    expect(withoutCloseText.increment).toEqual(two.increment);
    expect(lightOnly.increment).toEqual(two.increment);
    expect(lightOnly.pairs).toHaveLength(2);
    await expect(run(2, true, true)).rejects.toThrow('Panel heading and close control are unclear');
    expect(four.pairs).toHaveLength(4);
    expect(four.value.right).toBeGreaterThan(two.value.right);
    expect(four.value.left).toBe(two.value.left);
});

it('keeps the unnamed first row and excludes a partially visible row in the saved grid', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
    const grid = { window: rect(0, 0, 1512, 846), nameHeader: rect(42, 199, 91, 207), pointsHeader: rect(1009, 199, 1037, 207), buttons: { right: rect(1039, 613, 1059, 632) } };
    const observed = [
        ['1', 1034, 241, 1041, 252], ['95.19', 1008, 295, 1041, 305],
        ['5,957.51', 991, 349, 1041, 361], ['3,445.88', 990, 403, 1041, 415],
        ['2,236.04', 991, 457, 1042, 469], ['9,134.07', 990, 510, 1041, 522],
        ['750', 1001, 564, 1022, 570],
    ] as const;
    const lines = observed.map(([text, l, t, r, b]) => ({ text, bounds: rect(l, t, r, b) }));
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_ROW_DETECTION_WORKFLOW, { ocr: async () => ({ lines }) }, new AbortController().signal, executeLayoutJavaScript, { grid }) as { rowHeight: number; rows: Array<{ position: { y: number }; pointsRegion: { top: number; bottom: number } }> };
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.rowHeight).toBe(54);
    expect(result.rows).toHaveLength(6);
    expect(result.rows.map(row => row.position.y)).toEqual([247, 301, 355, 409, 463, 517]);
    expect(result.rows[0].pointsRegion.top).toBeLessThan(241);
    expect(result.rows[0].pointsRegion.bottom).toBeGreaterThan(252);
});

it('identifies the scrollbar thumb from the saved grid without using nearby background', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
    const grid = { window: rect(0, 0, 1512, 846), nameHeader: rect(42, 199, 91, 207), pointsHeader: rect(1009, 199, 1037, 207), buttons: { right: rect(1039, 613, 1059, 632) } };
    const components = [{ bounds: rect(1061, 190, 1074, 404), pixels: 2782 }, { bounds: rect(1037, 295, 1041, 304), pixels: 25 }];
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_SCROLLBAR_WORKFLOW, { components: async () => ({ components }) }, new AbortController().signal, executeLayoutJavaScript, { grid, rows: { top: 218, bottom: 575 } }) as { atTop: boolean; atBottom: boolean; thumb: unknown };
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.thumb).toEqual(components[0].bounds);
    expect(result.atTop).toBe(true);
    expect(result.atBottom).toBe(false);
});

it('identifies the next-page arrow without mistaking the window border for it', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const grid = { window: { left: 0, top: 0, right: 1512, bottom: 846 }, pageIndicator: { left: 986, top: 116, right: 1015, bottom: 126 }, buttons: { right: { left: 1030, top: 577, right: 1049, bottom: 596 } } };
    const components = [{ bounds: { left: 1071, top: 111, right: 1072, bottom: 131 }, pixels: 20 }, { bounds: { left: 1041, top: 117, right: 1046, bottom: 126 }, pixels: 19 }];
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_PAGE_ARROW_WORKFLOW, { components: async () => ({ components }) }, new AbortController().signal, executeLayoutJavaScript, { grid }) as { point: { x: number; y: number } };
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.point).toEqual({ x: 1043, y: 121 });
});

it('distinguishes a dimmed button from its enabled reference and rejects changed imagery', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const pixels = Array.from({ length: 380 }, (_, i) => 80 + i % 140);
    const encode = (values: number[]) => Buffer.from(values.flatMap(value => [value, value, value])).toString('base64');
    const reference = encode(pixels), dimmed = encode(pixels.map(value => Math.round(value * .45))), changed = encode(pixels.map((_, i) => 80 + (i * 53) % 140));
    const run = (rgb: string) => runSkillLayoutWorkflow(SKILL_BUTTON_WORKFLOW, { sample: async () => ({ rgb }), wait: async () => null }, new AbortController().signal, executeLayoutJavaScript, { region: { left: 0, top: 0, right: 20, bottom: 19 }, reference });
    // ============================================================================
    // ACT
    // ============================================================================
    const enabled = await run(reference) as { available: boolean }, disabled = await run(dimmed) as { available: boolean };
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(enabled.available).toBe(true);
    expect(disabled.available).toBe(false);
    await expect(run(changed)).rejects.toThrow('Extraction button state is unclear');
});

it('compares a scaled extraction button with its square reference', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const referencePixels = Array.from({ length: 19 * 19 }, (_, i) => 80 + (i * 37) % 140);
    const scaledPixels = Array.from({ length: 38 * 38 }, (_, i) => referencePixels[Math.floor(Math.floor(i / 38) / 2) * 19 + Math.floor((i % 38) / 2)]);
    const encode = (values: number[]) => Buffer.from(values.flatMap(value => [value, value, value])).toString('base64');
    const reference = encode(referencePixels);
    const run = (values: number[]) => runSkillLayoutWorkflow(SKILL_BUTTON_WORKFLOW, { sample: async () => ({ rgb: encode(values) }), wait: async () => null }, new AbortController().signal, executeLayoutJavaScript, { region: { left: 0, top: 0, right: 38, bottom: 38 }, reference });
    // ============================================================================
    // ACT
    // ============================================================================
    const enabled = await run(scaledPixels) as { available: boolean };
    const disabled = await run(scaledPixels.map(value => Math.round(value * .45))) as { available: boolean };
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(enabled.available).toBe(true);
    expect(disabled.available).toBe(false);
});

it('corrects an unambiguous OCR name and rejects a tie', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const catalog = ['Agility', 'Attack', 'Attach'].map(name => ({ name, normalized: name.toLowerCase() }));
    const run = (text: string) => runSkillLayoutWorkflow(SKILL_NAME_WORKFLOW, { wait: async () => null }, new AbortController().signal, executeLayoutJavaScript, { text, catalog });
    // ============================================================================
    // ACT
    // ============================================================================
    const corrected = await run('Agil1ty');
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(corrected).toEqual({ name: 'Agility', distance: 1 });
    await expect(run('Attacx')).rejects.toThrow('Unknown or ambiguous skill name');
});

it('reads named rows while treating the visibly blank first position as blank', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const names = ['', 'Agility', 'Aim', 'Alertness', 'Analysis', 'Anatomy'];
    const points = ['', '95.19', '5,957.51', '3,445.88', '2,236.04', '9,134.07'];
    const rows = names.map((_, i) => ({ position: { x: 180, y: 247 + 54 * i }, nameRegion: { left: 91, top: 222 + 54 * i, right: 269, bottom: 272 + 54 * i }, pointsRegion: { left: 952, top: 222 + 54 * i, right: 1056, bottom: 272 + 54 * i } }));
    const catalog = names.slice(1).map(name => ({ name, normalized: name.toLowerCase() }));
    let blankPointsReads = 0;
    const components = async (args: unknown) => {
        const region = (args as { region: { top: number; left: number } }).region;
        return { components: region.top === 222 ? [] : [{ bounds: { left: 95, top: region.top + 10, right: 100, bottom: region.top + 20 }, pixels: 20 }] };
    };
    const ocr = async (args: unknown) => {
        const { region, numeric } = args as { region: { top: number }; numeric?: boolean };
        const i = (region.top - 222) / 54;
        if (numeric) { if (i === 0) blankPointsReads++; return { text: points[i] }; }
        return { lines: [{ text: names[i], bounds: { left: 95, top: region.top + 10, right: 150, bottom: region.top + 20 } }] };
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_READ_VIEW_WORKFLOW, { components, ocr, wait: async () => null }, new AbortController().signal, executeLayoutJavaScript, { rows, catalog }) as Array<{ blank?: boolean; name?: string; points?: string }>;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result[0].blank).toBe(true);
    expect(blankPointsReads).toBe(0);
    expect(result.slice(1).map(row => [row.name, row.points])).toEqual(names.slice(1).map((name, i) => [name, points[i + 1]]));
});

it('matches the captured long skill name against the complete catalog within the execution limit', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const nameRegion = { left: 79, top: 239, right: 284, bottom: 289 };
    const rows = [{ nameRegion, pointsRegion: { left: 950, top: 239, right: 1049, bottom: 289 }, position: { x: 180, y: 264 } }];
    const catalog = BUNDLED_SKILL_NAMES.map(name => ({ name, normalized: name.toLowerCase().replace(/[^a-z0-9]/g, '') }));
    let text = 'Spacecraft Systems';
    const operations = {
        components: async () => ({ components: [{ bounds: { left: 83, top: 250, right: 89, bottom: 260 }, pixels: 20 }] }),
        ocr: async (args: unknown) => (args as { numeric?: boolean }).numeric ? { text: '5,500.00' } : { lines: [{ text, bounds: nameRegion }] },
        wait: async () => null,
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(SKILL_READ_VIEW_WORKFLOW, operations, new AbortController().signal, executeLayoutJavaScript, { rows, catalog }) as Array<{ name: string; points: string }>;
    text = 'Explosive Projectile Weaponry Technologv';
    const longest = await runSkillLayoutWorkflow(SKILL_READ_VIEW_WORKFLOW, operations, new AbortController().signal, executeLayoutJavaScript, { rows, catalog }) as Array<{ name: string }>;
    text = 'Mining Laser Operalor';
    const mining = await runSkillLayoutWorkflow(SKILL_READ_VIEW_WORKFLOW, operations, new AbortController().signal, executeLayoutJavaScript, { rows, catalog }) as Array<{ name: string }>;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result[0].name).toBe('Spacecraft Systems');
    expect(result[0].points).toBe('5,500.00');
    expect(longest[0].name).toBe('Explosive Projectile Weaponry Technology');
    expect(mining[0].name).toBe('Mining Laser Operator');
});

it('collects seven pages and stops without advancing to page eight', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const pages: number[] = [], advances: number[] = [], results: SkillScanRow[] = [];
    const adapter: SkillScanAdapter = {
        async *rows(page) { yield { name: `Skill ${page}`, points: '9,397.31' }; },
        async readMaximum() { return '16'; },
        async nextPage(page) { advances.push(page); },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    await scanSkills(adapter, new AbortController().signal, row => results.push(row), page => pages.push(page));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(pages).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(advances).toEqual([1, 2, 3, 4, 5, 6]);
    expect(results).toHaveLength(7);
    expect(results[0]).toEqual({ name: 'Skill 1', points: '9,397.31', maximum: '16', page: 1 });
});

it('stops before publishing a result if cancellation occurs during a read', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const controller = new AbortController(), results: SkillScanRow[] = [];
    const adapter: SkillScanAdapter = {
        async *rows() { yield { name: 'Skill', points: '1' }; },
        async readMaximum() { controller.abort(); return '0'; },
        async nextPage() { throw new Error('unexpected page change'); },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const scan = scanSkills(adapter, controller.signal, row => results.push(row), () => {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(scan).rejects.toThrow();
    expect(results).toEqual([]);
});

it('escapes CSV fields and preserves zero values', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const rows = [{ name: 'A, "B"', points: '1,234.50', maximum: '0', page: 1 }];
    // ============================================================================
    // ACT
    // ============================================================================
    const csv = skillScanCsv(rows);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(csv).toBe('"Skill name","Skill points","Maximum extraction"\r\n"A, ""B""","1,234.50","0"\r\n');
});

it('exports an unavailable maximum as empty rather than zero', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const rows: SkillScanRow[] = [{ name: 'Agility', points: '95.19', maximum: '', page: 1 }, { name: 'Aim', points: '10', maximum: '0', page: 1 }];
    // ============================================================================
    // ACT
    // ============================================================================
    const csv = skillScanCsv(rows);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(csv).toContain('"Agility","95.19",""\r\n"Aim","10","0"');
});

it('does not request another row after the result callback cancels', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const controller = new AbortController(), events: string[] = [];
    const adapter: SkillScanAdapter = {
        async *rows() { events.push('first'); yield { name: 'Skill', points: '1' }; events.push('next'); },
        async readMaximum() { return '0'; },
        async nextPage() { events.push('page'); },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const scan = scanSkills(adapter, controller.signal, () => controller.abort(), () => {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(scan).rejects.toThrow();
    expect(events).toEqual(['first']);
});

it('does not begin page traversal when the page callback cancels', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const controller = new AbortController(), events: string[] = [];
    const adapter: SkillScanAdapter = {
        async *rows() { events.push('rows'); yield { name: 'Skill', points: '1' }; },
        async readMaximum() { events.push('read'); return '0'; },
        async nextPage() { events.push('page'); },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const scan = scanSkills(adapter, controller.signal, () => {}, () => controller.abort());
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(scan).rejects.toThrow();
    expect(events).toEqual([]);
});

it('stops before clicking a repeated skill on a later page and keeps prior results', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const results: SkillScanRow[] = [], reads: string[] = [];
    const adapter: SkillScanAdapter = {
        async *rows(page) { yield { name: page === 1 ? 'Skill' : ' skill ', points: '100.00' }; },
        async readMaximum(row) { reads.push(row.name); return '0'; },
        async nextPage() {},
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const scan = scanSkills(adapter, new AbortController().signal, row => results.push(row), () => {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(scan).rejects.toThrow('Duplicate skill row');
    expect(reads).toEqual(['Skill']);
    expect(results).toHaveLength(1);
});

it('rejects unreadable points and maximum values rather than treating them as zero', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const results: SkillScanRow[] = [], reads: string[] = [];
    const adapter = (points: string, maximum: string): SkillScanAdapter => ({
        async *rows() { yield { name: 'Skill', points }; },
        async readMaximum() { reads.push(points); return maximum; },
        async nextPage() {},
    });
    // ============================================================================
    // ACT
    // ============================================================================
    const invalidPoints = await scanSkills(adapter('1O0.00', '0'), new AbortController().signal, row => results.push(row), () => {}).catch(error => error);
    const invalidMaximum = await scanSkills(adapter('100.00', 'O'), new AbortController().signal, row => results.push(row), () => {}).catch(error => error);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(invalidPoints.message).toContain('Could not read a skill row');
    expect(invalidMaximum.message).toContain('Could not read the maximum');
    expect(reads).toEqual(['100.00']);
    expect(results).toEqual([]);
});


it('traverses overlapping viewports across seven pages and records disabled extraction', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let page = 1, bottom = false, changes = 0;
    const output: SkillScanRow[] = [], pages: number[] = [];
    const row = (name: string) => ({ name: `${name}${page}`, points: '12.5', position: { x: 1, y: 2 }, page });
    const operations = {
        async viewport() { return { page, atTop: !bottom, atBottom: bottom, rows: bottom ? [row('B'), row('C')] : [row('A'), row('B')] }; },
        async maximum(value: ReturnType<typeof row>) { return value.name.startsWith('B') ? null : '10'; },
        async scrollDown() { bottom = true; },
        async nextPage() { page++; bottom = false; changes++; },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    await traverseSkillViewports(operations, new AbortController().signal, result => output.push(result), value => pages.push(value));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(pages).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(changes).toBe(6);
    expect(output).toHaveLength(21);
    expect(output.filter(value => value.maximum === '')).toHaveLength(7);
});

it('stops before reading new rows when scrolling loses overlap', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let scrolled = false, reads = 0;
    const row = (name: string) => ({ name, points: '2', position: { x: 1, y: 2 }, page: 1 });
    const operations = {
        async viewport() { return { page: 1, atTop: !scrolled, atBottom: false, rows: scrolled ? [row('C')] : [row('A'), row('B')] }; },
        async maximum() { reads++; return '3'; },
        async scrollDown() { scrolled = true; },
        async nextPage() { throw new Error('Unexpected page change'); },
    };
    const results: SkillScanRow[] = [];
    // ============================================================================
    // ACT
    // ============================================================================
    const scan = traverseSkillViewports(operations, new AbortController().signal, value => results.push(value), () => {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(scan).rejects.toThrow('Cannot verify row overlap');
    expect(results.map(value => value.name)).toEqual(['A', 'B']);
    expect(reads).toBe(2);
});


it('runs a layout-authored sequence using only supplied asynchronous primitives', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `
        if (!workflowState) return { action: 'read', args: 4, state: { step: 1 } };
        return { done: true, result: workflowResult + 1 };
    `;
    const calls: unknown[] = [];
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(source, { read: async value => { calls.push(value); return 7; } }, new AbortController().signal, executeLayoutJavaScript);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toBe(8);
    expect(calls).toEqual([4]);
    await expect(runSkillLayoutWorkflow("return { action: 'clickConfirm' };", {}, new AbortController().signal, executeLayoutJavaScript)).rejects.toThrow('Unknown scanner workflow action');
});

it('preserves a scanner workflow through layout export, import, and rendering', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { savedToExportLayout, exportToSavedLayout, savedToRenderLayout } = await import('../../chrome-extension/src/stream/data.convert');
    const source = "return { action: 'capture' };";
    const layout = { name: 'My scanner', author: 'Player', lastModified: 1, scannerWorkflow: source };
    // ============================================================================
    // ACT
    // ============================================================================
    const restored = exportToSavedLayout(savedToExportLayout(layout));
    const rendered = savedToRenderLayout(restored);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(restored.scannerWorkflow).toBe(source);
    expect(rendered.scannerWorkflow).toBe(source);
});

it('does not execute another workflow step after cancellation', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const controller = new AbortController();
    let calls = 0;
    const source = "return { action: 'capture', state: {} };";
    // ============================================================================
    // ACT
    // ============================================================================
    const running = runSkillLayoutWorkflow(source, { capture: async () => { calls++; controller.abort(); return null; } }, controller.signal, executeLayoutJavaScript);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(running).rejects.toThrow();
    expect(calls).toBe(1);
});

it('lets a layout handle an opted-in primitive failure', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `if (!workflowState.step) return {action: 'click', recover: true, state: {step: 1}}; if (workflowResult.error) return {action: 'restore', state: {step: 2}}; return {done: true};`;
    const calls: string[] = [];
    const primitives = { click: async () => { calls.push('click'); throw new Error('target changed'); }, restore: async () => { calls.push('restore'); return null; } };
    const evaluator = (program: string, context: Record<string, unknown>, steps: number) => {
        if ((context.workflowState as { step?: number })?.step === 2) return [{ name: 'done', value: true }];
        return executeLayoutJavaScript(program, context, steps);
    };
    // ============================================================================
    // ACT
    // ============================================================================
    await runSkillLayoutWorkflow(source, primitives, new AbortController().signal, evaluator, {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(calls).toEqual(['click', 'restore']);
});


it('runs the editable default workflow through seven pages', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let page = 1, value = 1, increments = 0;
    const recorded: unknown[] = [], pages: unknown[] = [];
    const actions = {
        hideOverlays: async () => ({ window: { id: 1 } }), restoreOverlays: async () => ({}), findGrid: async () => ({}), page: async (v: unknown) => { pages.push(v); return {}; },
        readRows: async () => ({ page, atTop: true, atBottom: true, rows: [{ name: `Skill${page}`, points: '123.45', page }] }),
        selectSkill: async () => ({}), verifySelected: async () => ({ matches: true }), openPanel: async () => { value = 1; return { available: page !== 2 }; },
        findPanel: async () => ({ found: true }), readValue: async () => ({ value: String(value) }),
        increment: async () => { increments++; value = 2; return {}; }, closePanel: async () => ({}),
        record: async (row: unknown) => { recorded.push(row); return {}; }, nextPage: async () => { page++; return {}; },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runSkillLayoutWorkflow(DEFAULT_SKILL_SCANNER_WORKFLOW, actions, new AbortController().signal, executeLayoutJavaScript, { window: { id: 1 } });
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(pages).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(recorded).toHaveLength(7);
    expect((recorded[1] as SkillScanRow).maximum).toBe('');
    expect((recorded[0] as SkillScanRow).maximum).toBe('2');
    expect(increments).toBe(12);
    expect(result).toEqual(recorded);
});

it('stops the layout workflow after ten changing increments', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let value = 0, increments = 0;
    let recorded: SkillScanRow | undefined;
    const operations = {
        hideOverlays: async () => ({ window: { id: 1 } }), restoreOverlays: async () => ({}), findGrid: async () => ({}), page: async () => ({}),
        readRows: async () => ({ page: 1, atTop: true, atBottom: true, rows: [{ name: 'Aim', points: '10' }] }),
        selectSkill: async () => ({}), verifySelected: async () => ({ matches: true }), openPanel: async () => ({ available: true }),
        findPanel: async () => ({ found: true }), readValue: async () => ({ value: String(value) }),
        increment: async () => { value++; increments++; return {}; }, closePanel: async () => ({}), record: async (row: unknown) => { recorded = row as SkillScanRow; throw new Error('recorded'); },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(DEFAULT_SKILL_SCANNER_WORKFLOW, operations, new AbortController().signal, executeLayoutJavaScript, { window: { id: 1 } });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('recorded');
    expect(recorded?.maximum).toBe('10');
    expect(increments).toBe(10);
});

it('traverses seven pages with overlapping viewports through generic layout actions', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const prefix = `
function gridMachine(){return {done:true,result:{window:{left:0,top:0,right:1512,bottom:846},nameHeader:{left:32,top:163,right:82,bottom:171},pointsHeader:{left:985,top:163,right:1012,bottom:171},pageIndicator:{left:986,top:116,right:1015,bottom:126},buttons:{left:{left:991,top:577,right:1010,bottom:596},right:{left:1030,top:577,right:1049,bottom:596}}}};}
function rowMachine(){s.testRows=(s.testRows||0)+1;return {done:true,result:{top:182,bottom:539,rowHeight:54,rows:[{nameRegion:{left:80},position:{x:180,y:210}},{nameRegion:{left:80},position:{x:180,y:264}}]}};}
function scrollMachine(){return {done:true,result:{atTop:s.testView!==1,atBottom:s.testView===1,point:{x:530,y:340}}};}
function readMachine(){var v=s.testView||0;return {done:true,result:v===0?[{name:'Skill '+s.page+' A',points:'100',position:{x:180,y:210}},{name:'Skill '+s.page+' B',points:'90',position:{x:180,y:264}}]:[{name:'Skill '+s.page+' B',points:'90',position:{x:180,y:210}},{name:'Skill '+s.page+' C',points:'80',position:{x:180,y:264}}]};}
function buttonMachine(){return {done:true,result:{available:s.row.name.slice(-1)==='A'}};}
function panelMachine(){return {done:true,result:{heading:{left:802,top:378,right:931,bottom:388},close:{left:1099,top:377,right:1108,bottom:388},confirm:{left:1037,top:627,right:1098,bottom:637},forbidden:{left:737,top:597,right:1127,bottom:665},increment:{x:918,y:540},pairs:[{digit:{left:917,top:556,right:922,bottom:566}},{digit:{left:942,top:556,right:948,bottom:566}}]}};}
function pageMachine(){return {done:true,result:{point:{x:1043,y:121}}};}
`;
    const source = prefix + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"')
        .replace("if(s.phase==='scrolled'){s.pendingScrolls--;", "if(s.phase==='scrolled'){s.testView=1;s.pendingScrolls--;")
        .replace("if(s.phase==='pageTopScrolled'){", "if(s.phase==='pageTopScrolled'){s.testView=0;")
        .replace("if(s.phase==='restored')return {done:true,result:s.seen};", "if(s.phase==='restored')return {done:true,result:s.testRows};");
    let page = 1, view = 0, selected = '', value = '01', advances = 0, scrolls = 0;
    const rows: SkillScanRow[] = [], pages: number[] = [];
    const bounds = { left: 1, top: 1, right: 2, bottom: 2 };
    const operations = {
        hideOverlays: async () => ({ window: { bounds: { left: 0, top: 0, right: 1512, bottom: 846 } } }),
        restoreOverlays: async () => ({}), wait: async () => null, step: async () => null,
        page: async (n: unknown) => { pages.push(n as number); }, sample: async () => ({ rgb: 'AAAA' }),
        ocr: async (input: unknown) => {
            const a = input as { numeric?: boolean; region: { left: number; top: number } };
            if (a.region.top < 130) return { text: `${page}/14`, lines: [{ text: `${page}/14`, bounds }] };
            if (a.numeric) return { text: a.region.left < 930 ? value[0] : value[1] };
            if (a.region.left === 0) return { lines: [] };
            return { lines: [{ text: selected, bounds }] };
        },
        click: async (input: unknown) => {
            const { point } = input as { point: { x: number; y: number } };
            if (point.x === 1043) { page++; advances++; }
            else if (point.x === 180) selected = `Skill ${page} ${view === 0 ? point.y === 210 ? 'A' : 'B' : point.y === 210 ? 'B' : 'C'}`;
            else if (point.x === 1039) value = '01';
            else if (point.x === 918) value = '11';
            return { ok: true };
        },
        scroll: async (input: unknown) => { const { delta } = input as { delta: number }; view = delta > 0 ? 0 : 1; scrolls++; return { ok: true }; },
        record: async (row: unknown) => { rows.push(row as SkillScanRow); },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const rowChecks = await runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(rows).toHaveLength(21);
    expect(pages).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(advances).toBe(6);
    expect(scrolls).toBe(27);
    expect(rowChecks).toBe(20);
    expect(rows[0]).toEqual({ name: 'Skill 1 A', points: '100', maximum: '11', page: 1 });
    expect(rows[1].maximum).toBe('');
    expect(rows[20].name).toBe('Skill 7 C');
});

it('records the tenth value when every increment changes it', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const prefix = `
function gridMachine(){return {done:true,result:{window:{left:0,top:0,right:1512,bottom:846},nameHeader:{left:32,top:163,right:82,bottom:171},pointsHeader:{left:985,top:163,right:1012,bottom:171},pageIndicator:{left:986,top:116,right:1015,bottom:126},buttons:{left:{left:991,top:577,right:1010,bottom:596},right:{left:1030,top:577,right:1049,bottom:596}}}};}
function rowMachine(){return {done:true,result:{top:182,bottom:539,rows:[{nameRegion:{left:80},position:{x:180,y:210}}]}};}
function scrollMachine(){return {done:true,result:{atTop:true,atBottom:true,point:{x:530,y:340}}};}
function readMachine(){return {done:true,result:[{name:'Aim',points:'100',position:{x:180,y:210}}]};}
function buttonMachine(){return {done:true,result:{available:true}};}
function panelMachine(){return {done:true,result:{heading:{left:802,top:378,right:931,bottom:388},close:{left:1099,top:377,right:1108,bottom:388},confirm:{left:1037,top:627,right:1098,bottom:637},forbidden:{left:737,top:597,right:1127,bottom:665},increment:{x:918,y:540},pairs:[{digit:{left:917,top:556,right:922,bottom:566}},{digit:{left:942,top:556,right:948,bottom:566}}]}};}
function pageMachine(){throw new Error('Unexpected page advance');}
`;
    const source = prefix + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    let value = 0, increments = 0, recorded: SkillScanRow | undefined;
    const operations = {
        hideOverlays: async () => ({ window: { bounds: { left: 0, top: 0, right: 1512, bottom: 846 } } }), wait: async () => null, step: async () => null, page: async () => null, sample: async () => ({ rgb: 'AAAA' }),
        ocr: async (input: unknown) => { const a = input as { numeric?: boolean; region: { left: number; top: number } }; if (a.region.top < 130) return { text: '1/14' }; if (a.numeric) return { text: String(value).padStart(2, '0')[a.region.left < 930 ? 0 : 1] }; return { lines: a.region.left === 0 ? [] : [{ text: 'Aim', bounds: { left: 1, top: 1, right: 2, bottom: 2 } }] }; },
        click: async (input: unknown) => { if ((input as { point: { x: number } }).point.x === 918) { value++; increments++; } return { ok: true }; },
        record: async (row: unknown) => { recorded = row as SkillScanRow; throw new Error('recorded'); },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('recorded');
    expect(increments).toBe(10);
    expect(recorded?.maximum).toBe('10');
});

it('recovers an unreadable digit using the full displayed value', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const prefix = `
function gridMachine(){return {done:true,result:{window:{left:0,top:0,right:1512,bottom:846},nameHeader:{left:32,top:163,right:82,bottom:171},pointsHeader:{left:985,top:163,right:1012,bottom:171},pageIndicator:{left:986,top:116,right:1015,bottom:126},buttons:{left:{left:991,top:577,right:1010,bottom:596},right:{left:1030,top:577,right:1049,bottom:596}}}};}
function rowMachine(){return {done:true,result:{top:182,bottom:539,rows:[{nameRegion:{left:80},position:{x:180,y:210}}]}};}
function scrollMachine(){return {done:true,result:{atTop:true,atBottom:true,point:{x:530,y:340}}};}
function readMachine(){return {done:true,result:[{name:'Aim',points:'100',position:{x:180,y:210}}]};}
function buttonMachine(){return {done:true,result:{available:true}};}
function panelMachine(){return {done:true,result:{heading:{left:802,top:378,right:931,bottom:388},close:{left:1099,top:377,right:1108,bottom:388},confirm:{left:1037,top:627,right:1098,bottom:637},forbidden:{left:737,top:597,right:1127,bottom:665},increment:{x:907,y:540},value:{left:902,top:554,right:965,bottom:568},pairs:[{digit:{left:904,top:556,right:910,bottom:566}},{digit:{left:930,top:556,right:936,bottom:566}},{digit:{left:956,top:556,right:962,bottom:566}}]}};}
function pageMachine(){throw new Error('Unexpected page advance');}
`;
    const source = prefix + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    let fallbacks = 0, recorded: SkillScanRow | undefined;
    const operations = {
        hideOverlays: async () => ({ window: { bounds: { left: 0, top: 0, right: 1512, bottom: 846 } } }), wait: async () => null, step: async () => null, page: async () => null, sample: async () => ({ rgb: 'AAAA' }),
        ocr: async (input: unknown) => { const a = input as { numeric?: boolean; region: { left: number; right: number; top: number } }; if (a.region.top < 130) return { text: '1/14' }; if (a.numeric) { if (a.region.right - a.region.left > 40) { fallbacks++; return { text: '637' }; } throw new Error('Tesseract fallback could not read the value'); } return { lines: a.region.left === 0 ? [] : [{ text: 'Aim', bounds: { left: 1, top: 1, right: 2, bottom: 2 } }] }; },
        click: async () => ({ ok: true }), record: async (row: unknown) => { recorded = row as SkillScanRow; throw new Error('recorded'); },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('recorded');
    expect(recorded?.maximum).toBe('637');
    expect(fallbacks).toBe(6);
});

it('does not scroll a new page until its indicator is verified', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const prefix = `
function gridMachine(){return {done:true,result:{pageIndicator:{left:10,top:10,right:30,bottom:20},nameHeader:{left:20,top:30,right:70,bottom:40},pointsHeader:{left:100,top:30,right:140,bottom:40},buttons:{right:{left:145,top:150,right:160,bottom:165}}}};}
function rowMachine(){return {done:true,result:{rows:[],top:45,bottom:140}};}
function scrollMachine(){return {done:true,result:{atTop:false,point:{x:70,y:80}}};}
`;
    const source = prefix + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    let scrolls = 0;
    const operations = { hideOverlays: async () => ({ window: { bounds: { left: 0, top: 0, right: 200, bottom: 200 } } }), wait: async () => null, step: async () => null, page: async () => null, ocr: async () => ({ text: '2/14' }), scroll: async () => { scrolls++; } };
    // ============================================================================
    // ACT
    // ============================================================================
    const run = runSkillLayoutWorkflow(source, operations, new AbortController().signal, executeLayoutJavaScript, {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('Unexpected page while scanning page 1');
    expect(scrolls).toBe(0);
});

it('builds a scanner workflow from layout-owned reference data', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const catalog = [{ name: 'Aim', normalized: 'aim' }];
    // ============================================================================
    // ACT
    // ============================================================================
    const source = createGenericSkillScanWorkflow(catalog, 'QUJD');
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(source).toContain(JSON.stringify(catalog));
    expect(source).not.toContain('REFERENCE');
    expect(source).not.toContain("action: 'findGrid'");
});

it('scrolls back to recover overlap before accepting a new viewport', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = `function readMachine(){return {done:true,result:[{name:'C',points:'1',position:{x:180,y:210}}]};}\n` + GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g, '[]').replace(/REFERENCE/g, '"reference"');
    const state = { phase: 'read', sub: {}, page: 1, seen: ['A', 'B'], seenPages: [1, 1], previous: ['A', 'B'], rollback: 0, scroll: { point: { x: 530, y: 340 } }, window: { bounds: { left: 0, top: 0, right: 1512, bottom: 846 } }, grid: { nameHeader: { left: 32, top: 163 } } };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = Object.fromEntries(executeLayoutJavaScript(source, { workflowState: state, workflowResult: null }, 100000).map(item => [item.name, item.value]));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.action).toBe('step');
    expect(result.state.scrollDelta).toBe(120);
    expect(result.state.afterInput).toBe('scrolledBack');
    expect(result.state.previous).toEqual(['A', 'B']);
});

it('bundles the generic layout workflow and keeps its skill catalog synchronized', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const names = readFileSync(new URL('../relay/skill_names.txt', import.meta.url), 'utf8').trim().split('\n');
    // ============================================================================
    // ACT
    // ============================================================================
    const workflow = skillScannerLayout().scannerWorkflow;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(BUNDLED_SKILL_NAMES).toEqual(names);
    expect(workflow).toBe(BUNDLED_SKILL_SCANNER_WORKFLOW);
    expect(workflow).toContain('function gridMachine');
    expect(workflow).not.toContain("action:'findGrid'");
});
