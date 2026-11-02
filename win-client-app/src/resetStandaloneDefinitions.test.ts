import { describe, expect, it } from 'bun:test';
import { STORAGE_VIEW_STREAM } from '../../chrome-extension/src/common/const';
import { createInitialStreamState } from '../../chrome-extension/src/stream/defaultLayouts';
import { resetStandaloneDefinitions } from './resetStandaloneDefinitions';
import { layoutDebugPrefix } from './layoutDebug';

function makeArea() {
    const values = new Map<string, unknown>();
    return {
        values,
        get: async (key: string) => structuredClone(values.get(key)),
        set: async (key: string, value: unknown) => { values.set(key, structuredClone(value)); },
        remove: async (key: string) => { values.delete(key); },
        clear: async () => { values.clear(); },
        keys: async () => [...values.keys()],
    };
}

describe('standalone definition reset', () => {
    it('resets only legacy layouts and their favorites once', async () => {
        // ARRANGE
        const area = makeArea();
        const debug = makeArea();
        const old = createInitialStreamState() as any;
        delete old.definitionVersion;
        old.layouts.custom = { name: 'Custom', specification: 'private', parameters: [{ value: 7 }] };
        old.layouts['entropiaflow.hunt'].state = { old: true };
        old.layouts['entropiaflow.hunt'].backgroundType = 3;
        old.trashLayouts.deleted = { name: 'Deleted' };
        old.layoutEditing = { custom: { undo: [], redo: [], conversation: ['old'] } };
        old.modules = [{ id: 'mine', source: 'return 1' }];
        old.view = ['custom', 'entropiaflow.hunt'];
        await area.set(STORAGE_VIEW_STREAM, old);
        await area.set('jotai-v1-favorites', { hunter: ['custom', 'entropiaflow.hunt'], crafter: ['deleted'] });
        await area.set('layout-agent-status:custom', { state: 'ready' });
        await area.set('inventory', { kept: true });
        const debugKey = `${await layoutDebugPrefix('custom')}e_${'f'.repeat(20)}`;
        await debug.set(debugKey, 'old prompt and conversation');
        await debug.set('unrelated-log', 'keep');
        // ACT
        await resetStandaloneDefinitions(area, debug);
        const reset = await area.get(STORAGE_VIEW_STREAM) as any;
        reset.layouts.newCustom = { name: 'New' };
        await area.set(STORAGE_VIEW_STREAM, reset);
        await resetStandaloneDefinitions(area, debug);
        const repeated = await area.get(STORAGE_VIEW_STREAM) as any;
        // ASSERT
        expect(repeated.layouts.custom).toBeUndefined();
        expect(repeated.layouts.newCustom.name).toBe('New');
        expect(repeated.trashLayouts).toEqual({});
        expect(repeated.layoutEditing).toEqual({});
        expect(repeated.layouts['entropiaflow.hunt'].state).toBeUndefined();
        expect(repeated.layouts['entropiaflow.hunt'].backgroundType).toBeUndefined();
        expect(repeated.modules).toEqual(old.modules);
        expect(repeated.view).toEqual(['entropiaflow.hunt']);
        expect(await area.get('jotai-v1-favorites')).toEqual({ hunter: ['entropiaflow.hunt'], crafter: [] });
        expect(await area.get('layout-agent-status:custom')).toBeUndefined();
        expect(await area.get('inventory')).toEqual({ kept: true });
        expect(await debug.get(debugKey)).toBeUndefined();
        expect(await debug.get('unrelated-log')).toBe('keep');
    });

    it('leaves old layout data intact if resetting favorites fails', async () => {
        // ARRANGE
        const area = makeArea();
        const debug = makeArea();
        const old = createInitialStreamState() as any;
        delete old.definitionVersion;
        old.layouts.custom = { name: 'Custom' };
        await area.set(STORAGE_VIEW_STREAM, old);
        await area.set('jotai-v1-favorites', { hunter: ['custom'] });
        const set = area.set;
        let failed = false;
        area.set = async (key, value) => { if (key === 'jotai-v1-favorites' && !failed) { failed = true; throw new Error('write failed'); } await set(key, value); };
        // ACT
        const result = resetStandaloneDefinitions(area, debug);
        // ASSERT
        await expect(result).rejects.toThrow('write failed');
        expect(await area.get(STORAGE_VIEW_STREAM)).toEqual(old);
        expect(await area.get('jotai-v1-favorites')).toEqual({ hunter: ['custom'] });
    });

    it('restores definitions and diagnostics if removing a diagnostic fails', async () => {
        // ARRANGE
        const area = makeArea();
        const debug = makeArea();
        const old = createInitialStreamState() as any;
        delete old.definitionVersion;
        old.layouts.custom = { name: 'Custom' };
        await area.set(STORAGE_VIEW_STREAM, old);
        const debugKey = `${await layoutDebugPrefix('custom')}e_${'f'.repeat(20)}`;
        await debug.set(debugKey, 'private history');
        const remove = debug.remove;
        let fail = true;
        debug.remove = async key => { if (fail) { fail = false; throw new Error('debug write failed'); } await remove(key); };
        // ACT / ASSERT
        await expect(resetStandaloneDefinitions(area, debug)).rejects.toThrow('debug write failed');
        expect(await area.get(STORAGE_VIEW_STREAM)).toEqual(old);
        expect(await debug.get(debugKey)).toBe('private history');
    });
});
