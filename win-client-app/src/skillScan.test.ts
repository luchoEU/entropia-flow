import { expect, it } from 'bun:test';
import { scanSkills, skillScanCsv, type SkillScanAdapter, type SkillScanRow } from './skillScan';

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
