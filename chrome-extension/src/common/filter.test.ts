import { multiIncludes } from "./filter";

describe('multiIncludes', () => {
    it('should work with ! as separator', () => {
        expect(multiIncludes('WTB [Rare Mayhem Token]', 'WTB![Rare Mayhem Token]')).toBeTruthy();
    });
    it('matches trade alternatives while preserving other terms and exact filters', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sell = 'Selling oil'
        const buy = 'Buying ore'
        // ============================================================================
        // ACT
        // ============================================================================
        const results = [multiIncludes('WTS oil', sell, true), multiIncludes('wtb ore', buy, true),
            multiIncludes('wts ore', sell, true), multiIncludes('wts', sell), multiIncludes('!wts', sell, true)]
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(results).toEqual([true, true, false, false, false])
    });
});
