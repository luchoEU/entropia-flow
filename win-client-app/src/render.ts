import { ANGLER_LAYOUT_ID } from './angler';
import { AnglerView, deleteAnglerCatch } from './anglerView';
import { FISH_CATALOG_LAYOUT_ID } from './fishCatalog';
import { FishCatalogView } from './fishCatalogView';
import { CLOCK_LAYOUT_ID } from './clock';
import { ClockView } from './clockView';
import { errorDescription, showPopupError } from './popupDiagnostics';
import { CraftingView } from './craftingReader';
import { readClientSettings } from './clientSettings';
import { BACKGROUNDS_LAYOUT_ID, mountBackgroundsLayout } from './backgroundsLayout';
import { watchBackgroundFavorites } from './backgroundFavorites';
import { sendHunterItemAction } from './hunterItemActionBridge';
import { saveRefinedMarkup } from './refinedMarkupBridge';
import { LatestRenderQueue, requestedLayoutReady, StreamAvailability, waitingPresentation } from './streamAvailability';
import { buildClientTheme, paletteNotice, styleClientLayout, watchClientDesignTheme } from './clientDesignTheme';
import type { DesignState } from './overlayDesignSystems';
import { render as clientRender, applyDelta, loadBackground, executeLayoutJavaScript, evaluateSharedModulesAsync } from "clientStream";
import { liveStatusData } from './accountRefreshCountdown';
import { layoutRenderContext } from '../../chrome-extension/src/stream/data.convert';
import type { StandaloneAccountStatus } from '../../chrome-extension/src/stream/accountRefreshCountdown';
import { StreamRenderSingle } from "../resources/stream/stream/data";
import { SettingsData } from "./data";
import { StreamRenderObject } from "../resources/stream/stream/data";
import { sendStoredOverlayClose, sendMessageToMain, sendComparisonOpen, sendDefinitionOpen, windowDiagnosticId } from "./messages";
import { setContentSize, selectionScreenSize, getUserContentSize, restoreUserContentSize, isProgrammaticResize, isNativeUserResize, acceptNativeSizeChoice, keepWindowOnScreen } from "./position";
import { initialReflowViewport, type ViewportSize } from './windowSizePreference';
import { copyTextToClipboard, interpolate } from "./utils";
import { STORE_WINDOW } from "./const";
import { SPARE_RELEASE_TITLE } from "./spareWindow";
import { WindowData } from "./windows";
import { UNAVAILABLE_LAYOUT_ID, WAITING_LAYOUT_ID, SKILL_SCANNER_LAYOUT_ID, LayoutTargetTracker, resolveAvailableLayout, resolveChooserLayout, isChooserDefinition, isRoleIndependentBuiltin, replaceRemoteLayouts, nextLayoutCycle } from "./menuLayout";
import { Mouse } from "./mouse";
import { setupWindowHoverControls, sizeIndicatorText, setMacResizeMode, setMacOriginalSize } from "./windowHoverControls";
import { originalContentSize, toggleOriginalSize } from './originalSize';
import { setupWindowBackgroundControls, updateBackgroundControlVisibility } from "./windowBackgroundControls";
import { deferLayoutSizing, nextBackgroundType, overlayDataForLayout } from "./windowBackgroundState";
import { LayoutOpeningTiming, openingContentStatus, recordLayoutTiming } from './layoutTiming';
import { ConversationOpenHandshake, DefinitionFirstContentTiming, definitionOpenReady, definitionRenderData, definitionSwitchPreview, invalidatesOpeningPreview, openingRenderAcknowledged, editorOpenResultKey, requestEditorOpen } from './editorOpen';
import { decideOverlayCloneSwitch, overlayCloneSwitchKey, overlayFocusKey } from './overviewClone';
import { closeEditorWindow, createOverlayTitleUpdater } from './clientPlatform';
import { readOverlayGeometry, queueOverlayClose, OverlayWrites, overlayClosedKey, overlayIdentity, prepareOverlayClose, restoreOverlayGeometry, MINIMIZED_OVERLAY_SIZE, OpeningRenderBarrier, type OverlayGeometry } from './overlayLifecycle';
import { focusOverviewFromToolbar, openCurrentOverview, overviewControlState, overviewOpenMessage, setupLayoutChooserControl } from './overviewControl';
import { createLayoutManagementActions, handlesLayoutManagementAction, type LayoutManagementAction } from './layoutManagementActions';
import { receiveStreamSnapshot, stripDirectSnapshotMetadata } from './windowDataPublisher';
import { requestOverlayGeometry, requestRoleSwitch, requestConversationTarget } from './overlayInstanceBridge';
import { SkillScannerUi } from './skillScannerUi';
import { MINING_LAYOUT, MINING_LAYOUT_ID, MiningView } from './miningReader';
import { MINING_RESOURCES_ID, MINING_RESOURCES_LAYOUT, MiningResourcesView, prepareMiningResources } from './miningResources';
import { MAP_LAYOUT, MAP_LAYOUT_ID, MiningMapView, miningResetKey } from './miningMap';
import { WindowsSkillScannerBackend } from './skillScannerBackend';
import { ConversationController } from './conversationController';
import { setupLiveVoice } from './liveVoiceControl';
import { mountPromoteLayoutSource } from './promoteLayoutSource';
import { saveJsonExport } from './saveExport';

/// Menu ///

let _selectedChooserId = '';
let _chooserFallbackReported = false;
function isChooserLayout(id: string): boolean { return id === UNAVAILABLE_LAYOUT_ID || isChooserDefinition(_lastData.layouts[id]); }
function chooserId(): string { return resolveChooserLayout(_selectedChooserId, _lastData.layouts).id; }
export function setChooserLayout(id?: string): void { _selectedChooserId = id || ''; if (_layoutId === UNAVAILABLE_LAYOUT_ID && chooserId() !== UNAVAILABLE_LAYOUT_ID) { _layoutId = chooserId(); void render({ layoutId: _layoutId, minimized: _minimized }); } }

let _overlayRole = 'all';
let _roleSyncBusy = false;
let _roleFailureReported = false;
let _roleBinding = '';
const ROLE_KEY = 'overlay-active-role';
async function synchronizeOverlayRole(): Promise<void> {
    if (_roleSyncBusy) return;
    _roleSyncBusy = true;
    try {
        let role = 'all';
        try { role = await Neutralino.storage.getData(ROLE_KEY) || 'all'; } catch { /* First run. */ }
        const layout = _lastData.layouts[_layoutId];
        const binding = `${_overlayId}:${_layoutId}:${role}`;
        const instance = overlayDataForLayout(_lastData.layoutData, _overlayId, _layoutId);
        const needsRoleSync = layout && (!isRoleIndependentBuiltin(layout, {}) || (instance && !isRoleIndependentBuiltin(layout, instance)));
        if (_storeReady && layout && !_layoutId.startsWith(PREFIX_LAYOUT_ID) && layoutTargetTracker.hasAnnounced(_layoutId) && needsRoleSync && _roleBinding !== binding) {
            await sendMessageToMain('change-state', { overlayId: _overlayId, layoutId: _layoutId, key: 'activeOverlayRole', value: role }, 'chrome-extension');
            _roleBinding = binding;
        }
        if (_overlayRole !== role) { _overlayRole = role; updateNextLayoutControl(); }
        _roleFailureReported = false;
    } catch (error) {
        console.error('Could not switch overlay role', error);
        if (!_roleFailureReported) { _roleFailureReported = true; void showPopupError('Could not switch overlay role', errorDescription(error), 'overlay'); }
    } finally { _roleSyncBusy = false; }
}

let _standaloneMenu = false
let _manageStorage: Promise<import('./standaloneStreamStorage').StandaloneStreamStorage> | undefined;
function managementStorage() {
    return _manageStorage ??= Promise.all([import('./standaloneStorage'), import('./standaloneStreamStorage')]).then(([{ StandaloneStorage }, { StandaloneStreamStorage }]) => {
        const native = { getData: (key: string) => Neutralino.storage.getData(key), setData: (key: string, value: string | null) => Neutralino.storage.setData(key, value as string), getKeys: () => Neutralino.storage.getKeys() };
        return new StandaloneStreamStorage(new StandaloneStorage(native, 'stream'));
    });
}
let overlayOriginPid: number | undefined;
let conversationOpenHandshake: ConversationOpenHandshake | undefined;
let initializingConversation = false;
let initialConversationLayoutId = '';
const conversationController = new ConversationController({
    storage: managementStorage,
    send: (type, payload) => sendMessageToMain(type, payload, 'chrome-extension'),
    select: id => { if (pendingOverlayOpen?.conversationTarget && pendingOverlayOpen.conversationTarget !== id) conversationOpenHandshake?.fail('The conversation target changed before the chat opened.'); return requestConversationTarget(_overlayId, _layoutId, id); },
    ready: (id, error) => { if (error) conversationOpenHandshake?.fail(error); else conversationOpenHandshake?.ready(id); },
    openDiff: async (id, snapshot) => {
        const requestedAt = Date.now();
        const stream = await (await managementStorage()).loadStream();
        const target = snapshot?.layout ?? stream.layouts[id];
        if (!target || target.readonly) throw new Error('Select an editable layout to compare.');
        const history = snapshot?.history ?? stream.layoutEditing?.[id];
        const fields = ['name', 'description', 'author', 'roles', 'dependencies', 'formulaJavaScript', 'htmlTemplate', 'cssTemplate', 'images', 'resizeMode', 'purpose'];
        const definition = (value: any) => value ? structuredClone(Object.fromEntries(fields.filter(key => Object.prototype.hasOwnProperty.call(value, key)).map(key => [key, value[key]]))) : undefined;
        const context: StreamRenderObject = structuredClone(_lastData.commonData ?? {});
        for (const module of stream.modules ?? []) delete context[module.id];
        if (!Object.prototype.hasOwnProperty.call(context, 'layoutVersionSource')) context.layoutVersionSource = { target: id, layout: definition(target), cloned: definition(stream.layouts[stream.layouts[id]?.clonedFrom ?? '']), history: history ? { undo: history.undo.map(definition), redo: history.redo.map(definition) } : undefined } as any;
        const result = await evaluateSharedModulesAsync(stream.modules ?? [], context);
        const data = result.outputs.layoutVersions ?? { error: `Layout version comparison is unavailable: ${result.errors.layoutVersions ?? 'restore or enable layoutVersions'}.`, versions: [], changes: [] };
        await requestEditorOpen(id, crypto.randomUUID(), {
            send: (layoutId, requestId) => sendComparisonOpen({ id: layoutId, requestId, comparison: data, requestedAt }),
            read: key => Neutralino.storage.getData(key), remove: key => Neutralino.storage.setData(key, null!),
            sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
        });
    },
    openDefinition: id => { const requestedAt = Date.now(); return requestEditorOpen(id, crypto.randomUUID(), {
        send: (layoutId, requestId) => sendDefinitionOpen({ id: layoutId, requestId, originPid: overlayOriginPid, requestedAt }),
        read: key => Neutralino.storage.getData(key), remove: key => Neutralino.storage.setData(key, null!),
        sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    }); },
});

let pendingOverlayOpen: { request: string; layoutId: string; state: Record<string, string>; conversationTarget?: string; initialized?: boolean; previewShown?: boolean } | undefined;
const definitionFirstContentTiming = new DefinitionFirstContentTiming();
const openingRenderBarrier = new OpeningRenderBarrier();
let initialReflowSize: { layoutId: string; size: ViewportSize } | undefined;
let definitionPreview: { layoutId: string; overlayId: string; state: Record<string, string>; data: Record<string, unknown>; requestedAt?: number } | undefined;
let actionLayout = '';
let genericVoice: { target: string; layout: string; stop: ReturnType<typeof setupLiveVoice>; observer: MutationObserver } | undefined;
function stopGenericVoice(): void {
    const voice = genericVoice;
    if (!voice) return;
    genericVoice = undefined;
    voice.observer.disconnect();
    voice.stop();
    if (_layoutId === voice.layout) changeState({ conversationVoiceStatus: '', conversationVoiceActive: '0' });
}
function conversationVoice(type: 'start' | 'stop', target: string): void {
    if (type === 'stop') { stopGenericVoice(); return; }
    if (!target || !_lastData.layouts[target] || _lastData.layouts[target].readonly) throw new Error('Choose an editable layout before starting voice.');
    if (genericVoice) { if (genericVoice.target === target) return; stopGenericVoice(); }
    const layoutId = _layoutId;
    const button = document.createElement('button'), status = document.createElement('div');
    const stop = setupLiveVoice(button, status, 'layout', () => target,
        async () => (await managementStorage()).loadLayoutConversation(target), async () => {
            const layout = (await (await managementStorage()).loadStream()).layouts[target];
            if (!layout || layout.readonly) throw new Error('This layout cannot be edited.');
            return { name: layout.name, description: layout.description ?? '', author: layout.author ?? '', roles: layout.roles ?? [], dependencies: layout.dependencies ?? [], resizeMode: layout.resizeMode ?? 'scale' };
        });
    const publish = () => {
        if (genericVoice?.stop !== stop || _layoutId !== layoutId) return;
        changeState({ conversationVoiceStatus: status.textContent ?? '', conversationVoiceActive: button.getAttribute('aria-pressed') === 'true' ? '1' : '0' });
        if (status.textContent && button.getAttribute('aria-pressed') !== 'true' && !button.disabled) { observer.disconnect(); genericVoice = undefined; }
    };
    const observer = new MutationObserver(publish);
    observer.observe(button, { attributes: true, childList: true, subtree: true });
    observer.observe(status, { childList: true, subtree: true, characterData: true });
    genericVoice = { target, layout: layoutId, stop, observer };
    button.click();
    publish();
}
const layoutActions = createLayoutManagementActions({
    send: (type, payload) => type === 'edit-layout' && typeof payload.id === 'string' && typeof payload.requestId === 'string'
        ? sendDefinitionOpen({ ...payload, id: payload.id, requestId: payload.requestId })
        : sendMessageToMain(type, payload),
    read: key => Neutralino.storage.getData(key),
    write: (key, value) => Neutralino.storage.setData(key, value),
    remove: key => Neutralino.storage.setData(key, null!),
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    uuid: () => crypto.randomUUID(),
    loadLayout: async id => _lastData.layouts[id],
    exportLayout: async id => (await managementStorage()).exportLayout(id),
    download: (name, json) => saveJsonExport(name, json),
    copy: value => Neutralino.clipboard.writeText(value),
    close: () => closeOverlay(true),
    signIn: () => sendMessageToMain('account-sign-in', {}),
    getState: key => overlayDataForLayout(_lastData.layoutData, _overlayId, _layoutId)?.[key] ?? (definitionPreview?.overlayId === _overlayId && definitionPreview.layoutId === _layoutId ? definitionPreview.data[key] : undefined),
    setState: (key, value) => { if (key === 'layoutSnapshotIds') definitionPreview = undefined; return sendMessageToMain('change-state', { overlayId: _overlayId, layoutId: _layoutId, key, value }, 'chrome-extension'); },
    isActive: () => _layoutId === actionLayout,
    setBusy: busy => { if (busy) actionLayout = _layoutId; if (_layoutId === actionLayout) changeState('layoutActionBusy', busy ? '1' : '', undefined, false, true); },
    selectLayout: id => selectLayout(id, true),
    switchRole: role => requestRoleSwitch(role, Number(NL_PID)),
    toggleFavorite: (id, role) => sendMessageToMain('toggle-favorite', { layoutId: id, role }, 'chrome-extension'),
    createLayout: () => sendMessageToMain('create-layout-editor', {}, 'entropia-flow-client'),
    importLayout: async () => {
        const paths = await Neutralino.os.showOpenDialog('Import layout', { filters: [{ name: 'JSON', extensions: ['json'] }] });
        if (paths.length) await sendMessageToMain('import-layout', { id: crypto.randomUUID(), content: await Neutralino.filesystem.readFile(paths[0]) }, 'chrome-extension');
    },
    restoreLayout: id => sendMessageToMain('restore-layout', { id }, 'chrome-extension'),
    purgeLayout: id => sendMessageToMain('permanently-delete-layout', { id }, 'chrome-extension'),
    selectConversation: id => { if (genericVoice && genericVoice.target !== id) stopGenericVoice(); return requestConversationTarget(_overlayId, _layoutId, id); },
    conversationAction: (type, payload) => sendMessageToMain(type, payload, 'chrome-extension'),
    conversationVoice,
    moduleAction: async (type, id) => {
        const field = (name: string) => document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-module-field="${name}"]`)?.value ?? '';
        const module = type === 'module-save' ? { id: field('id').trim(), name: field('name').trim(), description: field('description'), author: field('author'), source: field('source'), help: field('help'), dependencies: field('dependencies').split(',').map(value => value.trim()).filter(Boolean) } : undefined;
        await requestEditorOpen(id, crypto.randomUUID(), {
            read: key => Neutralino.storage.getData(key), remove: key => Neutralino.storage.setData(key, null!), sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
            send: (target, requestId) => sendMessageToMain('manage-module', { requestId, action: type === 'module-save' ? 'save' : 'delete', id: target, module }, 'entropia-flow-client'),
        }, 15000, 'The module action could not be confirmed.');
        if (type === 'module-save') changeState('moduleSelection', '');
    },
    designAction: async (type, id) => {
        if (type === 'design-create') return sendMessageToMain('create-design-system-editor', {}, 'entropia-flow-client');
        if (type === 'design-import') {
            const paths = await Neutralino.os.showOpenDialog('Import design system', { filters: [{ name: 'JSON', extensions: ['json'] }] });
            if (paths.length) await sendMessageToMain('import-design-system', { id: crypto.randomUUID(), content: await Neutralino.filesystem.readFile(paths[0]) }, 'chrome-extension');
            return;
        }
        if (type === 'design-export') {
            const manager = await designManager();
            const json = await manager.export(id);
            await saveJsonExport(`${id.replace(/[^a-z0-9_-]+/gi, '-')}.json`, json);
            return;
        }
        if (type === 'design-view' || type === 'design-edit') return sendMessageToMain('open-design-system', { id }, 'entropia-flow-client');
        if (type === 'design-clone') return sendMessageToMain('clone-design-system', { sourceId: id, id: crypto.randomUUID(), name: `${_clientTheme?.systems[id]?.name ?? 'Design system'} copy` }, 'chrome-extension');
        const operations: Record<string, string> = { 'design-select': 'select-design-system', 'design-delete': 'delete-design-system', 'design-restore': 'restore-design-system', 'design-purge': 'permanently-delete-design-system' };
        if (!operations[type]) throw new Error('Design-system action is unavailable.');
        await sendMessageToMain(operations[type], { id }, 'chrome-extension');
    },
});
async function dispatchStreamAction(action: LayoutManagementAction): Promise<any> {
    if (!handlesLayoutManagementAction(action.type)) return sendHunterItemAction(action);
    await layoutActions.execute(action, ['layout-definition', 'layout-open-new'].includes(action.type) ? Number(NL_PID) : overlayOriginPid);
}
async function initializeOverlayContext(initData: WindowData): Promise<void> {
    overlayOriginPid = initData.originPid;
    if (!initData.initialState) return;
    const target = initData.initialState.conversationTarget;
    initialConversationLayoutId = target ? initData.layoutId : '';
    if (initData.openRequest) {
        pendingOverlayOpen = { request: initData.openRequest, layoutId: initData.layoutId, state: initData.initialState, conversationTarget: target };
        if (target) {
            const request = initData.openRequest;
            conversationOpenHandshake = new ConversationOpenHandshake(target, error => {
                if (pendingOverlayOpen?.request === request) pendingOverlayOpen = undefined;
                conversationOpenHandshake = undefined;
                void Neutralino.storage.setData(editorOpenResultKey(request), JSON.stringify(error ? { error } : { ok: true })).catch(console.error);
            });
        }
    }
    if (target) {
        initializingConversation = true;
        conversationController.setInitialTarget(target);
        try {
            await requestConversationTarget(_overlayId, _layoutId, target, true);
            if (conversationController.confirmInitialTarget(target)) conversationOpenHandshake?.saved();
            else conversationOpenHandshake?.fail('The conversation target changed before the chat opened.');
        } catch (error) {
            conversationOpenHandshake?.fail(error instanceof Error ? error.message : 'Could not initialize the conversation.');
            initializingConversation = false;
            throw error;
        }
    } else await sendMessageToMain('change-state', { overlayId: _overlayId, layoutId: _layoutId, key: initData.initialState }, 'chrome-extension');
}
let _designManager: Promise<import('./overlayDesignSystems').OverlayDesignSystems> | undefined;
function designManager() {
    return _designManager ??= Promise.all([import('./standaloneStorage'), import('./overlayDesignSystems')]).then(([{ StandaloneStorage }, { OverlayDesignSystems }]) => {
        const native = { getData: (key: string) => Neutralino.storage.getData(key), setData: (key: string, value: string | null) => Neutralino.storage.setData(key, value as string), getKeys: () => Neutralino.storage.getKeys() };
        return new OverlayDesignSystems(new StandaloneStorage(native, 'design-systems'));
    });
}
let _clientTheme: DesignState | undefined;
let _stopThemeWatch: (() => void) | undefined;
function setStandaloneMenu(value: boolean) {
    _standaloneMenu = value;
    _availability.setMode(value);
    if (_availability.waiting) void renderWaiting();
    if (!_stopThemeWatch) _stopThemeWatch = watchClientDesignTheme(state => {
        _clientTheme = state;
        if (!_availability.waiting && _lastData.layouts[_layoutId]) { _lastActionLayoutId = undefined; void render({ layoutId: _layoutId, minimized: _minimized }); }
    }, error => console.warn('Could not load layout design system', error));
    if (_lastData.layouts[_layoutId]) void render({ layoutId: _layoutId, minimized: _minimized });
}
window.addEventListener('beforeunload', () => { _stopThemeWatch?.(); });

/// Render ///

const PREFIX_LAYOUT_ID = 'entropiaflow.client.';
const OCR_LAYOUT_ID = PREFIX_LAYOUT_ID + 'ocr';

interface StreamWindowLayout {
    name: string;
    author?: string;
    description?: string;
    htmlTemplate?: string;
    cssTemplate?: string;
    scannerWorkflow?: string;
    action?: () => void;
    backgroundType?: number;
    roles?: string[];
    readonly?: boolean;
    purpose?: string;
    resizeMode?: 'scale' | 'reflow';
    builtinDataSources?: string[];
}

interface StreamWindowRenderData {
    layouts: Record<string, StreamWindowLayout>;
    commonData?: StreamRenderObject;
    layoutData?: Record<string, StreamRenderObject>;
    roles?: string[];
    favorites?: Record<string, string[]>;
    __logTiming?: { generation: number; events: { id: number; receivedAt: number }[] };
}

let _layoutIdList: string[] = [];
let _lastData: StreamWindowRenderData = {
    layouts: {
        [WAITING_LAYOUT_ID]: {
            name: 'Entropia Flow Waiting',
            htmlTemplate: `
                <div class="flow-panel flow-text" style="display: flex; align-items: center; margin: 15px;">
                    <img src="{{img.logo}}" alt="Logo" style="width: 50px;">
                    <div style="margin: 10px;">
                        <div style="font-size: 20px; font-weight: bold;">Entropia Flow</div>
                        <div style="font-size: 14px; margin-left: 10px;">
                            {{waitingMessage}}
                        </div>
                        {{#startupProgress}}
                            <progress aria-label="Standalone stream startup" style="width: 180px;"></progress>
                        {{/startupProgress}}
                        {{#startupRetry}}
                            <button id="retryStream" type="button">Retry stream</button>
                        {{/startupRetry}}
                    </div>
                    {{#uri}}
                        <span id="copyButton" class="clickable">
                            <img src="{{img.copy}}" alt="Copy" style="width: 20px;" title="{{uri}}">
                            <span id="copyPopup">Copied!</span>
                        </span>
                    {{/uri}}
                    {{^uri}}
                        <img id="copyButton" src="{{img.loading}}" alt="Loading" style="width: 20px;">
                    {{/uri}}
                </div>
            `,
            cssTemplate: `
                .layout-root {
                    background-color: var(--color-surface, rgba(173, 216, 230, 0.8));
                    color: var(--color-text, #111);
                }
                #entropia-flow-client-menu, #entropia-flow-client-next, #entropia-flow-client-background {
                    display: none !important;
                }
                #copyButton {
                    position: relative;
                }
                #copyPopup {
                    display: none;
                    font-size: 12px;
                    position: absolute;
                    top: -8px;
                    right: -8px;
                    z-index: 1;
                    background-color: lavender;
                    padding: 10px;
                    border-radius: 13px;
                }
            `,
            action: () => {
                const stream = document.getElementById("stream");
                stream?.addEventListener("pointerdown", (e) => {
                    if ((e.target as HTMLElement).closest('#copyButton, #retryStream')) {
                        e.stopPropagation();
                    }
                });
                stream?.addEventListener("click", async (e) => {
                    if ((e.target as HTMLElement).closest('#retryStream')) {
                        e.stopPropagation();
                        await sendMessageToMain('retry-standalone-stream', {}, 'entropia-flow-client');
                        return;
                    }
                    if ((e.target as HTMLElement).closest('#copyButton')) {
                        e.stopPropagation();
                        copyTextToClipboard(_lastData.commonData!.uri as string, 'copyPopup');
                    }
                })
            }
        },
        [UNAVAILABLE_LAYOUT_ID]: {
            name: 'Layout unavailable',
            resizeMode: 'reflow',
            htmlTemplate: '<div class="flow-panel flow-text">This layout is unavailable. Select an available layout in Settings.</div>',
            cssTemplate: '',
        },
        [MINING_LAYOUT_ID]: MINING_LAYOUT,
        [MINING_RESOURCES_ID]: MINING_RESOURCES_LAYOUT,
        [MAP_LAYOUT_ID]: MAP_LAYOUT,
        [OCR_LAYOUT_ID]: {
            name: 'Entropia Flow Scanner',
            resizeMode: 'reflow',
            htmlTemplate: `
                <div class='root flow-text'>
                   <div></div><div class='title'>Scanner</div><div></div>
                   <div></div><div class='area'></div><div></div>
                   <div></div><div id='text'></div><div></div>
                </div>
            `,
            cssTemplate: `
                .root {
                    display: grid;
                    width: 100%;
                    height: 100%;
                    min-width: 0;
                    min-height: 0;
                    box-sizing: border-box;
                    grid-template-columns: 20px minmax(0, 1fr) 20px;
                    grid-template-rows: auto minmax(20px, 1fr) 20px;
                }
                .root > div {
                    background-color: rgba(0,0,0,.7);
                }
                .root > div.area {
                    background-color: transparent;
                }
                .title {
                    padding: 0px 15px;
                    margin: 0px;
                    color: white;
                    font-size: 20px;
                }
                .area {
                    border: solid 1px red;
                }
                #text {
                    color: white;
                    font-size: 12px;
                    font-weight: 100;
                    text-align: center;
                }
                #entropia-flow-client-layout,
                #entropia-flow-client-menu,
                #entropia-flow-client-next,
                #entropia-flow-client-background {
                    display: none !important;
                }
            `,
            action: () => { _scannerAdjust = { x: 0, y: 0 }; _scannerCalibrated = false; _lastOcrText = ''; _startScanner(); }
        },
        ...(typeof NL_OS !== 'undefined' && NL_OS === 'Windows' ? {
            [SKILL_SCANNER_LAYOUT_ID]: {
                name: 'Entropia Flow Skill Scanner',
                resizeMode: 'reflow' as const,
                htmlTemplate: `<div class="skill-scanner flow-text" data-skill-scanner></div>`,
                cssTemplate: `
                    .layout-root { min-width: 300px; min-height: 220px; }
                    .skill-scanner {
                        width: 100%; height: 100%; min-width: 0; min-height: 0;
                        box-sizing: border-box; overflow: auto; padding: 28px 8px 8px;
                        font-size: 12px;
                    }
                    .skill-scanner p { margin: 4px 0; }
                    .skill-scanner pre { white-space: pre-wrap; overflow-wrap: anywhere; }
                    .skill-scanner button { margin: 2px; }
                    .skill-scanner table { width: 100%; text-align: left; }
                `,
            },
        } : {}),
    }
}

let _scannerTimeoutId: ReturnType<typeof setTimeout> | null = null;
let _scannerAdjust = { x: 0, y: 0 };
let _scannerCalibrated = false;
let _lastOcrText = '';
const _skillScannerUi = new SkillScannerUi();
const _windowsSkillScannerBackend = new WindowsSkillScannerBackend();
let _skillScannerLayoutId = '';
const _miningMapView = new MiningMapView(undefined, undefined, () => dispatchOnClick('flowSetLast'));
const _miningView = new MiningView(undefined, undefined, reading => _miningMapView.setReading(reading), (active, detected, interval, found, empty) => _miningMapView.setProbeActive(active, detected, interval, found, empty), false);
const _miningResourcesView = new MiningResourcesView();
const _anglerView = new AnglerView(deleteAnglerCatch);
const _fishCatalogView = new FishCatalogView();
const _clockView = new ClockView();
const _clockRadarView = new MiningView(undefined, undefined, reading => _clockView.setReading(reading), undefined, false);
const _anglerRadarView = new MiningView(undefined, undefined, reading => _anglerView.setReading(reading), undefined, false);
const _craftingView = new CraftingView(async reading => {
    if (_layoutId !== 'entropiaflow.crafting' || _minimized) return;
    await sendMessageToMain('change-state', { overlayId: _overlayId, layoutId: _layoutId, key: 'craftingScreenReading', value: reading }, 'chrome-extension');
});

function _stopScanner() {
    if (_scannerTimeoutId !== null) {
        clearTimeout(_scannerTimeoutId);
        _scannerTimeoutId = null;
    }
}

function _startScanner() {
    _stopScanner();
    _scannerTimeoutId = setTimeout(async () => {
        const area = document.querySelector<HTMLElement>('.area');
        if (area) {
            const rect = area.getBoundingClientRect();
            const pos = await Neutralino.window.getPosition();
            const dpr = window.devicePixelRatio || 1;
            const border = Math.ceil(dpr);
            sendMessageToMain('ocr_request', {
                x: Math.round(pos.x + rect.left * dpr) + border + _scannerAdjust.x,
                y: Math.round(pos.y + rect.top * dpr) + border + _scannerAdjust.y,
                width: Math.round(rect.width * dpr) - 2 * border,
                height: Math.round(rect.height * dpr) - 2 * border
            }, 'ocr');
        }
        _startScanner();
    }, 1000);
}

function _restoreOcrText() {
    const textDiv = document.getElementById('text');
    if (textDiv && _lastOcrText) textDiv.innerText = _lastOcrText;
}

function ocrResult(data: { text?: string, error?: string, adjust?: { left: number, top: number, right: number, bottom: number } }) {
    _lastOcrText = data.error ? `Error: ${data.error}` : (data.text ?? '');
    const textDiv = document.getElementById('text');
    if (textDiv) textDiv.innerText = _lastOcrText;
    if (!_scannerCalibrated && data.adjust) {
        const { left, top } = data.adjust;
        if (left + top > 0) {
            _scannerAdjust.x += left;
            _scannerAdjust.y += top;
            _scannerCalibrated = true;
        }
    }
    if (data.text) sendMessageToMain('ocr_result', { text: data.text }, 'chrome-extension');
}
const _emptyLayout = {
    name: 'Entropia Flow Client Empty',
};

const minimizeButton = document.getElementById('entropia-flow-client-minimize');
const menuButton = document.getElementById('entropia-flow-client-menu');
const menuPopup = document.getElementById('entropia-flow-client-menu-popup');
const nextButton = document.getElementById('entropia-flow-client-next');
const overviewButton = document.getElementById('entropia-flow-client-overview') as HTMLButtonElement | null;
const backgroundButton = document.getElementById('entropia-flow-client-background');
const closeButton = document.getElementById('entropia-flow-client-close');
let backgroundFavorites: number[] = [];
let stopBackgroundFavoritesWatch: (() => void) | undefined;
let displayedLayoutId = '';
let overviewOpening = false;

function updateNextLayoutControl() {
    if (nextButton) nextButton.hidden = _availability.waiting || !nextLayoutCycle(_lastData, _overlayRole, _layoutId).visible;
}

function updateOverviewControl() {
    if (!overviewButton) return;
    const state = overviewControlState(displayedLayoutId, _layoutIdList, _standaloneMenu, _availability.waiting, !!_lastData.layouts[displayedLayoutId]?.readonly);
    overviewButton.hidden = !state.visible;
    overviewButton.disabled = !state.enabled || overviewOpening;
    overviewButton.title = state.title;
    overviewButton.setAttribute('aria-label', state.title);
}

function _setupButtons() {
    const hoverArea = document.getElementById('entropia-flow-client-hover-area');
    const toolbar = document.getElementById('entropia-flow-client-nav');
    toolbar?.addEventListener('keydown', event => focusOverviewFromToolbar(event, document.activeElement === toolbar, overviewButton));

    minimizeButton?.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); switchMinimized(); }
    });

    minimizeButton?.addEventListener('click', (e) => {
        e.stopPropagation();
        switchMinimized();
    });

    menuButton?.addEventListener('click', (e) => {
        e.stopPropagation();
        sendMessageToMain('menu', '');
        if (menuPopup) {
            menuPopup.style.display = 'block';
            setTimeout(() => { menuPopup.style.display = 'none' }, 3000);
        }
    });

    setupLayoutChooserControl(document.getElementById('entropia-flow-client-layout'), () => {
        if (_availability.waiting) return;
        openingTiming.begin('', 'settings');
        void readClientSettings().then(settings => {
            _selectedChooserId = settings.chooserLayoutId || '';
            if (_selectedChooserId && !isChooserLayout(_selectedChooserId)) void showPopupError('Layout unavailable', 'Select an available layout in Settings.', 'overlay');
            const target = chooserId();
            openingTiming.retarget(target);
            return selectLayout(target, false, true);
        }).catch(error => { openingTiming.finish('failed'); return showPopupError('Could not open chooser', String(error), 'overlay'); });
    });

    nextButton?.addEventListener('click', (e) => {
        e.stopPropagation();
        nextLayout();
    });

    overviewButton?.addEventListener('click', e => {
        e.stopPropagation();
        const readonly = !!_lastData.layouts[displayedLayoutId]?.readonly;
        const state = overviewControlState(displayedLayoutId, _layoutIdList, _standaloneMenu, _availability.waiting, readonly);
        if (!state.enabled || overviewOpening) return;
        const id = displayedLayoutId;
        const requestedAt = Date.now();
        overviewOpening = true;
        updateOverviewControl();
        void openCurrentOverview(id, layoutId => requestEditorOpen(layoutId, crypto.randomUUID(), {
            send: (layout, requestId) => sendMessageToMain(overviewOpenMessage(readonly), { id: layout, requestId, originPid: Number(NL_PID), requestedAt }, 'entropia-flow-client'),
            read: key => Neutralino.storage.getData(key),
            remove: key => Neutralino.storage.setData(key, null!),
            sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
        }), error => {
            const detail = error instanceof Error ? error.message : String(error);
            const view = readonly ? 'Definition' : 'chat';
            void showPopupError(`Layout ${view}`, `Could not open the layout ${view}: ${detail}`, 'overlay').catch(console.error);
        }).finally(() => { overviewOpening = false; updateOverviewControl(); });
    });

    setupWindowBackgroundControls(backgroundButton, () => {
        const layout = _lastData.layouts[_layoutId];
        if (layout) {
            const instance = overlayDataForLayout(_lastData.layoutData, _overlayId, _layoutId);
            const current = _desiredBackgrounds.get(_layoutId) ?? (typeof instance?.__backgroundType === 'number' ? instance.__backgroundType : layout.backgroundType);
            const next = nextBackgroundType(current, backgroundFavorites);
            _desiredBackgrounds.set(_layoutId, next);
            const layoutId = _layoutId;
            setTimeout(() => { if (_desiredBackgrounds.get(layoutId) === next) _desiredBackgrounds.delete(layoutId); }, 5000);
            void sendMessageToMain('set-background', { overlayId: _overlayId, layoutId, backgroundType: next }, 'chrome-extension')
                .catch(error => { _desiredBackgrounds.delete(layoutId); void showPopupError('Layout action failed', error, 'overlay'); });
        }
    });

    closeButton?.addEventListener('click', (e) => {
        e.stopPropagation();
        void closeOverlay(true).catch(error => console.error('Could not close overlay', error));
    });

    setupWindowHoverControls(hoverArea, minimizeButton);
}

function receive(delta: any, snapshot = false) {
    _lastData = snapshot ? receiveStreamSnapshot(_lastData, delta) : applyDelta(_lastData, delta);
    if (!_lastData.layoutData) _lastData.layoutData = {};
    const instance = overlayDataForLayout(_lastData.layoutData, _overlayId, _layoutId);
    if (instance?.__backgroundType === _desiredBackgrounds.get(_layoutId)) _desiredBackgrounds.delete(_layoutId);
    _layoutIdList = Object.entries(_lastData.layouts)
        .filter(([k,]) => !k.startsWith(PREFIX_LAYOUT_ID) || k === OCR_LAYOUT_ID)
        .map(([id,]) => id)
        .filter(k => k !== OCR_LAYOUT_ID);
    updateNextLayoutControl();
}

function nextLayout() {
    const { next: nextLayoutId } = nextLayoutCycle(_lastData, _overlayRole, _layoutId);
    if (!nextLayoutId || _availability.waiting) return;
    _nextLayoutSizing = shownAtOriginalSize(nextLayoutId);
    _layoutId = nextLayoutId;
    render({ layoutId: nextLayoutId });
}

let overlayDisplayed = false;
let overlayChanged = false;
let recoveryErrorReported = false;
function changeState(keyOrUpdates: string | Record<string, any>, value?: any, timing?: import('../../chrome-extension/src/stream/itemActionTiming').ItemActionTiming, localOnly = false, transient = false) {
    overlayChanged = true;
    const started = performance.now();
    const updates = typeof keyOrUpdates === 'string' ? { [keyOrUpdates]: value } : keyOrUpdates;
    const current = definitionPreview?.overlayId === _overlayId && definitionPreview.layoutId === _layoutId ? definitionPreview.data : overlayDataForLayout(_lastData.layoutData, _overlayId, _layoutId);
    if (!current && typeof updates.layoutSnapshotIds === 'string') void Neutralino.debug.log('Definition switch preview unavailable: instance').catch(() => {});
    const preview = current && definitionSwitchPreview(_lastData.layouts[_layoutId] ?? {}, current, updates, reason => {
        if (typeof updates.layoutSnapshotIds === 'string') void Neutralino.debug.log(`Definition switch preview unavailable: ${reason}`).catch(() => {});
    }, _lastData.commonData?.__definitionPreviewCatalog, _lastData.commonData?.__definitionPreviewSnapshots, _lastData.commonData?.__definitionPreviewCopies);
    if (definitionPreview && invalidatesOpeningPreview(definitionPreview.state, keyOrUpdates)) definitionPreview = undefined;
    if (preview) {
        definitionPreview = { layoutId: _layoutId, overlayId: _overlayId, state: { layoutSnapshotIds: preview.targetId, ...Object.fromEntries(Object.entries(updates).filter(([key, value]) => key.startsWith('definitionSection_') && typeof value === 'string')) }, data: preview };
        void render({ layoutId: _layoutId, minimized: _minimized }).then(() => requestAnimationFrame(() => {
            const selected = document.querySelector<HTMLSelectElement>('select[data-state-input="layoutSnapshotIds"]')?.value;
            if (selected === updates.layoutSnapshotIds) void Neutralino.debug.log(`Definition switch frame: ${Math.round(performance.now() - started)} ms`).catch(() => {});
        }));
    }
    _lastActionLayoutId = undefined;
    void sendMessageToMain('change-state', { overlayId: _overlayId, layoutId: _layoutId, key: keyOrUpdates, value, ...(timing ? { timing } : {}), ...(localOnly ? { localOnly: true } : {}), ...(transient ? { transient: true } : {}) }, 'chrome-extension')
        .then(() => { recoveryErrorReported = false; })
        .catch(error => {
            if (preview && definitionPreview?.data === preview) { definitionPreview = undefined; void render({ layoutId: _layoutId, minimized: _minimized }); }
            const detail = String(error);
            const recovery = /outcome is unknown|unknown outcome|Connection recovery is still pending/i.test(detail);
            if (recovery && recoveryErrorReported) return;
            if (recovery) recoveryErrorReported = true;
            void showPopupError('Layout action failed', recovery ? 'The connection is recovering. The previous change may have been applied. Wait for reconnection, then check the layout before trying it again.' : detail, 'overlay');
        });
}

function dispatchOnClick(action: string) {
    if (action.startsWith('set-editor-state:')) {
        try {
            const { updates, timing } = JSON.parse(action.slice('set-editor-state:'.length));
            if (updates && typeof updates === 'object' && !Array.isArray(updates) && Object.values(updates).every(value => typeof value === 'string' || value === null)) changeState(updates, undefined, timing);
        } catch { /* Ignore malformed state actions. */ }
        return;
    }
    if (action.startsWith('set-state:')) {
        try {
            const updates = JSON.parse(action.slice('set-state:'.length));
            if (updates && typeof updates === 'object' && !Array.isArray(updates) && Object.values(updates).every(value => typeof value === 'string' || value === null)) changeState(updates);
        } catch { /* Ignore malformed state actions. */ }
        return;
    }
    if (action.startsWith('set-local-input:')) {
        try {
            const { key, value } = JSON.parse(action.slice('set-local-input:'.length));
            if (typeof key === 'string' && key && typeof value === 'string') changeState(key, value, undefined, true);
        } catch { /* Ignore malformed input actions. */ }
        return;
    }
    if (action.startsWith('set-input:')) {
        try {
            const { key, value } = JSON.parse(action.slice('set-input:'.length));
            if (typeof key === 'string' && key && typeof value === 'string') changeState(key, value);
        } catch { /* Ignore malformed input actions. */ }
        return;
    }
    if (action.startsWith('set:')) {
        const remainder = action.slice(4);
        const parts = remainder.split(/[;&]/);
        const updates: Record<string, any> = {};
        for (const part of parts) {
            let cleanPart = part.trim();
            if (cleanPart.startsWith('set:')) {
                cleanPart = cleanPart.slice(4);
            }
            const index = cleanPart.indexOf('=');
            if (index !== -1) {
                const k = cleanPart.slice(0, index).trim();
                const v = cleanPart.slice(index + 1).trim();
                updates[k] = v;
            }
        }
        changeState(updates);
        return;
    }
    if (action.startsWith('copy:')) {
        const text = action.slice(5);
        navigator.clipboard.writeText(text).catch(err => {
            console.error('Failed to copy to clipboard:', err);
        });
        return;
    }
    const signal = action === 'flowSetLast' ? prepareMiningResources().then(() => Neutralino.storage.setData(miningResetKey, crypto.randomUUID())) : Promise.resolve();
    void signal.then(() => sendMessageToMain('dispatch', action, 'chrome-extension')).catch(error => showPopupError('Layout action failed', error, 'overlay'));
}

const layoutTargetTracker = new LayoutTargetTracker(new URLSearchParams(location.search).has("launch"));
type LayoutSizing = { layoutId: string; viewport: ViewportSize; scale: number; fit?: boolean; once?: boolean };
let _nextLayoutSizing: LayoutSizing | undefined;
/** Showing a layout presents it at 100%; a reflow layout keeps the viewport. */
function shownAtOriginalSize(layoutId: string, viewport: ViewportSize = { width: window.innerWidth, height: window.innerHeight }): LayoutSizing {
    return { layoutId, viewport: { width: viewport.width, height: viewport.height }, scale: 1, fit: true };
}
let _lastLayoutZoom = 1;
let _restoredLayoutZoom: { layoutId: string; zoom: number; size: { width: number; height: number } } | undefined;
let _lastSelectedLayoutId: string | undefined;
let _resizeIdentity = '';
let indicatorMode: 'scale' | 'reflow' = 'scale';
let _overlayResizeKind: 'none' | 'free' | 'locked' = 'none';
/** How an edge drag may change this overlay: a minimized one cannot be resized. */
function overlayResizeKind(): 'none' | 'free' | 'locked' { return _overlayResizeKind; }
function updateSizeIndicator(available: boolean) {
    const indicator = document.getElementById('entropia-flow-client-size-indicator');
    if (!indicator) return;
    indicator.hidden = !available;
    if (!indicator.hidden) {
        const content = document.querySelector<HTMLElement>('#stream .layout-root');
        indicator.textContent = sizeIndicatorText(indicatorMode, window.innerWidth, window.innerHeight, content?.style.transform ?? '');
    }
}
let _previousLayoutSize: { width: number; height: number } | undefined;
let _previousResizeRequest: { width: number; height: number } | undefined;
const _seenLogTimings = new Set<string>();
let _liveAccount: StandaloneAccountStatus | undefined;
let _lastLiveMessage: unknown;
function standaloneAccountChanged(account: StandaloneAccountStatus) {
    _liveAccount = account;
    updateLiveStatus();
}
function updateLiveStatus() {
    if (!_standaloneMenu || _availability.waiting || !_lastData.commonData || !_liveAccount) return;
    const message = liveStatusData(_lastData.commonData, _liveAccount, Date.now()).message;
    if (message === _lastLiveMessage) return;
    _lastLiveMessage = message;
    if (message !== undefined) void render({ layoutId: _layoutId, minimized: _minimized });
}
let _disableRender = false
const updateOverlayTitle = createOverlayTitleUpdater(NL_OS, title => Neutralino.window.setTitle(title));
const openingTiming = new LayoutOpeningTiming(message => Neutralino.debug.log(message), undefined, windowDiagnosticId);
let conversationView = '';
type RenderRequest = { layoutId: string, scale?: number, minimized?: boolean };
const renderQueue = new LatestRenderQueue<RenderRequest>(async request => {
    const started = performance.now();
    if (!_availability.waiting && openingTiming.matches(request.layoutId) && openingContentStatus(overlayDataForLayout(_lastData.layoutData, _overlayId, request.layoutId), request.layoutId) === 'ready') {
        openingTiming.mark('matching-data-received', 'existing');
        openingTiming.mark('render-started');
        openingTiming.stage('render');
    }
    try { await renderNow(request); }
    catch (error) { if (openingTiming.matches(request.layoutId)) openingTiming.finish('failed'); throw error; }
    finally { if (_standaloneMenu) recordLayoutTiming('overlay.render', performance.now() - started); }
});
function render(s: RenderRequest): Promise<void> {
    const geometry = openingRenderBarrier.wait();
    if (geometry) return geometry.then(ready => ready ? render(s) : undefined);
    if (openingTiming.matches(s.layoutId) && openingContentStatus(overlayDataForLayout(_lastData.layoutData, _overlayId, s.layoutId), s.layoutId) === 'ready') openingTiming.mark('render-queued');
    return renderQueue.request(s);
}
async function renderNow(s: RenderRequest) {
    definitionFirstContentTiming.mark(s.layoutId, 'render-start', Date.now());
    if (_disableRender) return; // for debugging
    // A hidden window cannot be sized, so a spare draws only once it is shown.
    if (_spare) return;
    if (s.layoutId !== MINING_LAYOUT_ID || s.minimized) _miningView.dispose();
    if (s.layoutId !== MINING_RESOURCES_ID || s.minimized) _miningResourcesView.dispose();
    if (s.layoutId !== ANGLER_LAYOUT_ID || s.minimized) { _anglerView.dispose(); _anglerRadarView.dispose(); }
    if (s.layoutId !== FISH_CATALOG_LAYOUT_ID || s.minimized) _fishCatalogView.dispose();
    if (s.layoutId !== CLOCK_LAYOUT_ID || s.minimized) { _clockRadarView.dispose(); _clockView.dispose(); }
    if (s.layoutId !== 'entropiaflow.crafting' || s.minimized) _craftingView.dispose();
    if ((s.layoutId !== MAP_LAYOUT_ID && s.layoutId !== MINING_LAYOUT_ID) || s.minimized) _miningMapView.dispose();
    if (_skillScannerLayoutId && s.layoutId !== _skillScannerLayoutId) { _skillScannerUi.dispose(); _skillScannerLayoutId = ''; }
    if ((s.minimized || conversationView !== s.layoutId) && !((initializingConversation || conversationOpenHandshake) && _layoutId === initialConversationLayoutId)) conversationController.dispose();
    conversationView = s.layoutId;
    if (layoutTargetTracker.shouldAnnounce(s.layoutId)) {
        const traceId = openingTiming.traceId();
        openingTiming.mark('target-enqueued');
        void sendMessageToMain('layout-changed', { pid: NL_PID, overlayId: _overlayId, layoutId: s.layoutId, openingTraceId: traceId }, undefined, event => {
            if (openingTiming.traceId() === traceId) openingTiming.mark(event);
        }).catch(() => {});
    }

    const d = _lastData;
    let layout = d.layouts[s.layoutId];
    const renderTraceId = openingTiming.matches(s.layoutId) && openingContentStatus(overlayDataForLayout(d.layoutData, _overlayId, s.layoutId), s.layoutId) === 'ready' ? openingTiming.traceId() : undefined;
    const traceRender = (name: Parameters<typeof openingTiming.mark>[0]) => { if (renderTraceId && openingTiming.traceId() === renderTraceId) openingTiming.mark(name); };
    if (!requestedLayoutReady(d.layouts, s.layoutId)) {
        const waiting = d.layouts[WAITING_LAYOUT_ID];
        await clientRender({ viewId: WAITING_LAYOUT_ID, layout: waiting as any, data: { waitingMessage: 'Loading layout…', startupProgress: true, img: { logo: '/img/flow128.svg', loading: '/img/loading.gif' } } } as any, dispatchOnClick);
        return;
    }
    traceRender('title-update-start');
    definitionFirstContentTiming.mark(s.layoutId, 'title-start', Date.now());
    try { await updateOverlayTitle(layout?.name); } catch (error) { console.warn('Could not update overlay window title', error); }
    definitionFirstContentTiming.mark(s.layoutId, 'title-complete', Date.now());
    traceRender('title-update-complete');
    const liveInstanceData = overlayDataForLayout(d.layoutData, _overlayId, s.layoutId);
    const initial = definitionPreview?.layoutId === s.layoutId && definitionPreview.overlayId === _overlayId ? definitionPreview : undefined;
    const selectedData = initial ? definitionRenderData(initial.state, initial.data, liveInstanceData) : { data: liveInstanceData, preview: false };
    const instanceData = selectedData.data;
    if (initial && !selectedData.preview && liveInstanceData) definitionPreview = undefined;
    const deferSizing = deferLayoutSizing(s.layoutId, !!s.minimized, instanceData);
    if (layout && typeof instanceData?.__backgroundType === 'number') layout = { ...layout, backgroundType: instanceData.__backgroundType };
    if (layout && _clientTheme) {
        const notice = document.getElementById('entropia-flow-client-palette-notice');
        if (notice) notice.textContent = paletteNotice(_clientTheme, layout.backgroundType);
        layout = styleClientLayout(s.layoutId, layout, _clientTheme);
    }
    let scale = s.scale ?? 1;
    if (s.minimized) {
        layout = {
            ..._emptyLayout,
            backgroundType: layout.backgroundType
        };
        scale = 1;
    }

    if (NL_OS === 'Darwin') setMacResizeMode(window, !s.minimized && !!layout && (layout.resizeMode ?? 'scale') === 'scale');
    const layoutData = s.layoutId.startsWith('entropiaflow.client.') ? { ...instanceData, ...d.layoutData?.[s.layoutId] } : instanceData;
    const commonData = _standaloneMenu && d.commonData ? liveStatusData(d.commonData, _liveAccount, Date.now()) : d.commonData;
    const single: StreamRenderSingle & { viewId: string } = {
        viewId: s.layoutId,
        data: layoutRenderContext(commonData, layoutData),
        layout: layout as any
    };
    const resizeIdentity = `${s.layoutId}:${layout?.resizeMode ?? 'scale'}`;
    if (_resizeIdentity !== resizeIdentity) {
        _resizeIdentity = resizeIdentity; _previousLayoutSize = undefined; _previousResizeRequest = undefined;
    }
    if (!s.minimized && (layout.resizeMode ?? 'scale') === 'scale' && _restoredLayoutZoom?.layoutId === s.layoutId) {
        _previousLayoutSize = { ..._restoredLayoutZoom.size };
        _lastLayoutZoom = _restoredLayoutZoom.zoom;
        _lastSelectedLayoutId = s.layoutId;
        _restoredLayoutZoom = undefined;
    }
    // Outside macOS a scale layout shown at 100% goes back to following its content.
    if (NL_OS !== 'Darwin' && !deferSizing && !s.minimized && _nextLayoutSizing?.fit && _nextLayoutSizing.layoutId === s.layoutId && (layout.resizeMode ?? 'scale') === 'scale') restoreUserContentSize();
    let savedUserSize = s.minimized ? undefined : getUserContentSize();
    if (!deferSizing && !s.minimized && initialReflowSize?.layoutId === s.layoutId) {
        const initialSize = initialReflowViewport(layout.resizeMode, savedUserSize, initialReflowSize.size);
        if (initialSize) { restoreUserContentSize(initialSize); savedUserSize = initialSize; }
        initialReflowSize = undefined;
    }
    const userSize = savedUserSize ?? (NL_OS === 'Darwin' && !s.minimized && (layout.resizeMode ?? 'scale') === 'scale' && _lastSelectedLayoutId === s.layoutId ? _previousLayoutSize : undefined);
    const timingSnapshot = d.__logTiming;
    const timingElement = document.getElementById('stream');
    const previousText = timingElement?.textContent;
    const nextSizing = !deferSizing && !s.minimized && _nextLayoutSizing?.layoutId === s.layoutId ? _nextLayoutSizing : undefined;
    traceRender('screen-bounds-start');
    const macBounds = !s.minimized && nextSizing?.fit ? await selectionScreenSize() : NL_OS === 'Darwin' && !s.minimized && ( (layout.resizeMode ?? 'scale') === 'scale' && userSize) ? await selectionScreenSize() : undefined;
    traceRender('screen-bounds-complete');
    const selectionBounds = nextSizing?.fit ? macBounds ?? null : undefined;
    document.documentElement.dataset.clientTimingMode = _standaloneMenu ? 'standalone' : 'connected';
    traceRender('template-render-start');
    definitionFirstContentTiming.mark(s.layoutId, 'template-start', Date.now());
    let size = await clientRender(single, dispatchOnClick, scale, s.minimized ? { width: MINIMIZED_OVERLAY_SIZE, height: MINIMIZED_OVERLAY_SIZE } : { width: 100, height: 50 }, saveRefinedMarkup, userSize, _previousLayoutSize, nextSizing, NL_OS === 'Darwin' ? _previousResizeRequest : undefined, NL_OS === 'Darwin', selectionBounds, NL_OS === 'Darwin' && !s.minimized && _lastSelectedLayoutId === s.layoutId ? _lastLayoutZoom : undefined, dispatchStreamAction, NL_OS === 'Darwin' && isNativeUserResize(), macBounds);
    if (size && s.layoutId === _layoutId && s.layoutId !== WAITING_LAYOUT_ID) (window as any).__overlayStartup?.complete();
    definitionFirstContentTiming.mark(s.layoutId, 'template-complete', Date.now());
    traceRender('template-render-complete');
    if (size && !s.minimized && s.layoutId === BACKGROUNDS_LAYOUT_ID) {
        const container = document.querySelector<HTMLElement>('[data-background-browser]');
        if (container && !container.querySelector('.background-grid')) mountBackgroundsLayout(container, _lastData.layouts, loadBackground);
    }
    if (size && !s.minimized) {
        const definition = document.querySelector<HTMLElement>('.definition');
        if (definition) mountPromoteLayoutSource(definition, { layouts: _lastData.layouts, exportLayout: async id => (await managementStorage()).exportLayout(id), trashLayout: id => layoutActions.execute({ type: 'layout-delete', name: id, unit: 'layoutSnapshotIds', closeOnSuccess: true }) });
        const root = document.querySelector<HTMLElement>('[data-layout-conversation]');
        if (root) { conversationController.mount(root, typeof instanceData?.conversationTarget === 'string' ? instanceData.conversationTarget : ''); initializingConversation = false; }
        else if ((!initializingConversation && !conversationOpenHandshake) || _layoutId !== initialConversationLayoutId) conversationController.dispose();
    }
    const matchingOpen = size && pendingOverlayOpen && !pendingOverlayOpen.conversationTarget && s.layoutId === _layoutId && s.layoutId === pendingOverlayOpen.layoutId;
    const liveOpenReady = matchingOpen && liveInstanceData && definitionOpenReady(pendingOverlayOpen!.state, liveInstanceData);
    if (NL_OS === 'Darwin' && !deferSizing && !s.minimized) {
        const root = document.querySelector<HTMLElement>('#stream .layout-root');
        if (root) setMacOriginalSize(window, 'natural', originalContentSize(root, layout.resizeMode));
    }
    if (NL_OS === 'Darwin' && !s.minimized) {
        const currentSize = getUserContentSize();
        if (currentSize?.width !== savedUserSize?.width || currentSize?.height !== savedUserSize?.height) {
            traceRender('user-size-changed');
            void render({ layoutId: _layoutId, minimized: _minimized });
            return;
        }
    }
    if (_standaloneMenu && !s.minimized && timingSnapshot) {
        for (const event of timingSnapshot.events) {
            const key = `${timingSnapshot.generation}:${event.id}:${event.receivedAt}`;
            if (_seenLogTimings.has(key) || !Number.isFinite(event.receivedAt)) continue;
            _seenLogTimings.add(key);
            if (_seenLogTimings.size > 1024) _seenLogTimings.delete(_seenLogTimings.values().next().value!);
            if (timingElement?.textContent === previousText) continue;
            requestAnimationFrame(() => {
                const elapsed = Date.now() - event.receivedAt;
                if (elapsed >= 0 && elapsed < 3600000) recordLayoutTiming('log.to-rendered-snapshot', elapsed);
            });
        }
    }
    Mouse.resetDrag();
    if (size && deferSizing) size = { width: window.innerWidth, height: window.innerHeight };
    if (size && !deferSizing) {
        traceRender('native-size-start');
        definitionFirstContentTiming.mark(s.layoutId, 'size-start', Date.now());
        size = await setContentSize(size, !!s.minimized, !!nextSizing || (!!userSize && !s.minimized && (layout.resizeMode ?? 'scale') === 'scale'), NL_OS === 'Darwin' && nextSizing?.fit ? actual => {
            if (_layoutId !== s.layoutId || isNativeUserResize()) return;
            acceptNativeSizeChoice(actual);
            void overlayWrites.save().catch(error => console.warn('Could not save layout size', error));
        } : undefined);
        traceRender('native-size-complete');
        definitionFirstContentTiming.mark(s.layoutId, 'size-complete', Date.now());
        // A Windows drag is measured against the size it started from.
        if (!s.minimized && !(NL_OS !== 'Darwin' && isNativeUserResize())) {
            _previousLayoutSize = { ...size };
            if (NL_OS === 'Darwin' && userSize && !isNativeUserResize() && (layout.resizeMode ?? 'scale') === 'scale') {
                if (!savedUserSize || size.width !== savedUserSize.width || size.height !== savedUserSize.height) acceptNativeSizeChoice(size);
                _previousResizeRequest = { ...size };
                if (_storeReady && (size.width !== userSize.width || size.height !== userSize.height)) void overlayWrites.save().catch(error => console.warn('Could not save layout size', error));
            } else _previousResizeRequest = userSize && { ...userSize };
        }
        if (nextSizing && (nextSizing.fit || nextSizing.once) && _nextLayoutSizing === nextSizing) {
            _nextLayoutSizing = undefined;
            // Elsewhere a scale layout follows its content unless the screen limited it.
            const scaled = !!document.querySelector<HTMLElement>('#stream .layout-root')?.style.transform;
            if (NL_OS === 'Darwin' || layout.resizeMode === 'reflow' || scaled) acceptNativeSizeChoice(size);
            if (_storeReady) void overlayWrites.save().catch(error => console.warn('Could not save layout size', error));
        }
        const stream = document.getElementById('stream');
        if (stream) { stream.style.width = `${size.width}px`; stream.style.height = `${size.height}px`; }
        if (!s.minimized && layout.resizeMode === 'reflow') {
            const root = stream?.querySelector<HTMLElement>('.layout-root');
            if (root) { root.style.width = `${size.width}px`; root.style.height = `${size.height}px`; root.style.overflow = 'auto'; }
        }
        size = { width: Math.floor(size.width), height: Math.floor(size.height) };
        const clientNav = document.getElementById('entropia-flow-client-nav')
        if (clientNav) {
            const style = clientNav.style;
            if (scale > 1) {
                style.width = `${size.width / scale}px`;
                style.height = `${size.height / scale}px`;
                style.transform = `scale(${scale})`;
                style.transformOrigin = 'top left';
            } else {
                style.width = `${size.width}px`;
                style.height = `${size.height}px`;
                style.removeProperty('transform');
            }
        }
    }

    if (matchingOpen && !deferSizing && (selectedData.preview || liveOpenReady) && instanceData) {
        const generation = definitionFirstContentTiming.current();
        definitionFirstContentTiming.mark(s.layoutId, 'frame-scheduled', Date.now());
        requestAnimationFrame(() => {
            const result = definitionFirstContentTiming.take(s.layoutId, instanceData, selectedData.preview, Date.now(), generation);
            if (result) void Neutralino.debug.log(`Definition first content: ${JSON.stringify(result)}`).catch(() => {});
        });
    }
    if (matchingOpen && !deferSizing && selectedData.preview && pendingOverlayOpen) pendingOverlayOpen.previewShown = true;
    if (pendingOverlayOpen && openingRenderAcknowledged({ matching: !!matchingOpen, sized: !deferSizing, liveReady: !!liveOpenReady, preview: selectedData.preview, previewShown: pendingOverlayOpen.previewShown, initialized: !!pendingOverlayOpen.initialized, failed: !!liveInstanceData?.__layoutError })) {
        const request = pendingOverlayOpen.request; pendingOverlayOpen = undefined;
        void Neutralino.storage.setData(editorOpenResultKey(request), JSON.stringify({ ok: true }));
    }

    const hoverArea = document.getElementById('entropia-flow-client-hover-area');
    if (hoverArea) hoverArea.classList.toggle('entropia-flow-client-minimized', !!s.minimized);
    if (minimizeButton) { minimizeButton.title = s.minimized ? 'Restore' : 'Minimize'; minimizeButton.setAttribute('aria-label', minimizeButton.title); }
    indicatorMode = layout?.resizeMode === 'reflow' ? 'reflow' : 'scale';
    _overlayResizeKind = s.minimized ? 'none' : (layout?.resizeMode ?? 'scale') === 'scale' ? 'locked' : 'free';
    if (NL_OS === 'Darwin' && !deferSizing && !s.minimized && s.layoutId !== UNAVAILABLE_LAYOUT_ID && s.layoutId !== WAITING_LAYOUT_ID && layout) {
        const transform = document.querySelector<HTMLElement>('#stream .layout-root')?.style.transform ?? '';
        const match = /^scale\(([\d.]+)\)$/.exec(transform);
        if (indicatorMode === 'scale') _lastLayoutZoom = match ? Number(match[1]) : 1;
        _lastSelectedLayoutId = s.layoutId;
    }
    updateSizeIndicator(!s.minimized && !!size && !!d.layouts[s.layoutId] && !_availability.waiting);

    const layoutDiv = document.getElementById('entropia-flow-client-layout');
    if (layoutDiv) layoutDiv.innerText = layout?.name ?? '';
    displayedLayoutId = s.layoutId;
    updateOverviewControl();

    if (s.layoutId !== OCR_LAYOUT_ID) {
        _stopScanner();
    } else {
        _restoreOcrText();
    }
    if (s.layoutId === MINING_LAYOUT_ID && !s.minimized) {
        const mining = document.querySelector<HTMLElement>('[data-mining]');
        if (mining) _miningView.mount(mining);
    }
    if (s.layoutId === ANGLER_LAYOUT_ID && !s.minimized) {
        const angler = document.querySelector<HTMLElement>('[data-angler]');
        if (angler) { _anglerView.mount(angler); _anglerRadarView.mount(angler); }
    }
    if (s.layoutId === CLOCK_LAYOUT_ID && !s.minimized) {
        const clock = document.querySelector<HTMLElement>('[data-clock]');
        if (clock) { _clockView.mount(clock); _clockRadarView.mount(clock); }
    }
    if (s.layoutId === FISH_CATALOG_LAYOUT_ID && !s.minimized) {
        const catalog = document.querySelector<HTMLElement>('[data-fish-catalog]');
        if (catalog) _fishCatalogView.mount(catalog);
    }
    if (s.layoutId === MINING_RESOURCES_ID && !s.minimized) {
        const resources = document.querySelector<HTMLElement>('[data-mining-resources]');
        if (resources) _miningResourcesView.mount(resources);
    }
    if (s.layoutId === 'entropiaflow.crafting' && !s.minimized) {
        const crafting = document.querySelector<HTMLElement>('[data-crafting-overlay]');
        if (crafting) _craftingView.mount(crafting);
    }
    if ((s.layoutId === MAP_LAYOUT_ID || s.layoutId === MINING_LAYOUT_ID) && !s.minimized) {
        const map = document.querySelector<HTMLElement>('[data-map]');
        if (map) _miningMapView.mount(map);
    }
    if (layout?.scannerWorkflow && !s.minimized) {
        if (typeof NL_OS !== 'undefined' && (NL_OS === 'Windows' || NL_OS === 'Darwin')) {
            _windowsSkillScannerBackend.configureWorkflow(layout?.scannerWorkflow, executeLayoutJavaScript);
            _skillScannerUi.setBackend(_windowsSkillScannerBackend);
        }
        const skillScanner = document.querySelector<HTMLElement>('[data-skill-scanner]');
        if (skillScanner) { _skillScannerLayoutId = s.layoutId; _skillScannerUi.mount(skillScanner); }
    }

    if (layout?.action && s.layoutId !== _lastActionLayoutId) {
        _lastActionLayoutId = s.layoutId;
        layout.action();
    }
    if (!s.minimized && size && !_availability.waiting && s.layoutId === _layoutId && d.layouts[s.layoutId]) overlayDisplayed = true;
    if (!s.minimized && size && !_availability.waiting && d.layouts[s.layoutId] && openingTiming.matches(s.layoutId)) {
        const openingId = openingTiming.current();
        const contentStatus = openingContentStatus(instanceData, s.layoutId);
        traceRender('frame-scheduled');
        requestAnimationFrame(() => {
            traceRender('frame-reached');
            if (openingTiming.current() !== openingId || !openingTiming.matches(s.layoutId)) return;
            openingTiming.shell();
            if (contentStatus === 'ready') openingTiming.finish('complete');
            else if (contentStatus === 'failed') openingTiming.finish('failed');
            else openingTiming.stage('data');
        });
    }
}
let _lastActionLayoutId: string | undefined;

/// Controller ///

//const _sLastWindowId;
// A spare's menu data is prepared under its launch ID.
const _spareOverlayId = typeof window !== 'undefined' && new URLSearchParams(window.location?.search ?? '').get('spare') === '1'
    ? new URLSearchParams(window.location.search).get('launch') : null;
let _overlayId: string = _spareOverlayId || crypto.randomUUID();
const _desiredBackgrounds = new Map<string, number>();
let _layoutId = UNAVAILABLE_LAYOUT_ID;
function currentOverlayVariables(): Record<string, unknown> | undefined {
    const instance = overlayDataForLayout(_lastData.layoutData, _overlayId, _layoutId);
    if (!instance) return undefined;
    const common = _standaloneMenu && _lastData.commonData ? liveStatusData(_lastData.commonData, _liveAccount, Date.now()) : _lastData.commonData;
    return layoutRenderContext(common, instance);
}
function currentCaptureIdentity(): { layoutId: string; overlayId: string } { return { layoutId: _layoutId, overlayId: _overlayId }; }
//let _scale = 1;
let _minimized = false;
const _availability = new StreamAvailability();
let _settings: SettingsData = {};

function settingsChanged(payload: SettingsData) {
    _settings = payload;
    _availability.onSettings(payload);
    if (_availability.waiting) void renderWaiting();
}

async function renderWaiting() {
    _availability.waiting = true;
    updateOverviewControl();
    const waiting = waitingPresentation(_standaloneMenu, _settings.ws?.uri, _settings.streamError);
    receive({ commonData: { uri: waiting.uri ?? null, waitingMessage: _standaloneMenu && !_settings.streamError ? (_settings.streamStage ?? waiting.message) : waiting.message, startupProgress: _standaloneMenu && !_settings.streamError, startupRetry: _standaloneMenu && !!_settings.streamError, img: { logo: '/img/flow128.svg', copy: '/img/copy.png', loading: '/img/loading.gif' } } });
    await render({ layoutId: WAITING_LAYOUT_ID });
}

function streamChanged(payload: any, source?: 'direct' | 'storage') {
    const started = performance.now();
    try {
    payload = stripDirectSnapshotMetadata(payload);
    if (payload?.kill) {
        void closeOverlay(false).catch(error => console.error('Could not close overlay', error));
        return;
    }
    _availability.onStream(payload);
    if (!_availability.waiting) (window as any).__overlayStartup?.stage('stream available');
    if (!payload || typeof payload !== 'object' || Object.keys(payload).length === 0) {
        void renderWaiting();
        return;
    }
    const previousLayoutId = _layoutId;
    if (payload.layouts) payload = { ...payload, layouts: replaceRemoteLayouts(_lastData.layouts, payload.layouts) };
    receive(payload, true);
    if (openingTiming.matches(_layoutId) && openingContentStatus(overlayDataForLayout(_lastData.layoutData, _overlayId, _layoutId), _layoutId) === 'ready') openingTiming.mark('matching-data-received', source);
    if (payload.layouts) {
        const resolved = resolveChooserLayout(_selectedChooserId, _lastData.layouts);
        if (resolved.unavailable && !_chooserFallbackReported) {
            _chooserFallbackReported = true;
            void showPopupError('Layout unavailable', 'Select an available layout in Settings.', 'overlay');
        }
        if (!resolved.unavailable) _chooserFallbackReported = false;
        if (_layoutId === UNAVAILABLE_LAYOUT_ID || (resolved.unavailable && _layoutId === _selectedChooserId)) _layoutId = resolved.id;
    }
    if (payload.layouts) {
        _layoutId = resolveAvailableLayout(_layoutId, _lastData.layouts);
        if (previousLayoutId !== _layoutId && _storeReady) void storeWindowData().catch(error => console.warn('Could not save fallback layout', error));
    }
    if (_availability.waiting) void renderWaiting();
    else void render({ layoutId: _layoutId, minimized: _minimized });
    } finally { if (_standaloneMenu) recordLayoutTiming('overlay.receive', performance.now() - started); }
}

let _storeIntervalId: number = 0;
let _resizeSaveTimer: ReturnType<typeof setTimeout> | undefined;
let _storeReady = false;
let _spare = typeof window !== 'undefined' && new URLSearchParams(window.location?.search ?? '').get('spare') === '1';
let _closing = false;
let _openingLayout = false;
async function prepareLayoutOpening(layoutId: string): Promise<OverlayGeometry | undefined> {
    openingTiming.stage('geometry');
    const chooserPosition = await Neutralino.window.getPosition();
    const prepared = await requestOverlayGeometry<{ source: 'open' | 'remembered' | 'new'; sourceOverlayId?: string; snapshotId?: string; geometry?: OverlayGeometry }>('prepare-and-initialize', { layoutId, pid: Number(NL_PID), overlayId: _overlayId, chooserPosition, openingTraceId: openingTiming.traceId() });
    openingTiming.stage('state');
    openingTiming.stage('window-geometry');
    const geometry = prepared?.geometry;
    if (geometry) {
        restoreUserContentSize(geometry.userSize);
        _restoredLayoutZoom = undefined;
        await restoreOverlayGeometry(geometry, Neutralino.window);
        await keepWindowOnScreen(false);
    }
    return geometry;
}
async function closeOverlay(removeSavedData: boolean, beforeExit?: () => Promise<void>): Promise<void> {
    if (_closing) return;
    _closing = true;
    try {
        let closeGeometry: WindowData | undefined;
        await prepareOverlayClose({ remove: removeSavedData, internal: _layoutId.startsWith(PREFIX_LAYOUT_ID), displayed: overlayDisplayed, changed: overlayChanged }, () => overlayWrites.save(), async () => {
            closeGeometry = JSON.parse(await Neutralino.storage.getData(interpolate(STORE_WINDOW, NL_PID))) as WindowData;
        });
        if (removeSavedData) {
            await queueOverlayClose({ pid: Number(NL_PID), overlayId: _overlayId, layoutId: _layoutId, geometry: closeGeometry }, sendStoredOverlayClose);
        }
        stopGenericVoice();
        _skillScannerUi.dispose();
        _miningView.dispose();
        conversationController.dispose();
        if (NL_OS !== 'Darwin') {
            await overlayWrites.close(removeSavedData);
            await beforeExit?.();
            await Neutralino.app.exit();
            return;
        }
        await closeEditorWindow(NL_OS, Number(NL_PID), async () => {
            _storeReady = false;
            if (_storeIntervalId) window.clearInterval(_storeIntervalId);
            if (_resizeSaveTimer) clearTimeout(_resizeSaveTimer);
            await overlayWrites.close(removeSavedData);
            await beforeExit?.();

        }, async command => { await Neutralino.os.execCommand(command); }, () => Neutralino.app.exit());
    } catch (error) {
        _closing = false;
        void showPopupError('Could not close layout', errorDescription(error), 'overlay');
        throw error;
    }
}
async function persistWindowData() {
    const { position: pos, size } = await readOverlayGeometry(Neutralino.window);
    const winData: WindowData = {
        overlayId: _overlayId, role: _overlayRole, layoutId: _layoutId, minimized: _minimized, time: Date.now(),
        x: pos.x, y: pos.y, width: size.width!, height: size.height!,
        userSize: getUserContentSize(),
        layoutZoom: NL_OS === 'Darwin' && _lastSelectedLayoutId === _layoutId ? _lastLayoutZoom : undefined,
    };
    await Neutralino.storage.setData(interpolate(STORE_WINDOW, NL_PID), JSON.stringify(winData));
}
const overlayWrites = new OverlayWrites(persistWindowData,
    () => Neutralino.storage.setData(interpolate(STORE_WINDOW, NL_PID), null!),
    () => Neutralino.storage.setData(overlayClosedKey(String(NL_PID)), '1'));
async function storeWindowData() {
    // A spare is not an open overlay, so it has no window record until it is used.
    if (_spare) return;
    if (_storeIntervalId) window.clearInterval(_storeIntervalId);
    await overlayWrites.save();
    _storeReady = true;
    _storeIntervalId = window.setInterval(() => { void overlayWrites.save(); }, 40000);
}
/** Turn the hidden spare into an ordinary new window. */
async function showSpareOverlay(shown: () => Promise<void>): Promise<void> {
    _spare = false;
    await Neutralino.window.center();
    // The Mac window library releases the hidden application on this title.
    await Neutralino.window.setTitle(SPARE_RELEASE_TITLE);
    await Neutralino.window.setTitle('Entropia Flow Client');
    await Neutralino.window.show();
    await Neutralino.window.focus();
    // Acknowledge as soon as the window is visible; drawing and saving follow.
    await shown();
    // Same order as a new window: ready to sync its role before the first draw.
    await storeWindowData();
    await completeEmptyOverlayInitialization();
    await storeWindowData();
}

async function saveOverlayPosition(): Promise<void> {
    if (!_storeReady || _closing) throw new Error('Overlay is not ready to save its position.');
    await overlayWrites.save();
}
window.addEventListener('flow-native-resize', event => {
    if ((event as CustomEvent<boolean>).detail) _nextLayoutSizing = undefined;
});
window.addEventListener('flow-native-resize-settled', () => {
    if (_storeReady && !_minimized) void render({ layoutId: _layoutId, minimized: false });
});
window.addEventListener('flow-native-size-choice', event => {
    const size = (event as CustomEvent<{ width: number; height: number; original?: boolean; scale?: number }>).detail;
    if (!size || !Number.isFinite(size.width) || !Number.isFinite(size.height) || size.width <= 0 || size.height <= 0) return;
    acceptNativeSizeChoice(size);
    const transform = document.querySelector<HTMLElement>('#stream .layout-root')?.style.transform ?? '';
    const match = /^scale\(([\d.]+)\)$/.exec(transform);
    _nextLayoutSizing = { layoutId: _layoutId, viewport: { width: size.width, height: size.height }, scale: size.original ? 1 : size.scale && Number.isFinite(size.scale) ? size.scale : match ? Number(match[1]) : 1 };
    if (!_minimized) void render({ layoutId: _layoutId, minimized: false });
});
let _indicatorResizeTimer: ReturnType<typeof setTimeout> | undefined;
window.addEventListener('resize', () => {
    if (NL_OS !== 'Darwin' && !_minimized) {
        const area = document.getElementById('entropia-flow-client-hover-area');
        area?.classList.add('entropia-flow-client-resizing');
        if (_indicatorResizeTimer) clearTimeout(_indicatorResizeTimer);
        _indicatorResizeTimer = setTimeout(() => area?.classList.remove('entropia-flow-client-resizing'), 500);
    }
    if (NL_OS === 'Darwin' && isProgrammaticResize()) return;
    if (_nextLayoutSizing && !_nextLayoutSizing.fit && !isNativeUserResize() && (window.innerWidth !== _nextLayoutSizing.viewport.width || window.innerHeight !== _nextLayoutSizing.viewport.height)) _nextLayoutSizing = undefined;
    const indicator = document.getElementById('entropia-flow-client-size-indicator');
    if (indicator && !indicator.hidden && indicatorMode === 'reflow') updateSizeIndicator(true);
    if (indicator && !indicator.hidden && indicatorMode === 'scale' && document.getElementById('entropia-flow-client-hover-area')?.classList.contains('entropia-flow-client-resizing')) {
        void render({ layoutId: _layoutId, minimized: false });
    }
    if (!_storeReady) return;
    if (_resizeSaveTimer) clearTimeout(_resizeSaveTimer);
    _resizeSaveTimer = setTimeout(() => {
        if (!_minimized && getUserContentSize()) {
            void render({ layoutId: _layoutId, minimized: false });
        }
        void overlayWrites.save().catch(error => console.warn('Could not save window size', error));
    }, 300);
});

function completeEmptyOverlayInitialization(): Promise<void> {
    layoutTargetTracker.release();
    return render({ layoutId: _layoutId, minimized: _minimized });
}

async function setInitData(initData: WindowData) {
    const finishGeometry = openingRenderBarrier.begin();
    openingTiming.begin(initData.layoutId, 'window-geometry');
    definitionFirstContentTiming.begin(initData.layoutId === 'entropiaflow.layout-diff' ? undefined : initData.requestedAt, initData.layoutId, initData.initialState);
    definitionFirstContentTiming.mark(initData.layoutId, 'init-received', Date.now());
    try {
    initialReflowSize = { layoutId: initData.layoutId, size: { width: initData.width, height: initData.height } };
    _overlayId = overlayIdentity(initData.overlayId, () => _overlayId);
    _overlayRole = initData.role || 'all';
    layoutTargetTracker.reset();
    layoutTargetTracker.release();
    restoreUserContentSize(initData.userSize);
    const restoredSize = initData.userSize ?? { width: initData.width, height: initData.height };
    _restoredLayoutZoom = NL_OS === 'Darwin' && Number.isFinite(initData.layoutZoom) && initData.layoutZoom! > 0 && restoredSize.width > 0 && restoredSize.height > 0
        ? { layoutId: initData.layoutId, zoom: initData.layoutZoom!, size: restoredSize } : undefined;
    _layoutId = initData.layoutId;
    _minimized = initData.minimized;
    definitionPreview = initData.definitionPreview && initData.initialState && initData.overlayId && definitionOpenReady(initData.initialState, initData.definitionPreview)
        ? { layoutId: initData.layoutId, overlayId: initData.overlayId, state: initData.initialState, data: initData.definitionPreview, requestedAt: initData.requestedAt } : undefined;
    definitionFirstContentTiming.mark(initData.layoutId, 'geometry-start', Date.now());
    await restoreOverlayGeometry(initData, Neutralino.window);
    definitionFirstContentTiming.mark(initData.layoutId, 'geometry-complete', Date.now());
    openingTiming.mark('geometry-restored');
    finishGeometry(true);
    if (!initData.overlayId && !_layoutId.startsWith(PREFIX_LAYOUT_ID)) {
        const geometry = await prepareLayoutOpening(_layoutId);
        _nextLayoutSizing = shownAtOriginalSize(_layoutId, geometry?.userSize ?? geometry ?? initData);
    }
    const contextReady = initializeOverlayContext(initData);
    if (definitionPreview && !_availability.waiting) await render({ layoutId: _layoutId, minimized: _minimized });
    await contextReady;
    if (pendingOverlayOpen && !pendingOverlayOpen.conversationTarget) pendingOverlayOpen.initialized = true;
    if (pendingOverlayOpen && openingRenderAcknowledged({ matching: _layoutId === initData.layoutId, sized: true, liveReady: false, preview: false, previewShown: pendingOverlayOpen.previewShown, initialized: !!pendingOverlayOpen.initialized, failed: !!overlayDataForLayout(_lastData.layoutData, _overlayId, _layoutId)?.__layoutError })) {
        const request = pendingOverlayOpen.request; pendingOverlayOpen = undefined;
        void Neutralino.storage.setData(editorOpenResultKey(request), JSON.stringify({ ok: true })).catch(console.error);
    }
    openingTiming.mark('context-ready');
    if (_storeReady) { await storeWindowData(); openingTiming.mark('initial-save-complete'); }
    openingTiming.stage('data');
    if (!_availability.waiting) {
        await render({ layoutId: _layoutId, minimized: _minimized });
    }
    } catch (error) { finishGeometry(false); openingTiming.finish('failed'); throw error; }
}

async function selectLayout(layoutId: string, initialize = false, timingStarted = false) {
    if (_openingLayout) { if (timingStarted) openingTiming.finish('superseded'); return; }
    if (!timingStarted) openingTiming.begin(layoutId, initialize ? 'geometry' : 'data');
    else openingTiming.stage(initialize ? 'geometry' : 'data');
    try {
    if (layoutId !== _layoutId) stopGenericVoice();
    if (initialize && layoutId !== _layoutId && !layoutId.startsWith(PREFIX_LAYOUT_ID)) {
        _openingLayout = true;
        let restored: OverlayGeometry | undefined;
        try { restored = await prepareLayoutOpening(layoutId); }
        catch (error) { openingTiming.finish('failed'); await showPopupError('Could not open layout', error, 'overlay'); return; }
        finally { _openingLayout = false; }
        _nextLayoutSizing = shownAtOriginalSize(layoutId, restored?.userSize ?? restored);
        _layoutId = layoutId;
        openingTiming.stage('data');
        await storeWindowData();
        await render({ layoutId: _layoutId, minimized: _minimized });
        return;
    }
    if (layoutId !== _layoutId) _nextLayoutSizing = shownAtOriginalSize(layoutId);
    _layoutId = layoutId;
    storeWindowData();
    render({ layoutId: _layoutId, minimized: _minimized });
    } catch (error) { openingTiming.finish('failed'); throw error; }
}

let _minimizedSwitchedAt = 0;
let _previousToggle: { layoutId: string; size: ViewportSize } | undefined;
async function originalSize() {
    const root = document.querySelector<HTMLElement>('#stream .layout-root');
    const layout = _lastData.layouts[_layoutId];
    // The click that restores a minimized overlay can be half of a double-click.
    if (!root || !layout || _minimized || _availability.waiting || Date.now() - _minimizedSwitchedAt < 600) return undefined;
    const layoutId = _layoutId;
    const size = originalContentSize(root, layout.resizeMode, await selectionScreenSize());
    return layoutId === _layoutId ? { layoutId, size, reflow: layout.resizeMode === 'reflow', natural: originalContentSize(root, layout.resizeMode) } : undefined;
}
function showOriginalSize(original: NonNullable<Awaited<ReturnType<typeof originalSize>>>): Promise<void> {
    if (original.reflow) acceptNativeSizeChoice(original.size);
    _nextLayoutSizing = shownAtOriginalSize(original.layoutId, original.size);
    return render({ layoutId: _layoutId, minimized: _minimized });
}
async function restoreOriginalSize(): Promise<void> {
    const original = await originalSize();
    if (original) await showOriginalSize(original);
}
async function toggleResizeTarget(): Promise<void> {
    const original = await originalSize();
    if (!original) return;
    const previous = _previousToggle?.layoutId === original.layoutId ? _previousToggle.size : undefined;
    const toggle = toggleOriginalSize({ width: window.innerWidth, height: window.innerHeight }, original.size, previous);
    _previousToggle = toggle.previous && { layoutId: original.layoutId, size: toggle.previous };
    if (toggle.target === 'original') return showOriginalSize(original);
    const size = toggle.previous!;
    acceptNativeSizeChoice(size);
    _nextLayoutSizing = { layoutId: original.layoutId, viewport: size, scale: original.reflow ? 1 : size.width / original.natural.width, once: true };
    await render({ layoutId: _layoutId, minimized: _minimized });
}

function switchMinimized() {
    _minimizedSwitchedAt = Date.now();
    _minimized = !_minimized;
    const hoverArea = document.getElementById('entropia-flow-client-hover-area');
    hoverArea?.classList.toggle('entropia-flow-client-minimized', _minimized);
    if (_minimized) hoverArea?.classList.remove('entropia-flow-client-expanded', 'entropia-flow-client-close-visible');
    if (minimizeButton) { minimizeButton.title = _minimized ? 'Restore' : 'Minimize'; minimizeButton.setAttribute('aria-label', minimizeButton.title); }
    storeWindowData();
    render({ layoutId: _layoutId, minimized: _minimized });
}

let cloneSwitchPolling = false;
async function pollCloneSwitch(): Promise<void> {
    if (cloneSwitchPolling) return;
    cloneSwitchPolling = true;
    const key = overlayCloneSwitchKey(Number(NL_PID));
    try {
        let raw: string;
        try { raw = await Neutralino.storage.getData(key); } catch { return; }
        if (!raw) return;
        const request = JSON.parse(raw) as { sourceId: string; id: string; requestId: string; deadline: number };
        if (typeof request.sourceId !== 'string' || typeof request.id !== 'string' || !/^[a-f0-9-]{36}$/.test(request.requestId)) {
            await Neutralino.storage.setData(key, null!); return;
        }
        const decision = decideOverlayCloneSwitch(request, _layoutId, !!_lastData.layouts[request.id]);
        if (decision === 'pending' && Date.now() < request.deadline) return;
        await Neutralino.storage.setData(key, null!);
        if (decision === 'select') {
            await selectLayout(request.id);
            await Neutralino.storage.setData(editorOpenResultKey(request.requestId), JSON.stringify({ ok: true }));
        } else {
            const error = decision === 'changed' ? 'The associated overlay changed layouts before the copy was selected.' : 'The copy did not become available in the associated overlay.';
            await Neutralino.storage.setData(editorOpenResultKey(request.requestId), JSON.stringify({ error }));
        }
    } catch (error) { console.error('Could not process clone selection', error); }
    finally { cloneSwitchPolling = false; }
}

let overlayFocusPolling = false;
async function pollOverlayFocus(): Promise<void> {
    if (overlayFocusPolling) return;
    overlayFocusPolling = true;
    const key = overlayFocusKey(Number(NL_PID));
    try {
        let raw: string;
        try { raw = await Neutralino.storage.getData(key); } catch { return; }
        if (!raw) return;
        const request = JSON.parse(raw) as { id: string; requestId: string };
        await Neutralino.storage.setData(key, null!);
        if (typeof request.id !== 'string' || !/^[a-f0-9-]{36}$/.test(request.requestId)) return;
        try {
            if (_layoutId !== request.id) throw new Error('The overlay changed layouts before it could be focused.');
            await Neutralino.window.show(); await Neutralino.window.focus();
            await Neutralino.storage.setData(editorOpenResultKey(request.requestId), JSON.stringify({ ok: true }));
        } catch (error) {
            await Neutralino.storage.setData(editorOpenResultKey(request.requestId), JSON.stringify({ error: error instanceof Error ? error.message : 'Could not focus the overlay.' }));
        }
    } catch (error) { console.error('Could not process overlay focus', error); }
    finally { overlayFocusPolling = false; }
}
window.addEventListener('focus', () => { void sendMessageToMain('overlay-focused', { pid: Number(NL_PID) }).catch(() => {}); });
window.addEventListener('beforeunload', () => { _miningView.dispose(); _skillScannerUi.dispose(); stopGenericVoice(); conversationController.dispose(); });


document.addEventListener("DOMContentLoaded", async function () {
    _setupButtons();
    stopBackgroundFavoritesWatch = watchBackgroundFavorites(favorites => {
        backgroundFavorites = favorites;
        updateBackgroundControlVisibility(backgroundButton, favorites);
    }, error => console.error('Could not load background favorites', error));
    window.addEventListener('beforeunload', () => stopBackgroundFavoritesWatch?.(), { once: true });
    const cloneSwitchTimer = setInterval(() => { void pollCloneSwitch(); void pollOverlayFocus(); void synchronizeOverlayRole(); }, 250);
    window.addEventListener('beforeunload', () => clearInterval(cloneSwitchTimer), { once: true });
    
    await storeWindowData();

    if (_availability.waiting) await renderWaiting();

});

export {
    restoreOriginalSize,
    toggleResizeTarget,
    overlayResizeKind,
    closeOverlay,
    saveOverlayPosition,
    completeEmptyOverlayInitialization,
    showSpareOverlay,
    standaloneAccountChanged,
    updateLiveStatus,
    currentCaptureIdentity,
    currentOverlayVariables,
    setStandaloneMenu,
    streamChanged,
    settingsChanged,
    setInitData,
    ocrResult
}
