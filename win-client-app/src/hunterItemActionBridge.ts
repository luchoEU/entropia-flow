import { markItemActionTiming, type ItemActionTiming } from '../../chrome-extension/src/stream/itemActionTiming';
import { sendMessageToMain } from './messages';
import { itemActionError, itemActionResultKey } from '../../chrome-extension/src/stream/traderFavorites';
export async function sendHunterItemAction(action: { type: string, name: string, value?: string, unit?: string, timing?: ItemActionTiming }): Promise<{ hidden: boolean } | void> {
    const requestId = crypto.randomUUID();
    const key = itemActionResultKey(requestId);
    await sendMessageToMain('hunter-item-action-request', { requestId, action });
    const networkLoad = ['crafter-catalog-refresh', 'crafter-recipe-load', 'crafter-recipe-ensure', 'crafter-material-load'].includes(action.type);
    const deadline = Date.now() + (networkLoad ? 120000 : 10000);
    try {
        while (Date.now() < deadline) {
            try {
                const reply = JSON.parse(await Neutralino.storage.getData(key)) as { error?: string; hidden?: boolean };
                if (reply.error) { markItemActionTiming(action.timing, 'failed'); throw new Error(reply.error); }
                return typeof reply.hidden === 'boolean' ? { hidden: reply.hidden } : undefined;
            } catch (error) { if ((error as { code?: string })?.code !== 'NE_ST_NOSTKEX') throw error; }
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        throw new Error('The backend did not confirm the item change.');
    } catch (error) { throw new Error(itemActionError(error)); }
    finally { await Neutralino.storage.setData(key, null!).catch(() => {}); }
}
