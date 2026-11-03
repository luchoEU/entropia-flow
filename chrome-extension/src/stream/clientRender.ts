import { init, attributesModule, propsModule, styleModule, VNode } from 'snabbdom'
import { StreamRenderSingle, StreamRenderSize } from "./data"
import StreamViewDiv from "./StreamViewDiv"
import reactElementToVNode from "./ReactToSnabb"
import loadBackground from "./background"
import { toCamelCase } from '../common/css'
import { captureRefinedCalculatorFocus, fitRefinedCalculatorViewport, restoreRefinedCalculatorFocus, setupRefinedCalculator } from './refinedCalculator'
import { captureLayoutSearch, restoreLayoutSearch, setupLayoutSearch } from './layoutSearch'
import { getStableSelector, restoreScrollPositions, SavedScrollPosition } from './scroll'
import { bindLayoutClick } from './layoutClick'
import { renderHunterItems } from './hunterItemsView'
import { renderTraderAuction } from './traderAuctionView'
import { layoutResize, nextLayoutResize, macLayoutSelectionResize, macStableResize } from './layoutResize'

const clientScrolls: SavedScrollPosition[] = [];
if (typeof window !== 'undefined') {
    window.addEventListener('scroll', (e) => {
        const target = e.target as HTMLElement;
        const stream = document.getElementById('stream');
        if (target && target.tagName && stream) {
            const selector = getStableSelector(target, stream);
            const index = clientScrolls.findIndex(p => p.selector === selector);
            if (index !== -1) {
                clientScrolls[index] = {
                    selector,
                    scrollTop: target.scrollTop,
                    scrollLeft: target.scrollLeft
                };
            } else {
                clientScrolls.push({
                    selector,
                    scrollTop: target.scrollTop,
                    scrollLeft: target.scrollLeft
                });
            }
        }
    }, true); // useCapture = true
}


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
export async function render(single: StreamRenderSingle, dispatchOnClick: (action: string) => void, scale?: number, minSize?: StreamRenderSize, saveMarkup?: (name: string, value: string, unit: string) => Promise<void>, userSize?: StreamRenderSize, previousSize?: StreamRenderSize, nextLayout?: { viewport: StreamRenderSize, scale: number }, previousRequest?: StreamRenderSize, fitViewport = false, macSelectionBounds?: StreamRenderSize | null, stableMacZoom?: number, hunterAction?: (action: { type: string, name: string, value?: string, unit?: string }) => Promise<void>, liveMacResize = false, macContentBounds?: StreamRenderSize): Promise<StreamRenderSize | null> {
    if (isRendering) {
        return null;
    }

    isRendering = true;
    try {
        if (!single.layout) {
            throw new Error('Undefined layout!');
        }

        // render
        let streamElement: HTMLElement | null = document.getElementById(STREAM_ID);
        const view = single.viewId ?? single.layout;
        const searchState = streamElement && previousRoot === streamElement && previousView === view
            ? captureLayoutSearch(streamElement) : [];
        const calculatorFocus = streamElement && previousRoot === streamElement && previousView === view
            ? captureRefinedCalculatorFocus(streamElement) : undefined;
        const vNode: VNode | null = reactElementToVNode(StreamViewDiv({ id: STREAM_ID, size: undefined, single, scale }));
        if (!streamElement || !vNode) {
            throw new Error('Failed to render stream!');
        }

        if (streamElement.children.length > 0) {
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
            if (vNode.children) {
                for (let i = 0; i < streamElement.children.length && i < vNode.children.length; i++) {
                    const prior = single.viewId === 'entropiaflow.client.menu' && previousView === view && previousRoot === streamElement ? chooserChildren?.[i] : undefined;
                    vNode.children[i] = patch(prior ?? streamElement.children[i], vNode.children[i] as VNode);
                }
            }
        } else {
            patch(streamElement, vNode);
        }
        streamElement = document.getElementById(STREAM_ID); // get it again after patch
        if (!streamElement) {
            throw new Error('Failed to render stream!');
        }
        chooserChildren = single.viewId === 'entropiaflow.client.menu' ? vNode.children as VNode[] : undefined;

        restoreScrollPositions(streamElement, clientScrolls);

        // add click handlers
        bindLayoutClick(streamElement, dispatchOnClick);

        restoreLayoutSearch(streamElement, searchState);
        setupLayoutSearch(streamElement);
        const hunterRoot = streamElement.querySelector<HTMLElement>('[data-hunter-items]');
        if (single.viewId === 'entropiaflow.hunter-items' && hunterRoot && hunterAction) renderHunterItems(hunterRoot, single.viewId, single.data, hunterAction, value => dispatchOnClick(`set:hunterItemsState=${value}`));
        const traderRoot = streamElement.querySelector<HTMLElement>('[data-trader-auction]');
        if (single.viewId === 'entropiaflow.trader-auction' && traderRoot && hunterAction) renderTraderAuction(traderRoot, single.viewId, single.data, hunterAction, value => dispatchOnClick(`set:traderAuctionState=${value}`));
        setupRefinedCalculator(streamElement, String(view), single.data.inventoryMarkups as any, saveMarkup);
        restoreRefinedCalculatorFocus(streamElement, calculatorFocus);
        previousView = view;
        previousRoot = streamElement;

        // calculate and set size
        let size: StreamRenderSize | null = null;
        const contentElement: HTMLElement | null = streamElement.querySelector('.layout-root');
        if (contentElement) {
            const reflowSize = nextLayout?.viewport ?? userSize;
            fitRefinedCalculatorViewport(contentElement, single.layout.resizeMode === 'reflow' ? reflowSize : undefined, scale);
            if (single.layout.resizeMode === 'reflow' && reflowSize) {
                contentElement.style.width = `${reflowSize.width}px`;
                contentElement.style.height = `${reflowSize.height}px`;
                contentElement.style.overflow = 'auto';
            }
            const calc = (v: number, min?: number): number => Math.max(min ?? 0, scale ? v * scale : v);
            const isMacSelection = !!nextLayout && macSelectionBounds !== undefined && single.layout.resizeMode !== 'reflow';
            const stableMacScale = fitViewport && userSize && previousSize && stableMacZoom !== undefined && single.layout.resizeMode !== 'reflow';
            const natural = {
                width: calc(contentElement.offsetWidth, (isMacSelection || stableMacScale) ? undefined : minSize?.width),
                height: calc(contentElement.offsetHeight, (isMacSelection || stableMacScale) ? undefined : minSize?.height)
            }
            const resized = nextLayout && macSelectionBounds !== undefined ? macLayoutSelectionResize(single.layout.resizeMode, natural, nextLayout.viewport, nextLayout.scale, macSelectionBounds ?? undefined, minSize) : nextLayout ? nextLayoutResize(single.layout.resizeMode, natural, nextLayout.viewport, nextLayout.scale) : fitViewport && userSize && previousSize && stableMacZoom !== undefined && single.layout.resizeMode !== 'reflow' ? macStableResize(userSize, previousSize, stableMacZoom, natural, macContentBounds, minSize, liveMacResize) : fitViewport && userSize ? nextLayoutResize(single.layout.resizeMode, natural, userSize, Number.POSITIVE_INFINITY) : layoutResize(single.layout.resizeMode, natural, userSize, previousSize, previousRequest)
            size = { width: resized.width, height: resized.height }
            contentElement.style.transformOrigin = 'top left'
            contentElement.style.transform = resized.scale === 1 ? '' : `scale(${resized.scale})`
            if (stableMacScale) streamElement.style.overflow = 'auto';
            streamElement.style.width = `${size.width}px`;
            streamElement.style.height = `${size.height}px`;
        }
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
