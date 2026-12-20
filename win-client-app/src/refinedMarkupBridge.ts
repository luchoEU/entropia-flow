import { sendMessageToMain } from './messages';
import { saveRefinedFailure, directCommandError, type RefinedFailureDetails } from './directRelayMain';

/** 50 characters with a UUID, the longest key Neutralino storage accepts. */
export function refinedMarkupResultKey(requestId: string): string { return `markup-result-${requestId}`; }

/** Request a backend save and wait for its acknowledgement, including failures. */
export async function saveRefinedMarkup(name: string, value: string, unit: string): Promise<void> {
    const requestId = crypto.randomUUID();
    const key = refinedMarkupResultKey(requestId);
    const started = Date.now();
    let phase: RefinedFailureDetails['phase'] = 'queued';
    let reason: RefinedFailureDetails['reason'] = 'delivery-failed';
    let outcome: RefinedFailureDetails['outcome'] = 'unknown';
    try {
        await sendMessageToMain('refined-markup-request', { requestId, name, value, unit }, undefined, event => {
            if (event === 'target-queue-started' || event === 'target-transition-complete') phase = 'delivery';
            else if (event === 'target-direct-send') phase = 'direct-send';
            else if (event === 'target-storage-write-start') phase = 'storage-write';
        });
        phase = 'acknowledgement';
        reason = 'unexpected';
        const deadline = Date.now() + 10000;
        while (Date.now() < deadline) {
            try {
                const reply = JSON.parse(await Neutralino.storage.getData(key)) as { error?: string };
                if (reply.error) {
                    const known: Record<string, RefinedFailureDetails['reason']> = { 'Enter a valid markup': 'invalid-markup', 'Backend markup is unavailable or has changed; refresh and retry': 'markup-unavailable', 'Invalid material or markup unit': 'invalid-material', 'Backend is unavailable': 'backend-unavailable', 'Backend is not connected': 'backend-unavailable' };
                    reason = known[reply.error] ?? 'backend-failed';
                    phase = ['invalid-markup', 'markup-unavailable', 'invalid-material'].includes(reason) ? 'backend-validation' : 'backend';
                    outcome = phase === 'backend-validation' || reason === 'backend-unavailable' ? 'rejected' : 'unknown';
                    throw new Error(reply.error);
                }
                return;
            } catch (error) {
                if ((error as { code?: string })?.code !== 'NE_ST_NOSTKEX') throw error;
            }
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        reason = 'acknowledgement-timeout';
        throw new Error('The backend did not confirm the markup change.');
    } catch (error) {
        const diagnostic = await saveRefinedFailure('markup', error, { phase, reason, outcome, requestId, elapsedMs: Date.now() - started });
        throw new Error(`${directCommandError(error)} ${diagnostic}`);
    } finally { await Neutralino.storage.setData(key, null!).catch(() => {}); }
}
