import { sendMessageToMain } from './messages';
export async function sendHunterItemAction(action: { type: string, name: string, value?: string, unit?: string }): Promise<void> {
    const requestId = crypto.randomUUID();
    const key = `hunter-item-action-result-${requestId}`;
    await sendMessageToMain('hunter-item-action-request', { requestId, action });
    const deadline = Date.now() + 10000;
    try {
        while (Date.now() < deadline) {
            try {
                const reply = JSON.parse(await Neutralino.storage.getData(key)) as { error?: string };
                if (reply.error) throw new Error(reply.error);
                return;
            } catch (error) { if ((error as { code?: string })?.code !== 'NE_ST_NOSTKEX') throw error; }
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        throw new Error('The backend did not confirm the item change.');
    } finally { await Neutralino.storage.setData(key, null!).catch(() => {}); }
}
