import { describe, expect, it } from 'bun:test';
import { accountRefreshCountdown } from './accountRefreshCountdown';
import * as countdown from './accountRefreshCountdown';

describe('account refresh countdown', () => {
    it('reproduces skipped seconds when a slow calculation supplies the only snapshots', () => {
        // ARRANGE
        const account = { status: 'waiting', monitoring: true, avatar: 'Avatar', nextRefreshAt: 10_000 };
        // ACT
        const snapshots = [0, 3_000].map(now => accountRefreshCountdown(account, now));
        // ASSERT
        expect(snapshots).toEqual(['Next refresh in 0:10', 'Next refresh in 0:07']);
    });

    it('updates presentation independently of slow snapshots and preserves other data', () => {
        // ARRANGE
        const account = { status: 'waiting', monitoring: true, avatar: 'Avatar', nextRefreshAt: 10_000 };
        const common = { message: 'Next refresh in 0:10', loot: 42 };
        // ACT
        const frames = [0, 1_000, 2_000, 3_000, 10_000].map(now => countdown.liveStatusData(common, account, now));
        const replaced = countdown.liveStatusData(common, { ...account, nextRefreshAt: 20_000 }, 3_000);
        const paused = countdown.liveStatusData(common, { ...account, status: 'paused' }, 3_000);
        // ASSERT
        expect(frames.map(frame => frame.message)).toEqual(['Next refresh in 0:10', 'Next refresh in 0:09', 'Next refresh in 0:08', 'Next refresh in 0:07', 'Next refresh: due now']);
        expect(frames.every(frame => frame.loot === 42)).toBe(true);
        expect(replaced.message).toBe('Next refresh in 0:17');
        expect(paused.message).toBe('Monitoring paused.');
        expect(countdown.liveStatusData({ loot: 42 }, account, 0)).toEqual({ loot: 42 });
        expect(countdown.liveStatusData({ message: { custom: 1 } }, account, 0)).toEqual({ message: { custom: 1 } });
        expect(countdown.liveStatusData(common, { ...account, status: 'error', message: 'Retrying' }, 3_000).message).toBe('Retrying — Next refresh in 0:07');
        expect(countdown.liveStatusData(common, { ...account, nextRefreshAt: undefined }, 3_000).message).toBe('Waiting for next refresh.');
        expect(countdown.liveStatusData(common, undefined, 3_000)).toEqual(common);
        expect(account.nextRefreshAt).toBe(10_000);
    });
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
