import React, { useEffect, useLayoutEffect, useRef, useState } from "react"
import ReactDOM from "react-dom"
import { StreamRenderSingle, StreamRenderSize } from "../../../stream/data"
import { getDefaultStore } from "jotai"
import { streamActionAtom } from "../../application/atoms/streamActions"
import { setupRefinedCalculator } from "../../../stream/refinedCalculator"
import { bindLayoutClick, layoutStateRevision, pendingLayoutValue, resetPendingLayoutState, LayoutStreamAction } from '../../../stream/layoutClick'
import { renderHunterItems } from '../../../stream/hunterItemsView'
import { renderTraderAuction } from '../../../stream/traderAuctionView'
import { setupOwnedVirtual } from '../../../stream/ownedVirtual'
import { OwnedPending } from '../../../stream/ownedPending'
import { CrafterRecipeQueueView } from '../../../stream/crafterRecipeQueue'
import { startItemActionTiming, paintItemActionTiming } from '../../../stream/itemActionTiming'
import messagesApi from '../../services/api/messages'
import StreamViewDiv from "../../../stream/StreamViewDiv"
import useBackground from "../hooks/UseBackground"
import { executeStreamClickAction } from "../../application/helpers/streamClick"
import { Component, traceError } from "../../../common/trace"

const previewActionQueues = new Map<string, Promise<unknown>>();

const StreamViewLayout = ({ id, layoutId, single, scale }: {
    id: string
    layoutId: string
    single: StreamRenderSingle,
    scale?: number
}) => {
    const shadowRootRef = useRef<HTMLDivElement>(null);

    const [shadowReady, setShadowReady] = useState(false);
    const [ownedVirtualRevision, setOwnedVirtualRevision] = useState(0);
    const [size, setSize] = useState<StreamRenderSize | undefined>();
    const owned = useRef(new OwnedPending());
    const ownedLayout = useRef(layoutId);
    if (ownedLayout.current !== layoutId) { owned.current.clear(); ownedLayout.current = layoutId; }
    const projection = owned.current.project(single);
    const displaySingle = projection.single;


    // Attach shadow root
    useEffect(() => {
        if (shadowRootRef.current && !shadowRootRef.current.shadowRoot) {
            shadowRootRef.current.attachShadow({ mode: 'open' });
            setShadowReady(true);
        }
    }, []);

    const current = useRef({ layoutId, single, generation: 0 });
    current.current = { layoutId, single, generation: current.current.generation + (current.current.layoutId === layoutId ? 0 : 1) };
    const previousLayout = useRef<string | undefined>(undefined);
    const crafterCatalogRequested = useRef(false);
    const crafterPendingLoads = useRef(0);
    const crafterRecipeQueue = useRef<CrafterRecipeQueueView | null>(null);

    useEffect(() => () => { crafterRecipeQueue.current?.close(); crafterRecipeQueue.current = null; }, []);

    useLayoutEffect(() => {
        const shadow = shadowRootRef.current?.shadowRoot;
        const root = shadow?.getElementById(id);
        if (!root || !shadow) return;
        if (previousLayout.current !== layoutId) { resetPendingLayoutState(root); previousLayout.current = layoutId; crafterCatalogRequested.current = false; crafterRecipeQueue.current?.close(); crafterRecipeQueue.current = null; }
        const generation = current.current.generation;
        const showCrafterLoading = () => {
            const status = root.querySelector<HTMLElement>('[data-crafter-loading]');
            if (status) status.textContent = crafterPendingLoads.current ? 'Loading crafting data…' : '';
        };
        showCrafterLoading();
        for (const timing of projection.confirmed) paintItemActionTiming(timing, 'confirmed-paint');
        root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input[data-state-input], textarea[data-state-input]').forEach(input => {
            if (shadow.activeElement !== input && input.value !== input.defaultValue) input.value = input.defaultValue;
        });
        const send = (value: string) => executeStreamClickAction(value, layoutId);
        const runAction = async (action: LayoutStreamAction) => {
            if (action.type === 'favorite' || action.type === 'unfavorite') {
                await messagesApi.saveTraderFavoriteConfirmed(action.name, action.type === 'favorite');
            } else if (action.type === 'include' || action.type === 'exclude') {
                const result = await getDefaultStore().set(streamActionAtom, { type: action.type, name: action.name });
                if ('error' in result) throw new Error(result.error);
            } else if (action.type === 'markup' || action.type === 'refined-markup') {
                const result = await getDefaultStore().set(streamActionAtom, { type: 'markup', name: action.name, value: action.value ?? '', unit: action.unit as '%' | '+' | '/k' });
                if ('error' in result) throw new Error(result.error);
            } else if (action.type === 'inventory-session-start' || action.type.startsWith('crafter-') || action.type.startsWith('trader-')) {
                return await messagesApi.saveTraderActionConfirmed(action);
            } else throw new Error('This action is unavailable.');
        };
        bindLayoutClick(root, send, (action, options) => {
            const guardRevision = options?.guardState ? layoutStateRevision(root, options.guardState) : undefined;
            const unitRevision = options?.unitState ? layoutStateRevision(root, options.unitState) : undefined;
            const pendingUnit = options?.unitState ? pendingLayoutValue(root, options.unitState) : undefined;
            if (typeof pendingUnit === 'string') action.unit = pendingUnit;
            const input = options?.valueState ? Array.from(root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input[data-state-input], textarea[data-state-input]')).find(element => element.dataset.stateInput === options.valueState) : undefined;
            if (options?.valueState && action.value === undefined) action.value = input?.value ?? String(current.current.single.data[options.valueState] ?? '');
            const optimistic = action.type === 'trader-hide-name' && (action.value === 'true' || action.value === 'false') && !!(current.current.single.data as any).ownedView;
            const timing = optimistic ? startItemActionTiming() : undefined;
            if (timing) action.timing = timing;
            const intent = optimistic ? owned.current.begin(action.name, action.value === 'true', timing) : undefined;
            if (intent !== undefined) { setOwnedVirtualRevision(value => value + 1); paintItemActionTiming(timing, 'pending-paint'); }
            const crafterLoad = action.type === 'crafter-catalog-refresh' || action.type === 'crafter-recipe-load' || action.type === 'crafter-recipe-ensure' || action.type === 'crafter-material-load';
            if (crafterLoad) { crafterPendingLoads.current++; showCrafterLoading(); }
            const queueKey = `${action.type === 'favorite' || action.type === 'unfavorite' ? 'favorite' : action.type === 'include' || action.type === 'exclude' ? 'inclusion' : action.type}:${action.name}`;
            const pending = (previewActionQueues.get(queueKey) ?? Promise.resolve()).catch(() => {}).then(() => runAction(action));
            previewActionQueues.set(queueKey, pending);
            void pending.then(() => {
                if (intent !== undefined) { if (!owned.current.finish(action.name, intent, true)) return; setOwnedVirtualRevision(value => value + 1); }
                if (current.current.generation !== generation || !root.isConnected) return;
                if (options?.guardState && layoutStateRevision(root, options.guardState) !== guardRevision) return;
                if (options?.guardState && options.unitState && layoutStateRevision(root, options.unitState) !== unitRevision) return;
                if (options?.guardState && options.valueState) {
                    const field = Array.from(root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input[data-state-input], textarea[data-state-input]')).find(element => element.dataset.stateInput === options.valueState);
                    if (!field || field.value !== action.value) return;
                }
                const updates: Record<string, string | null> = { streamActionError: '' };
                for (const key of options?.clearState?.split(',').map(part => part.trim()).filter(Boolean) ?? []) {
                    const field = key === options?.valueState ? Array.from(root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input[data-state-input], textarea[data-state-input]')).find(element => element.dataset.stateInput === key) : undefined;
                    if (key === options?.valueState && (!field || field.value !== action.value)) continue;
                    updates[key] = null;
                }
                send('set-state:' + JSON.stringify(updates));
            }, error => {
                if (intent !== undefined) { const unknown = /did not confirm|timed out|timeout/i.test(error instanceof Error ? error.message : String(error)); if (!owned.current.finish(action.name, intent, false, unknown)) return; setOwnedVirtualRevision(value => value + 1); if (unknown) void runAction({ type: 'trader-refresh', name: action.name }).then(result => { const hidden = (result as unknown as { hidden?: unknown })?.hidden; if (typeof hidden === 'boolean') { owned.current.resolve(action.name, intent, hidden); setOwnedVirtualRevision(value => value + 1); } }).catch(() => {}); }
                if (current.current.generation === generation && root.isConnected) send('set-input:' + JSON.stringify({ key: 'streamActionError', value: error instanceof Error ? error.message : String(error) }));
            }).finally(() => { if (previewActionQueues.get(queueKey) === pending) previewActionQueues.delete(queueKey); if (crafterLoad) { crafterPendingLoads.current--; if (current.current.generation === generation && root.isConnected) showCrafterLoading(); } });
        });
        const recipeTrigger = root.querySelector<HTMLButtonElement>('[data-crafter-recipe-autoload]');
        if (recipeTrigger && !previewActionQueues.has(`crafter-recipe-ensure:${recipeTrigger.dataset.actionName ?? ''}`)) recipeTrigger.click();
        const materialTrigger = root.querySelector<HTMLButtonElement>('[data-crafter-item-autoload]');
        if (materialTrigger && !previewActionQueues.has(`crafter-material-load:${materialTrigger.dataset.actionName ?? ''}`)) materialTrigger.click();
        const catalogTrigger = root.querySelector<HTMLButtonElement>('[data-crafter-autoload]');
        if (catalogTrigger && !crafterCatalogRequested.current) { crafterCatalogRequested.current = true; catalogTrigger.click(); }
        if (root.querySelector('[data-crafter-queue]')) {
            crafterRecipeQueue.current ??= new CrafterRecipeQueueView(action => runAction(action), message => send('set-input:' + JSON.stringify({ key: 'streamActionError', value: message })));
            crafterRecipeQueue.current.update(root, single.data.crafterSource as any);
        } else { crafterRecipeQueue.current?.close(); crafterRecipeQueue.current = null; }
        const hunterRoot = root.querySelector<HTMLElement>('[data-hunter-items]');
        if (hunterRoot) renderHunterItems(hunterRoot, layoutId, single.data, async action => { await runAction(action) }, value => send(`set:hunterItemsState=${value}`));
        const traderRoot = root.querySelector<HTMLElement>('[data-trader-auction]');
        if (traderRoot) renderTraderAuction(traderRoot, layoutId, single.data, async action => { await runAction(action) }, value => send(`set:traderAuctionState=${value}`));
        const cleanupOwnedVirtual = setupOwnedVirtual(root, id, displaySingle, () => setOwnedVirtualRevision(value => value + 1));
        return () => { cleanupOwnedVirtual(); root.onclick = null; root.oninput = null; root.onchange = null; };
    }, [id, layoutId, shadowReady, single, ownedVirtualRevision]);

    useLayoutEffect(() => {
        const root = shadowRootRef.current?.shadowRoot;
        if (root) setupRefinedCalculator(root, layoutId, single.data.inventoryMarkups as any, async (name, value, unit) => {
            const result = await getDefaultStore().set(streamActionAtom, { type: "markup", name, value, unit: unit as "%" | "/k" | "+" });
            if ('error' in result) throw new Error(result.error);
        });
    }, [shadowReady, single, layoutId]);

    // Measure layout size after rendering
    useEffect(() => {
        if (!shadowReady) return;

        const timeout = setTimeout(() => {
            const contentRect = shadowRootRef.current?.shadowRoot?.querySelector('.layout-root')?.getBoundingClientRect();
            if (contentRect) {
                const newWidth = contentRect.width;
                const newHeight = contentRect.height;
                setSize(prev => {
                    if (prev && prev.width === newWidth && prev.height === newHeight) {
                        return prev;
                    }
                    return { width: newWidth, height: newHeight };
                });
            }
        }, 0); // delay to wait for DOM paint

        return () => clearTimeout(timeout);
    }, [shadowReady, single, scale]);

    useBackground(single.layout?.backgroundType, id, shadowRootRef.current?.shadowRoot, size);

    if (!single.layout) {
        traceError(Component.StreamBackground, `Layout not found for layoutId: ${layoutId}`);
        return <div>Layout not found</div>;
    }

    const children = <StreamViewDiv id={id} size={size} single={displaySingle} scale={scale} uncontrolledInputs />

    return (
        <div {...(!size && { style: { visibility: 'hidden' }})} ref={shadowRootRef}>
            {shadowReady && shadowRootRef.current?.shadowRoot &&
                ReactDOM.createPortal(children, shadowRootRef.current.shadowRoot)}
        </div>
    );
};

export default StreamViewLayout;
