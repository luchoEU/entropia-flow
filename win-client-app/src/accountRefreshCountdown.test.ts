import { describe, expect, it } from 'bun:test';
import { accountRefreshCountdown } from './accountRefreshCountdown';

describe('account refresh countdown', () => {
    it('counts down from an actual scheduled deadline and reports when it is due', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const account = { status: 'waiting', monitoring: true, avatar: 'Full Avatar Name', nextRefreshAt: 125_000 };

        // ============================================================================
        // ACT
        // ============================================================================
        const values = [accountRefreshCountdown(account, 5_000), accountRefreshCountdown(account, 64_500), accountRefreshCountdown(account, 125_000)];

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(values).toEqual(['Next refresh in 2:00', 'Next refresh in 1:01', 'Next refresh: due now']);
        expect(accountRefreshCountdown({ ...account, status: 'error', nextRefreshAt: 3_605_000 }, 5_000)).toBe('Next refresh in 1:00:00');
    });

    it('hides countdowns for paused, active, signed-out, authentication and unscheduled errors', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const account = { status: 'waiting', monitoring: true, avatar: 'Full Avatar Name', nextRefreshAt: 100_000 };

        // ============================================================================
        // ACT
        // ============================================================================
        const values = ['paused', 'refreshing', 'signed-out', 'sign-in-required', 'signing-in'].map(status => accountRefreshCountdown({ ...account, status }, 0));
        values.push(accountRefreshCountdown({ ...account, monitoring: false }, 0));
        values.push(accountRefreshCountdown({ ...account, status: 'error', nextRefreshAt: undefined }, 0));
        values.push(accountRefreshCountdown({ ...account, nextRefreshAt: NaN }, 0));

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(values.every(value => value === '')).toBe(true);
    });
});
