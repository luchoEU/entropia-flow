/** @jest-environment node */
import { describe, expect, test } from '@jest/globals';
import { compactCopy, restoreCopy } from './compactCopy';

describe('large Definition copy values', () => {
    test('round trips a large value and keeps small values unchanged', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const value = 'inventory \u2603 '.repeat(10000);
        // ============================================================================
        // ACT
        // ============================================================================
        const compact = await compactCopy(value);
        const restored = await restoreCopy(compact.value, compact.compressed);
        const small = await compactCopy('small');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(restored).toBe(value);
        expect(compact.compressed).toBe(true);
        expect(compact.value.length).toBeLessThan(value.length / 2);
        expect(small).toEqual({ value: 'small', compressed: false });
    });
});
