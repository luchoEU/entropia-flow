export { accountRefreshCountdown } from '../../chrome-extension/src/stream/accountRefreshCountdown';
export type { CountdownState } from '../../chrome-extension/src/stream/accountRefreshCountdown';
import { standaloneStatusMessage, type StandaloneAccountStatus } from '../../chrome-extension/src/stream/accountRefreshCountdown';

function liveStatusData<T extends Record<string, any>>(data: T, account: StandaloneAccountStatus | undefined, now: number): T {
    if (!account || typeof data.message !== 'string') return data;
    return { ...data, message: standaloneStatusMessage(account, now) };
}
export { liveStatusData };
