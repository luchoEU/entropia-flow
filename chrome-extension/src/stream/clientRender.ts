import { init, attributesModule, propsModule, styleModule, VNode } from 'snabbdom'
import { StreamRenderSingle, StreamRenderSize } from "./data"
import StreamViewDiv from "./StreamViewDiv"
import reactElementToVNode from "./ReactToSnabb"
import loadBackground from "./background"
import { toCamelCase } from '../common/css'
import { captureRefinedCalculatorFocus, fitRefinedCalculatorViewport, restoreRefinedCalculatorFocus, setupRefinedCalculator } from './refinedCalculator'
import { captureLayoutSearch, restoreLayoutSearch, setupLayoutSearch } from './layoutSearch'
import { saveScrollPositions, restoreScrollPositions } from './scroll'
import { bindLayoutClick, layoutStateRevision, pendingLayoutValue, resetPendingLayoutState, restoreReplacementFocus, observeLayoutOverflow } from './layoutClick'
import { renderHunterItems } from './hunterItemsView'
import { renderTraderAuction } from './traderAuctionView'
import { setupOwnedVirtual } from './ownedVirtual'
import { OwnedPending } from './ownedPending'
import { startItemActionTiming, paintItemActionTiming, beginMarkupEditorRender, finishMarkupEditorRender, measureMarkupRender, measureMarkupSizing } from './itemActionTiming'
import { itemActionError } from './traderFavorites'
import { layoutResize, nextLayoutResize, macLayoutSelectionResize, macStableResize } from './layoutResize'
import { CrafterRecipeQueueView } from './crafterRecipeQueue'

const patch = init([
    attributesModule,
    propsModule, // for setting properties on DOM elements
    styleModule, // handles styling on elements with support for animations
])

const STREAM_ID = 'stream'

let isRendering = false;
let previousView: string | object | undefined;
let previousRoot: HTMLElement | undefined;
let chooserChildren: VNode[] | undefined;
let viewGeneration = 0;
const actionQueues = new Map<string, Promise<unknown>>();
const sessionUndoUntil = new Map<string, number>();
const sessionUndoTimers = new Map<string, ReturnType<typeof setTimeout>>();
function showHunterUndo(root: HTMLElement, view: string): void {
    const reset = root.querySelector<HTMLButtonElement>('[data-session-reset]');
    const undo = root.querySelector<HTMLButtonElement>('[data-session-undo]');
    if (!reset || !undo) return;
    const seconds = Math.ceil(((sessionUndoUntil.get(view) ?? 0) - Date.now()) / 1000);
    reset.hidden = seconds <= 0 ? false : true;
    undo.hidden = seconds <= 0;
    const timer = sessionUndoTimers.get(view); if (timer) clearTimeout(timer);
    if (seconds > 0) { undo.textContent = `Undo (${seconds})`; sessionUndoTimers.set(view, setTimeout(() => { sessionUndoTimers.delete(view); if (root.isConnected) showHunterUndo(root, view); }, 1000)); }
    else { sessionUndoUntil.delete(view); sessionUndoTimers.delete(view); }
}

const ownedPending = new OwnedPending();
let lastOwnedSingle: StreamRenderSingle | undefined;
let lastOwnedView: string | object | undefined;
const crafterPendingLoads = new Map<string, number>()
const crafterCatalogRequested = new Set<string>()
let crafterRecipeQueue: CrafterRecipeQueueView | undefined

export async function render(single: StreamRenderSingle, dispatchOnClick: (action: string) => void, scale?: number, minSize?: StreamRenderSize, saveMarkup?: (name: string, value: string, unit: string) => Promise<void>, userSize?: StreamRenderSize, previousSize?: StreamRenderSize, nextLayout?: { viewport: StreamRenderSize, scale: number }, previousRequest?: StreamRenderSize, fitViewport = false, macSelectionBounds?: StreamRenderSize | null, stableMacZoom?: number, hunterAction?: (action: { type: string, name: string, value?: string, unit?: string, timing?: import('./itemActionTiming').ItemActionTiming }) => Promise<void | { hidden?: boolean }>, liveMacResize = false, macContentBounds?: StreamRenderSize): Promise<StreamRenderSize | null> {
    if (isRendering) {
        return null;
    }

    isRendering = true;
    try {
        beginMarkupEditorRender();
        if (!single.layout) {
            throw new Error('Undefined layout!');
        }
        const preserveChildren = true;

        // render
        let streamElement: HTMLElement | null = document.getElementById(STREAM_ID);
        const view = single.viewId ?? single.layout;
        if (lastOwnedView !== view) { ownedPending.clear(); lastOwnedView = view; }
        lastOwnedSingle = single;
        const projected = ownedPending.project(single);
        const displaySingle = projected.single;
        const focused = streamElement?.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
        const { scrollPositions, searchState, calculatorFocus } = measureMarkupRender('focus-scroll', () => ({
            scrollPositions: streamElement && previousRoot === streamElement && previousView === view ? saveScrollPositions(streamElement) : [],
            searchState: streamElement && previousRoot === streamElement && previousView === view ? captureLayoutSearch(streamElement) : [],
            calculatorFocus: streamElement && previousRoot === streamElement && previousView === view ? captureRefinedCalculatorFocus(streamElement) : undefined,
        }));
        const element = StreamViewDiv({ id: STREAM_ID, size: undefined, single: displaySingle, scale });
        const vNode: VNode | null = measureMarkupRender('virtual-node', () => reactElementToVNode(element));
        if (!streamElement || !vNode) {
            throw new Error('Failed to render stream!');
        }

        measureMarkupRender('dom-patch', () => {
            if (streamElement!.children.length > 0) {
                // patch root element manually to preserve canvas
                if (vNode.data?.style) {
                    Object.entries(vNode.data.style)
                        .forEach(([k, v]) => streamElement!.style[k] = v);
                    Array.from(streamElement.style)
                        .filter(s => s !== 'color' && !vNode.data!.style![toCamelCase(s)]) // color is handled by background
                        .forEach(s => streamElement!.style.removeProperty(s));
                } else {
                    streamElement.removeAttribute('style');
                }
                // Keep the layout stylesheet in sync without disturbing the background canvas.
                // A minimized layout has no stylesheet; retaining the old one can keep
                // its minimum dimensions active. Restore the style node when needed.
                const wantsStyle = vNode.children?.some(child => typeof child === 'object' && child?.sel === 'style') ?? false;
                const styles = Array.from(streamElement.children).filter(child => child.tagName === 'STYLE');
                if (!wantsStyle) styles.forEach(style => style.remove());
                else if (!styles.length) streamElement.insertBefore(document.createElement('style'), streamElement.children[1] ?? null);
                if (vNode.children) {
                    for (let i = 0; i < streamElement.children.length && i < vNode.children.length; i++) {
                        const prior = preserveChildren && previousView === view && previousRoot === streamElement ? chooserChildren?.[i] : undefined;
                        vNode.children[i] = patch(prior ?? streamElement.children[i], vNode.children[i] as VNode);
                    }
                }
            } else {
                patch(streamElement, vNode);
            }
        });
        streamElement = document.getElementById(STREAM_ID); // get it again after patch
        if (!streamElement) {
            throw new Error('Failed to render stream!');
        }
        chooserChildren = preserveChildren ? vNode.children as VNode[] : undefined;
        if (previousView !== view || previousRoot !== streamElement) { viewGeneration++; resetPendingLayoutState(streamElement); }
        const actionGeneration = viewGeneration;
        const showCrafterLoading = () => {
            const status = streamElement?.querySelector<HTMLElement>('[data-crafter-loading]')
            if (status) status.textContent = crafterPendingLoads.get(String(view)) ? 'Loading crafting data…' : ''
        }
        showCrafterLoading();

        for (const timing of projected.confirmed) paintItemActionTiming(timing, 'confirmed-paint');
        const redrawOwned = (timing?: ReturnType<typeof startItemActionTiming>, matches?: () => boolean) => {
            const redraw = () => {
                if (lastOwnedView !== view || !lastOwnedSingle) return;
                if (isRendering) { requestAnimationFrame(redraw); return; }
                void render(lastOwnedSingle, dispatchOnClick, scale, minSize, saveMarkup, userSize, previousSize, nextLayout, previousRequest, fitViewport, macSelectionBounds, stableMacZoom, hunterAction, liveMacResize, macContentBounds).then(() => paintItemActionTiming(timing, 'pending-paint', matches));
            };
            requestAnimationFrame(redraw);
        };
        // add click handlers
        bindLayoutClick(streamElement, dispatchOnClick, (action, options) => {
            if (action.type === 'session-reset' || action.type === 'session-undo') action.name = String(view);
            const guardRevision = options?.guardState ? layoutStateRevision(streamElement!, options.guardState) : undefined;
            const unitRevision = options?.unitState ? layoutStateRevision(streamElement!, options.unitState) : undefined;
            const pendingUnit = options?.unitState ? pendingLayoutValue(streamElement!, options.unitState) : undefined;
            if (typeof pendingUnit === 'string') action.unit = pendingUnit;
            const report = (value: string) => dispatchOnClick('set-input:' + JSON.stringify({ key: 'streamActionError', value }));
            const input = options?.valueState ? Array.from(streamElement!.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input[data-state-input], textarea[data-state-input], select[data-state-input]')).find(element => element.dataset.stateInput === options.valueState) : undefined;
            if (options?.valueState && action.value === undefined) action.value = input?.value ?? String(single.data[options.valueState] ?? '');
            const run = action.type === 'refined-markup'
                ? saveMarkup ? () => saveMarkup(action.name, action.value ?? '', action.unit ?? '') : undefined
                : hunterAction ? () => hunterAction(action) : undefined;
            if (!run) { report('This action is unavailable.'); return; }
            const optimistic = action.type === 'trader-hide-name' && (action.value === 'true' || action.value === 'false') && !!(single.data as any).ownedView;
            const timing = optimistic ? startItemActionTiming() : undefined;
            if (timing) action.timing = timing;
            const intent = optimistic ? ownedPending.begin(action.name, action.value === 'true', timing) : undefined;
            if (intent !== undefined) {
                const ownedView = (single.data as any).ownedView;
                const matches = () => {
                    if (lastOwnedView !== view || !streamElement?.isConnected) return false;
                    const controls = Array.from(streamElement.querySelectorAll<HTMLElement>('[data-stream-action="trader-hide-name"]')).filter(control => control.dataset.actionName === action.name);
                    if (action.value === 'true' && !ownedView.showHidden && !ownedView.favorites) return controls.length === 0;
                    return controls.length > 0 && controls.every(control => control.dataset.actionValue === (action.value === 'true' ? 'false' : 'true'));
                };
                redrawOwned(timing, matches);
            }
            const crafterLoad = action.type === 'crafter-catalog-refresh' || action.type === 'crafter-recipe-load' || action.type === 'crafter-recipe-ensure' || action.type === 'crafter-material-load';
            if (crafterLoad) { crafterPendingLoads.set(String(view), (crafterPendingLoads.get(String(view)) ?? 0) + 1); showCrafterLoading(); }
            const queueKey = `${action.type === 'favorite' || action.type === 'unfavorite' ? 'favorite' : action.type === 'include' || action.type === 'exclude' ? 'inclusion' : action.type}:${action.name}`;
            // Audio playback must be unlocked within the initiating user gesture.
            const pending = action.type === 'conversation-voice-start' && !actionQueues.has(queueKey)
                ? Promise.resolve(run())
                : (actionQueues.get(queueKey) ?? Promise.resolve()).catch(() => {}).then(run);
            actionQueues.set(queueKey, pending);
            void pending.then(() => {
                if (action.type === 'session-reset' || action.type === 'session-undo') {
                    const id = String(view);
                    if (action.type === 'session-reset') sessionUndoUntil.set(id, Date.now() + 5000); else sessionUndoUntil.delete(id);
                    if (viewGeneration === actionGeneration) showHunterUndo(streamElement!, id);
                }
                if (intent !== undefined) { if (!ownedPending.finish(action.name, intent, true)) return; redrawOwned(); }
                if (viewGeneration !== actionGeneration) return;
                if (options?.guardState && layoutStateRevision(streamElement!, options.guardState) !== guardRevision) return;
                if (options?.guardState && options.unitState && layoutStateRevision(streamElement!, options.unitState) !== unitRevision) return;
                if (options?.guardState && options.valueState) {
                    const field = Array.from(streamElement!.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input[data-state-input], textarea[data-state-input], select[data-state-input]')).find(element => element.dataset.stateInput === options.valueState);
                    if (!field || field.value !== action.value) return;
                }
                const updates: Record<string, string | null> = { streamActionError: '' };
                for (const key of options?.clearState?.split(',').map(part => part.trim()).filter(Boolean) ?? []) {
                    const current = key === options?.valueState ? Array.from(streamElement!.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input[data-state-input], textarea[data-state-input], select[data-state-input]')).find(element => element.dataset.stateInput === key) : undefined;
                    if (key === options?.valueState && (!current || current.value !== action.value)) continue;
                    updates[key] = null;
                }
                if (Object.keys(updates).length > 1) dispatchOnClick('set-state:' + JSON.stringify(updates));
                else report('');
            }, error => { if (intent !== undefined) { const unknown = /did not confirm|timed out|timeout/i.test(itemActionError(error)); if (!ownedPending.finish(action.name, intent, false, unknown)) return; redrawOwned(); if (unknown && hunterAction) void hunterAction({ type: 'trader-refresh', name: action.name }).then(result => { const hidden = (result as unknown as { hidden?: unknown })?.hidden; if (typeof hidden === 'boolean') { ownedPending.resolve(action.name, intent, hidden); redrawOwned(); } }).catch(() => {}); } if (viewGeneration === actionGeneration) report(itemActionError(error)); }).finally(() => { if (actionQueues.get(queueKey) === pending) actionQueues.delete(queueKey); if (crafterLoad) { const count = (crafterPendingLoads.get(String(view)) ?? 1) - 1; if (count) crafterPendingLoads.set(String(view), count); else crafterPendingLoads.delete(String(view)); if (viewGeneration === actionGeneration) showCrafterLoading(); } });
        });

        const usageTrigger = streamElement.querySelector<HTMLButtonElement>('[data-trader-usage-autoload]');
        if (usageTrigger && !actionQueues.has(`crafter-material-load:${usageTrigger.dataset.actionName ?? ''}`)) usageTrigger.click();

        const materialTrigger = streamElement.querySelector<HTMLButtonElement>('[data-crafter-item-autoload]');
        if (materialTrigger && !actionQueues.has(`crafter-material-load:${materialTrigger.dataset.actionName ?? ''}`)) materialTrigger.click();

        const recipeTrigger = streamElement.querySelector<HTMLButtonElement>('[data-trader-recipe-autoload], [data-crafter-recipe-autoload]');
        if (recipeTrigger && !actionQueues.has(`crafter-recipe-ensure:${recipeTrigger.dataset.actionName ?? ''}`)) recipeTrigger.click();

        const catalogTrigger = streamElement.querySelector<HTMLButtonElement>('[data-crafter-autoload]');
        if (catalogTrigger && !crafterCatalogRequested.has(String(view))) {
            crafterCatalogRequested.add(String(view));
            catalogTrigger.click();
        }

        measureMarkupRender('focus-scroll', () => restoreLayoutSearch(streamElement!, searchState));
        setupLayoutSearch(streamElement);
        if (previousView !== view) { crafterRecipeQueue?.close(); crafterRecipeQueue = undefined; }
        if (hunterAction && streamElement.querySelector('[data-crafter-queue]')) {
            crafterRecipeQueue ??= new CrafterRecipeQueueView(action => hunterAction(action), message => dispatchOnClick('set-input:' + JSON.stringify({ key: 'streamActionError', value: message })));
            crafterRecipeQueue.update(streamElement, single.data.crafterSource as any);
        } else { crafterRecipeQueue?.close(); crafterRecipeQueue = undefined; }
        observeLayoutOverflow(streamElement);
        measureMarkupRender('focus-scroll', () => { if (previousRoot === streamElement && previousView === view) restoreReplacementFocus(streamElement!, focused); });
        showHunterUndo(streamElement, String(view));
        const hunterRoot = streamElement.querySelector<HTMLElement>('[data-hunter-items]');
        if (hunterRoot && single.viewId && hunterAction) renderHunterItems(hunterRoot, single.viewId, single.data, async action => { await hunterAction(action) }, value => dispatchOnClick(`set:hunterItemsState=${value}`));
        const traderRoot = streamElement.querySelector<HTMLElement>('[data-trader-auction]');
        if (traderRoot && single.viewId && hunterAction) renderTraderAuction(traderRoot, single.viewId, single.data, async action => { await hunterAction(action) }, value => dispatchOnClick(`set:traderAuctionState=${value}`));
        setupRefinedCalculator(streamElement, String(view), single.data.inventoryMarkups as any, saveMarkup);
        measureMarkupRender('focus-scroll', () => restoreRefinedCalculatorFocus(streamElement!, calculatorFocus));
        previousView = view;
        previousRoot = streamElement;

        // calculate and set size
        let size: StreamRenderSize | null = null;
        const contentElement: HTMLElement | null = streamElement.querySelector('.layout-root');
        measureMarkupRender('layout-size', () => {
            if (contentElement) {
                const reflowSize = nextLayout?.viewport ?? userSize;
                measureMarkupSizing('viewport-fit', () => fitRefinedCalculatorViewport(contentElement, single.layout.resizeMode === 'reflow' ? reflowSize : undefined, scale));
                measureMarkupSizing('styles', () => {
                    if (single.layout.resizeMode === 'reflow' && reflowSize) {
                        contentElement.style.width = `${reflowSize.width}px`;
                        contentElement.style.height = `${reflowSize.height}px`;
                        contentElement.style.overflow = 'auto';
                    }
                });
                const calc = (v: number, min?: number): number => Math.max(min ?? 0, scale ? v * scale : v);
                const isMacSelection = !!nextLayout && macSelectionBounds !== undefined && single.layout.resizeMode !== 'reflow';
                const stableMacScale = fitViewport && userSize && previousSize && stableMacZoom !== undefined && single.layout.resizeMode !== 'reflow';
                const natural = {
                    width: calc(measureMarkupSizing('width-read', () => contentElement.offsetWidth), (isMacSelection || stableMacScale) ? undefined : minSize?.width),
                    height: calc(measureMarkupSizing('height-read', () => contentElement.offsetHeight), (isMacSelection || stableMacScale) ? undefined : minSize?.height)
                }
                const resized = measureMarkupSizing('resize', () => nextLayout && macSelectionBounds !== undefined ? macLayoutSelectionResize(single.layout.resizeMode, natural, nextLayout.viewport, nextLayout.scale, macSelectionBounds ?? undefined, minSize) : nextLayout ? nextLayoutResize(single.layout.resizeMode, natural, nextLayout.viewport, nextLayout.scale) : fitViewport && userSize && previousSize && stableMacZoom !== undefined && single.layout.resizeMode !== 'reflow' ? macStableResize(userSize, previousSize, stableMacZoom, natural, macContentBounds, minSize, liveMacResize) : fitViewport && userSize ? nextLayoutResize(single.layout.resizeMode, natural, userSize, Number.POSITIVE_INFINITY) : layoutResize(single.layout.resizeMode, natural, userSize, previousSize, previousRequest))
                size = { width: resized.width, height: resized.height }
                measureMarkupSizing('styles', () => {
                    contentElement.style.transformOrigin = 'top left'
                    contentElement.style.transform = resized.scale === 1 ? '' : `scale(${resized.scale})`
                    if (stableMacScale) streamElement!.style.overflow = 'auto';
                    streamElement!.style.width = `${size!.width}px`;
                    streamElement!.style.height = `${size!.height}px`;
                });
            }
        });
        measureMarkupRender('focus-scroll', () => restoreScrollPositions(streamElement!, scrollPositions));
        measureMarkupRender('virtual-setup', () => setupOwnedVirtual(streamElement!, STREAM_ID, displaySingle));
        finishMarkupEditorRender(streamElement);
        // Keep the fitted layout visible while background resources load.
        await loadBackground(single.layout.backgroundType, streamElement, streamElement)
        return size;
    } catch (e) {
        console.error(e);
        const streamElement = document.getElementById(STREAM_ID);
        if (streamElement) {
            streamElement.removeAttribute('style');
            streamElement.className = 'entropia-flow-client-error';
            streamElement.innerHTML = `<p>${e.message}</p>`;
        }
        return null;
    } finally {
        isRendering = false;
    }
}
