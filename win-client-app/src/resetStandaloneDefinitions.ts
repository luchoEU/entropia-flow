import { STORAGE_VIEW_STREAM } from '../../chrome-extension/src/common/const';
import { createInitialStreamState, resetLegacyDefinitions } from '../../chrome-extension/src/stream/defaultLayouts';
import { ResetTransaction, type ResetChange, type ResetStore } from '../../chrome-extension/src/stream/resetTransaction';
import type IStorageArea from '../../chrome-extension/src/chrome/IStorageArea';
import type { StreamStateIn } from '../../chrome-extension/src/view/application/state/stream';
import type { RoleFavorites } from '../../chrome-extension/src/view/application/state/role';

const FAVORITES_KEY = 'jotai-v1-favorites';
const JOURNAL_KEY = 'definition-reset-journal-v2';

/** Called by the main process before opening windows or starting the socket. */
async function resetStandaloneDefinitions(area: IStorageArea, debug: ResetStore & { keys(): Promise<string[]> }): Promise<void> {
    const transaction = new ResetTransaction({ stream: area, debug }, area, JOURNAL_KEY);
    await transaction.recover();
    const old = await area.get(STORAGE_VIEW_STREAM) as StreamStateIn | undefined;
    if (old?.definitionVersion === 2) return;
    if (old?.definitionVersion !== undefined && old.definitionVersion !== 1) throw new Error('Unsupported layout storage version');
    const defaults = createInitialStreamState();
    const favorites = await area.get(FAVORITES_KEY) as RoleFavorites | undefined;
    if (favorites !== undefined && (!favorites || typeof favorites !== 'object' || Array.isArray(favorites))) throw new Error('Invalid layout favorites');
    const preserved = favorites && Object.fromEntries(Object.entries(favorites).map(([role, ids]) => {
        if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) throw new Error('Invalid layout favorites');
        return [role, ids.filter(id => Object.prototype.hasOwnProperty.call(defaults.layouts, id))];
    }));
    const ids = new Set([...Object.keys(old?.layouts ?? {}), ...Object.keys(old?.trashLayouts ?? {}), ...Object.keys(old?.layoutEditing ?? {})]);
    // The ld_ namespace is exclusively layout diagnostics, including prompts
    // and conversations whose original definition may already have been trashed.
    const debugKeys = (await debug.keys()).filter(key => /^ld_[a-f0-9]{20}_[evau]_[a-f0-9]{20}$/.test(key));
    const changes: ResetChange[] = [
        { store: 'stream', key: STORAGE_VIEW_STREAM, value: old ? resetLegacyDefinitions(old) : defaults },
        ...(favorites ? [{ store: 'stream', key: FAVORITES_KEY, value: preserved }] : []),
        ...[...ids].map(id => ({ store: 'stream', key: `layout-agent-status:${id}`, remove: true })),
        ...debugKeys.map(key => ({ store: 'debug', key, remove: true })),
    ];
    await transaction.run(changes);
}

export { resetStandaloneDefinitions };
