interface CountdownState { status: string; monitoring: boolean; avatar?: string; nextRefreshAt?: number }

/** Format only a real scheduled refresh; no countdown exists in unscheduled states. */
function accountRefreshCountdown(account: CountdownState | undefined, now: number): string {
    if (!account?.avatar || !account.monitoring || !['waiting', 'connected', 'error'].includes(account.status) ||
        typeof account.nextRefreshAt !== 'number' || !Number.isFinite(account.nextRefreshAt)) return '';
    const seconds = Math.max(0, Math.ceil((account.nextRefreshAt - now) / 1000));
    if (seconds === 0) return 'Next refresh: due now';
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds % 3600 / 60);
    const remainder = seconds % 60;
    const time = hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}` : `${minutes}:${String(remainder).padStart(2, '0')}`;
    return `Next refresh in ${time}`;
}
export { accountRefreshCountdown };
export type { CountdownState };
