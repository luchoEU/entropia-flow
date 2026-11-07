import { sendMessageToMain } from './messages';
import { saveRefinedFailure, directCommandError } from './directRelayMain';

/** Request a backend save and wait for its acknowledgement, including failures. */
export async function saveRefinedMarkup(name: string, value: string, unit: string): Promise<void> {
    const requestId = crypto.randomUUID();
    const key = `refined-markup-result-${requestId}`;
    try {
        await sendMessageToMain('refined-markup-request', { requestId, name, value, unit });
        const deadline = Date.now() + 10000;
        while (Date.now() < deadline) {
            try {
                const reply = JSON.parse(await Neutralino.storage.getData(key)) as { error?: string };
                if (reply.error) throw new Error(reply.error);
                return;
            } catch (error) {
                if ((error as { code?: string })?.code !== 'NE_ST_NOSTKEX') throw error;
            }
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        throw new Error('The backend did not confirm the markup change.');
    } catch (error) {
        const diagnostic = await saveRefinedFailure('markup', error);
        throw new Error(`${directCommandError(error)} ${diagnostic}`);
    } finally { await Neutralino.storage.setData(key, null!).catch(() => {}); }
}
