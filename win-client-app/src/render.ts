import { layoutVersionDiff } from '../../chrome-extension/src/stream/layoutVersionDiff';
import { readClientSettings } from './clientSettings';
import { BACKGROUNDS_LAYOUT_ID, mountBackgroundsLayout } from './backgroundsLayout';
import { watchBackgroundFavorites } from './backgroundFavorites';
import { sendHunterItemAction } from './hunterItemActionBridge';
import { saveRefinedMarkup } from './refinedMarkupBridge';
import { LatestRenderQueue, StreamAvailability, waitingPresentation } from './streamAvailability';
import { buildClientTheme, paletteNotice, styleClientLayout, watchClientDesignTheme } from './clientDesignTheme';
import type { DesignState } from './overlayDesignSystems';
import { render as clientRender, applyDelta, loadBackground } from "clientStream";
import { liveStatusData } from './accountRefreshCountdown';
import type { StandaloneAccountStatus } from '../../chrome-extension/src/stream/accountRefreshCountdown';
import { StreamRenderSingle } from "../resources/stream/stream/data";
import { SettingsData } from "./data";
import { StreamRenderObject } from "../resources/stream/stream/data";
import { sendMessageToMain } from "./messages";
import { setContentSize, selectionScreenSize, getUserContentSize, restoreUserContentSize, isProgrammaticResize, isNativeUserResize, acceptNativeSizeChoice, keepWindowOnScreen } from "./position";
import { copyTextToClipboard, interpolate } from "./utils";
import { STORE_WINDOW } from "./const";
import { WindowData } from "./windows";
import { MENU_LAYOUT_ID, SKILL_SCANNER_LAYOUT_ID, MENU_HTML_TEMPLATE, MENU_CSS_TEMPLATE, buildMenuData, MenuState, resolveAvailableLayout, resolveChooserLayout, shouldPrepareChooserSelection, replaceRemoteLayouts, canRefreshMenu, resolveManagementAction, resolveDesignAction, runManagementAction, resizeMenuViewport, startManagementSession } from "./menuLayout";
import { Mouse } from "./mouse";
import { setupWindowHoverControls, sizeIndicatorText, setMacResizeMode, setMacOriginalSize } from "./windowHoverControls";
import { setupWindowBackgroundControls, updateBackgroundControlVisibility } from "./windowBackgroundControls";
import { nextBackgroundType, overlayDataForLayout } from "./windowBackgroundState";
import { recordLayoutTiming } from './layoutTiming';
import { ConversationOpenHandshake, editorOpenResultKey, openEditorForSelection, requestEditorOpen } from './editorOpen';
import { decideOverlayCloneSwitch, overlayCloneSwitchKey, overlayFocusKey } from './overviewClone';
import { closeEditorWindow, createOverlayTitleUpdater } from './clientPlatform';
import { OverlayWrites, overlayClosedKey, overlayIdentity, restoreOverlayGeometry, MINIMIZED_OVERLAY_SIZE, type OverlayGeometry } from './overlayLifecycle';
import { focusOverviewFromToolbar, openCurrentOverview, overviewControlState, overviewOpenMessage, setupLayoutChooserControl } from './overviewControl';
import { createLayoutManagementActions, handlesLayoutManagementAction, type LayoutManagementAction } from './layoutManagementActions';
import { receiveStreamSnapshot, stripDirectSnapshotMetadata } from './windowDataPublisher';
import { requestOverlayGeometry, requestOverlayInstance, requestRoleSwitch, requestConversationTarget } from './overlayInstanceBridge';
import { SkillScannerUi } from './skillScannerUi';
import { WindowsSkillScannerBackend } from './skillScannerBackend';
import { ConversationController } from './conversationController';
import { mountPromoteLayoutSource } from './promoteLayoutSource';

/// Menu ///

let _menuState: MenuState = { activeRole: 'all', searchQuery: '' }
let _selectedChooserId = '';
let _chooserFallbackReported = false;
function isChooserLayout(id: string): boolean { return id === MENU_LAYOUT_ID || !!_lastData.layouts[id]?.builtinDataSources?.includes('layoutChooser'); }
function chooserId(): string { return resolveChooserLayout(_selectedChooserId, _lastData.layouts).id; }
export function setChooserLayout(id?: string): void { _selectedChooserId = id || ''; if (_layoutId === MENU_LAYOUT_ID && _selectedChooserId && isChooserLayout(_selectedChooserId)) { _layoutId = _selectedChooserId; _freshChooser = true; void render({ layoutId: _layoutId, minimized: _minimized }); } }

let _overlayRole = 'all';
let _roleSyncBusy = false;
let _roleFailureReported = false;
const ROLE_KEY = 'overlay-active-role';
async function synchronizeOverlayRole(): Promise<void> {
    if (_roleSyncBusy) return;
    _roleSyncBusy = true;
    try {
        let role = 'all';
        try { role = await Neutralino.storage.getData(ROLE_KEY) || 'all'; } catch { /* First run. */ }
        if (isChooserLayout(_layoutId)) {
            if (_menuState.activeRole !== role) { _menuState.activeRole = role; _overlayRole = role; _reRenderMenu(); }
            return;
        }
        _roleFailureReported = false;
    } catch (error) {
        console.error('Could not switch overlay role', error);
        if (!_roleFailureReported) { _roleFailureReported = true; void Neutralino.os.showMessageBox('Could not switch overlay role', 'An overlay role could not be updated.'); }
    } finally { _roleSyncBusy = false; }
}

let _standaloneMenu = false
let _manageTrash: Record<string, { name: string }> = {};
let _manageNotice = '';
let _manageTimer: ReturnType<typeof setInterval> | undefined;
let _manageLoading = false;
let _manageReady: Promise<void> = Promise.resolve();
let _manageGeneration = 0;
let _editorOpening = false;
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
    openDiff: async id => {
        const stream = await (await managementStorage()).loadStream();
        const target = stream.layouts[id];
        if (!target || target.readonly) throw new Error('Select an editable layout to compare.');
        const data = layoutVersionDiff(target, stream.layoutEditing?.[id], undefined, undefined);
        const first = data.versions.find(version => version.first)?.id ?? '';
        const second = data.versions.find(version => version.second)?.id ?? '';
        await requestEditorOpen(id, crypto.randomUUID(), {
            send: (layoutId, requestId) => sendMessageToMain('open-layout-diff', { id: layoutId, requestId, first, second }),
            read: key => Neutralino.storage.getData(key), remove: key => Neutralino.storage.setData(key, null!),
            sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
        });
    },
    openDefinition: id => requestEditorOpen(id, crypto.randomUUID(), {
        send: (layoutId, requestId) => sendMessageToMain('edit-layout', { id: layoutId, requestId, originPid: overlayOriginPid }),
        read: key => Neutralino.storage.getData(key), remove: key => Neutralino.storage.setData(key, null!),
        sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    }),
});

let pendingOverlayOpen: { request: string; state: Record<string, string>; conversationTarget?: string } | undefined;
let actionLayout = '';
const layoutActions = createLayoutManagementActions({
    send: (type, payload) => sendMessageToMain(type, payload),
    read: key => Neutralino.storage.getData(key),
    write: (key, value) => Neutralino.storage.setData(key, value),
    remove: key => Neutralino.storage.setData(key, null!),
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    uuid: () => crypto.randomUUID(),
    loadLayout: async id => (await (await managementStorage()).loadStream()).layouts[id],
    exportLayout: async id => (await managementStorage()).exportLayout(id),
    download: async (name, json) => { const url = URL.createObjectURL(new Blob([json], { type: 'application/json' })); const link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); },
    copy: value => Neutralino.clipboard.writeText(value),
    close: () => closeOverlay(true),
    getState: key => overlayDataForLayout(_lastData.layoutData, _overlayId, _layoutId)?.[key],
    setState: (key, value) => sendMessageToMain('change-state', { overlayId: _overlayId, layoutId: _layoutId, key, value }, 'chrome-extension'),
    isActive: () => _layoutId === actionLayout,
    setBusy: busy => { if (busy) actionLayout = _layoutId; if (_layoutId === actionLayout) changeState('layoutActionBusy', busy ? '1' : ''); },
});
async function dispatchStreamAction(action: LayoutManagementAction): Promise<any> {
    if (!handlesLayoutManagementAction(action.type)) return sendHunterItemAction(action);
    await layoutActions.execute(action, overlayOriginPid);
}
async function initializeOverlayContext(initData: WindowData): Promise<void> {
    overlayOriginPid = initData.originPid;
    if (!initData.initialState) return;
    const target = initData.initialState.conversationTarget;
    initialConversationLayoutId = target ? initData.layoutId : '';
    if (initData.openRequest) {
        pendingOverlayOpen = { request: initData.openRequest, state: initData.initialState, conversationTarget: target };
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
async function refreshManagement() {
    if (!_menuState.managing || _manageLoading) return;
    const generation = _manageGeneration;
    _manageLoading = true;
    try {
        const storage = await managementStorage();
        const [stream, notice] = await Promise.all([storage.loadStream(), storage.loadLayoutManagerNotice()]);
        if (!_menuState.managing || generation !== _manageGeneration) return;
        const trash = stream.trashLayouts ?? {};
        if (JSON.stringify(trash) !== JSON.stringify(_manageTrash) || notice !== _manageNotice) {
            _manageTrash = trash; _manageNotice = notice;
            if (isChooserLayout(_layoutId)) _reRenderMenu();
        }
    } catch (error) {
        if (_menuState.managing && generation === _manageGeneration) showManagementError(error);
    } finally { _manageLoading = false; }
}
function showManagementError(error: unknown) {
    const detail = typeof error === 'object' && error !== null && typeof (error as { message?: unknown }).message === 'string'
        ? (error as { message: string }).message : String(error);
    const message = `Error: ${detail}`;
    if (_manageNotice === message) return;
    _manageNotice = message;
    if (isChooserLayout(_layoutId) && _menuState.managing) _reRenderMenu();
}
function setManaging(value: boolean, refresh = true) {
    _menuState.managing = value;
    _menuState.trashing = false;
    ++_manageGeneration;
    if (_manageTimer) clearInterval(_manageTimer);
    _manageTimer = undefined;
    _manageNotice = '';
    if (value) {
        const generation = _manageGeneration;
        _manageReady = _manageReady.catch(() => {}).then(() => startManagementSession(
            async () => { await (await managementStorage()).setLayoutManagerNotice(''); },
            () => { if (_menuState.managing && generation === _manageGeneration) { void refreshManagement(); _manageTimer = setInterval(() => { void refreshManagement(); }, 1000); } },
        )).catch(error => { if (_menuState.managing && generation === _manageGeneration) showManagementError(error); });
    }
    if (refresh) _reRenderMenu();
}
async function managementCommand(type: string, payload: unknown, destination = 'chrome-extension') {
    try {
        await _manageReady;
        const storage = await managementStorage();
        await storage.setLayoutManagerNotice('');
        _manageNotice = '';
        if (isChooserLayout(_layoutId) && _menuState.managing) _reRenderMenu();
        await sendMessageToMain(type, payload, destination);
    } catch (error) { showManagementError(error); }
}
async function openManagedEditor(id: string) {
    if (_editorOpening) return;
    _editorOpening = true;
    const generation = _manageGeneration;
    const isCurrent = () => _menuState.managing === true && isChooserLayout(_layoutId) && _manageGeneration === generation;
    let failure: unknown;
    try {
        const storage = await managementStorage();
        await storage.setLayoutManagerNotice('');
        _manageNotice = '';
        await openEditorForSelection(id, {
            open: layoutId => requestEditorOpen(layoutId, crypto.randomUUID(), {
                send: (layoutId, requestId) => sendMessageToMain('edit-layout', { id: layoutId, requestId, originPid: Number(NL_PID) }, 'entropia-flow-client'),
                read: key => Neutralino.storage.getData(key),
                remove: key => Neutralino.storage.setData(key, null!),
                sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
            }),
            isCurrent,
            select: layoutId => {
                if (!_lastData.layouts[layoutId]) { failure = new Error('The layout is no longer available'); return; }
                setManaging(false, false); selectLayout(layoutId);
            },
            error: error => { failure = error; },
        });
        if (failure && isCurrent()) {
            const detail = typeof failure === 'object' && failure !== null && typeof (failure as { message?: unknown }).message === 'string'
                ? (failure as { message: string }).message : String(failure);
            const message = `Error: ${detail}`;
            await storage.setLayoutManagerNotice(message).catch(() => {});
            showManagementError(failure);
        }
    } catch (error) { if (isCurrent()) showManagementError(error); }
    finally { _editorOpening = false; }
}
async function importManagedLayout() {
    try {
        const paths = await Neutralino.os.showOpenDialog('Import layout', { filters: [{ name: 'JSON', extensions: ['json'] }] });
        if (!paths.length) return;
        const content = await Neutralino.filesystem.readFile(paths[0]);
        await managementCommand('import-layout', { id: crypto.randomUUID(), content });
    } catch (error) { showManagementError(error); }
}
async function exportManagedLayout(id: string) {
    try {
        const content = await (await managementStorage()).exportLayout(id);
        const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
        const link = document.createElement('a'); link.href = url;
        link.download = `${(_lastData.layouts[id]?.name ?? 'layout').replace(/[^a-z0-9_-]+/gi, '-')}.json`;
        link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { showManagementError(error); }
}
let _designNotice = '';
function isDesignManagerLayout(id: string): boolean {
    return _standaloneMenu && !!_lastData.layouts[id]?.htmlTemplate?.includes('data-design-manager-layout');
}
let _designTimer: ReturnType<typeof setInterval> | undefined;
let _designManager: Promise<import('./overlayDesignSystems').OverlayDesignSystems> | undefined;
function designManager() {
    return _designManager ??= Promise.all([import('./standaloneStorage'), import('./overlayDesignSystems')]).then(([{ StandaloneStorage }, { OverlayDesignSystems }]) => {
        const native = { getData: (key: string) => Neutralino.storage.getData(key), setData: (key: string, value: string | null) => Neutralino.storage.setData(key, value as string), getKeys: () => Neutralino.storage.getKeys() };
        return new OverlayDesignSystems(new StandaloneStorage(native, 'design-systems'));
    });
}
function showDesignError(error: unknown) {
    const message = `Error: ${error instanceof Error ? error.message : String(error)}`;
    if (_designNotice === message) return;
    _designNotice = message;
    if (isDesignManagerLayout(_layoutId)) _reRenderMenu();
}
async function refreshDesignNotice() {
    if (!_menuState.designing) return;
    try {
        const notice = await (await designManager()).notice();
        if (_menuState.designing && notice !== _designNotice) { _designNotice = notice; if (isDesignManagerLayout(_layoutId)) _reRenderMenu(); }
    } catch (error) { if (_menuState.designing) showDesignError(error); }
}
function setDesigning(value: boolean) {
    _menuState.designing = value;
    if (_designTimer) clearInterval(_designTimer);
    _designTimer = undefined;
    if (value) { void refreshDesignNotice(); _designTimer = setInterval(() => { void refreshDesignNotice(); }, 1000); }
}
async function designCommand(type: string, payload: unknown, destination = 'chrome-extension') {
    try {
        await (await designManager()).setNotice(''); _designNotice = '';
        await sendMessageToMain(type, payload, destination);
    } catch (error) { showDesignError(error); }
}
async function importDesignSystem() {
    try {
        const paths = await Neutralino.os.showOpenDialog('Import design system', { filters: [{ name: 'JSON', extensions: ['json'] }] });
        if (!paths.length) return;
        const content = await Neutralino.filesystem.readFile(paths[0]);
        await designCommand('import-design-system', { id: crypto.randomUUID(), content });
    } catch (error) { showDesignError(error); }
}
async function exportDesignSystem(id: string) {
    try {
        const content = await (await designManager()).export(id);
        const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
        const link = document.createElement('a'); link.href = url;
        link.download = `${(_clientTheme?.systems[id]?.name ?? 'design-system').replace(/[^a-z0-9_-]+/gi, '-')}.json`;
        link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { showDesignError(error); }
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
    if (isChooserLayout(_layoutId) && _lastData.layoutData) _reRenderMenu();
}
window.addEventListener('beforeunload', () => { _stopThemeWatch?.(); if (_manageTimer) clearInterval(_manageTimer); if (_designTimer) clearInterval(_designTimer); });

/// Render ///

const PREFIX_LAYOUT_ID = 'entropiaflow.client.';
const WAITING_LAYOUT_ID = PREFIX_LAYOUT_ID + 'waiting';
const OCR_LAYOUT_ID = PREFIX_LAYOUT_ID + 'ocr';

interface StreamWindowLayout {
    name: string;
    author?: string;
    description?: string;
    htmlTemplate?: string;
    cssTemplate?: string;
    action?: () => void;
    backgroundType?: number;
    roles?: string[];
    readonly?: boolean;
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

let _menuListeners: (() => void)[] = [];
let _focusedMenuInput: HTMLInputElement | undefined;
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
        [MENU_LAYOUT_ID]: {
            name: 'Entropia Flow Menu',
            htmlTemplate: MENU_HTML_TEMPLATE,
            cssTemplate: MENU_CSS_TEMPLATE,
            action: () => {
                const container = document.querySelector('.menu-container') as HTMLElement
                if (!container) return

                for (const remove of _menuListeners) remove();
                _menuListeners = [];
                const listen = (target: Element | null, type: string, handler: (event: any) => void) => {
                    if (!target) return;
                    target.addEventListener(type, handler);
                    _menuListeners.push(() => target.removeEventListener(type, handler));
                };

                // Prevent pointerdown from bubbling to the hover-area drag region.
                // --neu-non-draggable-region CSS is not implemented in this Neutralino
                // version, so we must stop propagation explicitly.
                listen(container, 'pointerdown', (e) => e.stopPropagation())

                listen(container.querySelector('[data-manage-layouts]'), 'click', event => { event.stopPropagation(); setManaging(true); });
                listen(container.querySelector('[data-trash-layouts]'), 'click', event => { event.stopPropagation(); _menuState.trashing = true; _menuState.manageSearch = ''; _reRenderMenu(); });
                listen(container.querySelector('[data-back-trash]'), 'click', event => { event.stopPropagation(); _menuState.trashing = false; _menuState.manageSearch = ''; _reRenderMenu(); });
                listen(container.querySelector('[data-back-layouts]'), 'click', event => { event.stopPropagation(); setManaging(false); });
                listen(container.querySelector('[data-create-layout]'), 'click', event => { event.stopPropagation(); void managementCommand('create-layout-editor', {}, 'entropia-flow-client'); });
                listen(container.querySelector('[data-import-layout]'), 'click', event => { event.stopPropagation(); void importManagedLayout(); });
                listen(container.querySelector('[data-design-create]'), 'click', event => { event.stopPropagation(); void designCommand('create-design-system-editor', {}, 'entropia-flow-client'); });
                listen(container.querySelector('[data-design-import]'), 'click', event => { event.stopPropagation(); void importDesignSystem(); });
                const searchInput = container.querySelector('.menu-search') as HTMLInputElement
                listen(searchInput, 'input', () => {
                    if (_menuState.designing) _menuState.designSearch = searchInput.value
                    else if (_menuState.managing) _menuState.manageSearch = searchInput.value
                    else _menuState.searchQuery = searchInput.value
                    _reRenderMenu()
                })

                listen(container.querySelector('.menu-roles'), 'click', (e) => {
                    const btn = (e.target as HTMLElement).closest('[data-role]') as HTMLElement
                    if (!btn) return
                    e.stopPropagation()
                    const role = btn.dataset.role!;
                    void requestRoleSwitch(role, Number(NL_PID)).then(async () => {
                        _menuState.activeRole = role; _overlayRole = role;
                        await overlayWrites.save(); _reRenderMenu();
                    }).catch(error => Neutralino.os.showMessageBox('Could not switch role', String(error)));
                })

                listen(container.querySelector('.manage-body:not(.design-body)'), 'click', event => {
                    const button = (event.target as HTMLElement).closest('button') as HTMLButtonElement | null;
                    if (!button) return;
                    event.stopPropagation();
                    if (button.dataset.agent) {
                        const id = button.dataset.agent;
                        void managementCommand(overviewOpenMessage(!!_lastData.layouts[id]?.readonly), { id }, 'entropia-flow-client');
                        return;
                    }
                    const action = resolveManagementAction(button.dataset, _lastData.layouts);
                    if (!action) return;
                    if (action.type === 'edit-layout') { void openManagedEditor(action.payload.id as string); return; }
                    runManagementAction(action, {
                        select: id => { setManaging(false, false); selectLayout(id); },
                        export: id => { void exportManagedLayout(id); },
                        command: (type, payload, destination) => { void managementCommand(type, payload, destination); },
                    });
                });

                listen(container.querySelector('.design-body'), 'click', event => {
                    const button = (event.target as HTMLElement).closest('button') as HTMLButtonElement | null;
                    if (!button) return;
                    event.stopPropagation();
                    const action = resolveDesignAction(button.dataset, _clientTheme?.systems ?? {});
                    if (!action) return;
                    if (action.type === 'export-design-system') void exportDesignSystem(action.payload.id as string);
                    else void designCommand(action.type, action.payload, action.destination);
                });

                const grid = container.querySelector('.menu-grid')
                const descEl = container.querySelector('.menu-description') as HTMLElement

                listen(grid, 'click', (e) => {
                    const favBtn = (e.target as HTMLElement).closest('[data-fav]') as HTMLElement
                    if (favBtn) {
                        e.stopPropagation()
                        sendMessageToMain('toggle-favorite', { role: _menuState.activeRole, layoutId: favBtn.dataset.fav }, 'chrome-extension')
                        return
                    }
                    const item = (e.target as HTMLElement).closest('[data-layout]') as HTMLElement
                    if (item) { e.stopPropagation(); selectLayout(item.dataset.layout!) }
                })

                listen(grid, 'mouseover', (e) => {
                    const item = (e.target as HTMLElement).closest('[data-layout]') as HTMLElement
                    if (item && descEl) descEl.textContent = item.dataset.description || ''
                })
                listen(grid, 'mouseleave', () => {
                    if (descEl) descEl.textContent = ''
                })

                // Focus only when this input is first shown, and never override user focus.
                if (searchInput && searchInput !== _focusedMenuInput) {
                    _focusedMenuInput = searchInput;
                    setTimeout(() => {
                        if (searchInput.isConnected && document.activeElement === document.body) searchInput.focus();
                    }, 50);
                }
            }
        },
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
                        background: rgba(0,0,0,.85); color: white; font-size: 12px;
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
        if (_availability.waiting || isChooserLayout(_layoutId)) return;
        setManaging(false, false);
        void readClientSettings().then(settings => {
            _selectedChooserId = settings.chooserLayoutId || '';
            if (_selectedChooserId && !isChooserLayout(_selectedChooserId)) void Neutralino.os.showMessageBox('Chooser unavailable', 'Using the built-in chooser.');
            return selectLayout(chooserId());
        }).catch(error => Neutralino.os.showMessageBox('Could not open chooser', String(error)));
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
        overviewOpening = true;
        updateOverviewControl();
        void openCurrentOverview(id, layoutId => requestEditorOpen(layoutId, crypto.randomUUID(), {
            send: (layout, requestId) => sendMessageToMain(overviewOpenMessage(readonly), { id: layout, requestId, originPid: Number(NL_PID) }, 'entropia-flow-client'),
            read: key => Neutralino.storage.getData(key),
            remove: key => Neutralino.storage.setData(key, null!),
            sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
        }), error => {
            const detail = error instanceof Error ? error.message : String(error);
            const view = readonly ? 'Definition' : 'chat';
            void Neutralino.os.showMessageBox(`Layout ${view}`, `Could not open the layout ${view}: ${detail}`).catch(console.error);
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
                .catch(error => { _desiredBackgrounds.delete(layoutId); void Neutralino.os.showMessageBox('Layout action failed', String(error)); });
        }
    });

    closeButton?.addEventListener('click', (e) => {
        e.stopPropagation();
        void closeOverlay(true).catch(error => console.error('Could not close overlay', error));
    });

    setupWindowHoverControls(hoverArea, minimizeButton);
}

function _reRenderMenu() {
    if (_availability.waiting) return;
    _lastActionLayoutId = undefined
    render({ layoutId: isChooserLayout(_layoutId) || isDesignManagerLayout(_layoutId) ? _layoutId : chooserId(), minimized: _minimized })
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

    if (isChooserLayout(_layoutId) || isDesignManagerLayout(_layoutId)) {
        _lastActionLayoutId = undefined  // allow action to re-run after re-render
    }
}

function nextLayout() {
    const index = _layoutIdList.indexOf(_layoutId);
    if (index === -1) return;
    const nextIndex = (index + 1) % _layoutIdList.length;
    const nextLayoutId = _layoutIdList[nextIndex];
    const transform = document.querySelector<HTMLElement>('#stream .layout-root')?.style.transform ?? '';
    const match = /^scale\(([\d.]+)\)$/.exec(transform);
    _nextLayoutSizing = { layoutId: nextLayoutId, viewport: { width: window.innerWidth, height: window.innerHeight }, scale: match ? Number(match[1]) : 1, macSelection: NL_OS === 'Darwin' };
    _layoutId = nextLayoutId;
    render({ layoutId: nextLayoutId });
}

function changeState(keyOrUpdates: string | Record<string, any>, value?: any, timing?: import('../../chrome-extension/src/stream/itemActionTiming').ItemActionTiming, localOnly = false) {
    _lastActionLayoutId = undefined;
    void sendMessageToMain('change-state', { overlayId: _overlayId, layoutId: _layoutId, key: keyOrUpdates, value, ...(timing ? { timing } : {}), ...(localOnly ? { localOnly: true } : {}) }, 'chrome-extension')
        .catch(error => { void Neutralino.os.showMessageBox('Layout action failed', String(error)); });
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
    void sendMessageToMain('dispatch', action, 'chrome-extension').catch(error => Neutralino.os.showMessageBox('Layout action failed', String(error)));
}

let _requestedLayout: string | undefined = undefined;
let _nextLayoutSizing: { layoutId: string; viewport: { width: number; height: number }; scale: number; macSelection?: boolean } | undefined;
let _lastLayoutZoom = 1;
let _restoredLayoutZoom: { layoutId: string; zoom: number; size: { width: number; height: number } } | undefined;
let _lastSelectedLayoutId: string | undefined;
let _resizeIdentity = '';
let indicatorMode: 'scale' | 'reflow' = 'scale';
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
let _openingSizeCaptured = false;
let _openingSizeCapturePending = false;
function captureMacOpeningSize(): void {
    if (NL_OS !== 'Darwin' || _openingSizeCaptured || _openingSizeCapturePending) return;
    _openingSizeCapturePending = true;
    setTimeout(() => {
        _openingSizeCapturePending = false;
        if (isProgrammaticResize() || isNativeUserResize() || _availability.waiting) { captureMacOpeningSize(); return; }
        void Neutralino.window.getSize().then(opening => {
            if (isProgrammaticResize() || isNativeUserResize()) { captureMacOpeningSize(); return; }
            if (!opening.width || !opening.height) return;
            setMacOriginalSize(window, 'opening', { width: opening.width, height: opening.height });
            _openingSizeCaptured = true;
        }).catch(error => console.warn('Could not capture opening window size', error));
    }, 350);
}
const updateOverlayTitle = createOverlayTitleUpdater(NL_OS, title => Neutralino.window.setTitle(title));
let conversationView = '';
type RenderRequest = { layoutId: string, scale?: number, minimized?: boolean };
const renderQueue = new LatestRenderQueue<RenderRequest>(async request => {
    const started = performance.now();
    try { await renderNow(request); }
    finally { if (_standaloneMenu) recordLayoutTiming('overlay.render', performance.now() - started); }
});
function render(s: RenderRequest): Promise<void> { return renderQueue.request(s); }
async function renderNow(s: RenderRequest) {
    if (_disableRender) return; // for debugging
    if (s.layoutId !== SKILL_SCANNER_LAYOUT_ID) _skillScannerUi.dispose();
    if ((s.minimized || conversationView !== s.layoutId) && !((initializingConversation || conversationOpenHandshake) && _layoutId === initialConversationLayoutId)) conversationController.dispose();
    conversationView = s.layoutId;
    const designing = isDesignManagerLayout(s.layoutId);
    if (!!_menuState.designing !== designing) setDesigning(designing);
    if (_requestedLayout !== s.layoutId) {
        _requestedLayout = s.layoutId;
        sendMessageToMain('layout-changed', { pid: NL_PID, overlayId: _overlayId, layoutId: s.layoutId });
    }

    const d = _lastData;
    let layout = d.layouts[s.layoutId];
    try { await updateOverlayTitle(layout?.name); } catch (error) { console.warn('Could not update overlay window title', error); }
    if ((designing || isChooserLayout(s.layoutId)) && layout) layout = { ...layout, action: d.layouts[MENU_LAYOUT_ID].action };
    const instanceData = overlayDataForLayout(d.layoutData, _overlayId, s.layoutId);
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

    if (isChooserLayout(s.layoutId) || designing) {
        if (s.layoutId === MENU_LAYOUT_ID) layout = { ...layout, resizeMode: 'reflow' };
        d.layoutData![s.layoutId] = buildMenuData(_menuState, { ..._lastData, trashLayouts: _manageTrash, notice: _manageNotice, menuSize: s.minimized ? undefined : getUserContentSize(), designSystems: _clientTheme?.systems, designTrash: _clientTheme?.trash, selectedDesignId: _clientTheme?.selectedId, designNotice: _designNotice }, _standaloneMenu) as any;
    }
    if (NL_OS === 'Darwin') setMacResizeMode(window, !s.minimized && !!layout && (layout.resizeMode ?? 'scale') === 'scale');
    const layoutData = s.layoutId.startsWith('entropiaflow.client.') || designing || isChooserLayout(s.layoutId) ? { ...instanceData, ...d.layoutData?.[s.layoutId] } : instanceData;
    const commonData = _standaloneMenu && d.commonData ? liveStatusData(d.commonData, _liveAccount, Date.now()) : d.commonData;
    const single: StreamRenderSingle & { viewId: string } = {
        viewId: s.layoutId,
        data: layoutData ? {
            ...commonData,
            ...layoutData,
            img: {
                ...commonData?.img as object,
                ...layoutData.img as object
            }
        } : commonData!,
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
    const savedUserSize = s.minimized ? undefined : getUserContentSize();
    const userSize = savedUserSize ?? (NL_OS === 'Darwin' && !s.minimized && (layout.resizeMode ?? 'scale') === 'scale' && _lastSelectedLayoutId === s.layoutId ? _previousLayoutSize : undefined);
    const timingSnapshot = d.__logTiming;
    const timingElement = document.getElementById('stream');
    const previousText = timingElement?.textContent;
    const nextSizing = !s.minimized && _nextLayoutSizing?.layoutId === s.layoutId ? _nextLayoutSizing : undefined;
    const macBounds = NL_OS === 'Darwin' && !s.minimized && (nextSizing?.macSelection || ((layout.resizeMode ?? 'scale') === 'scale' && userSize)) ? await selectionScreenSize() : undefined;
    const selectionBounds = nextSizing?.macSelection ? macBounds ?? null : undefined;
    document.documentElement.dataset.clientTimingMode = _standaloneMenu ? 'standalone' : 'connected';
    let size = await clientRender(single, dispatchOnClick, scale, s.minimized ? { width: MINIMIZED_OVERLAY_SIZE, height: MINIMIZED_OVERLAY_SIZE } : { width: 100, height: 50 }, saveRefinedMarkup, userSize, _previousLayoutSize, nextSizing, NL_OS === 'Darwin' ? _previousResizeRequest : undefined, NL_OS === 'Darwin', selectionBounds, NL_OS === 'Darwin' && !s.minimized && _lastSelectedLayoutId === s.layoutId ? _lastLayoutZoom : undefined, dispatchStreamAction, NL_OS === 'Darwin' && isNativeUserResize(), macBounds);
    if (size && !s.minimized && s.layoutId === BACKGROUNDS_LAYOUT_ID) {
        const container = document.querySelector<HTMLElement>('[data-background-browser]');
        if (container && !container.querySelector('.background-grid')) mountBackgroundsLayout(container, _lastData.layouts, loadBackground);
    }
    if (size && !s.minimized) {
        const definition = document.querySelector<HTMLElement>('.definition');
        if (definition) mountPromoteLayoutSource(definition, { layouts: _lastData.layouts, exportLayout: async id => (await managementStorage()).exportLayout(id) });
        const root = document.querySelector<HTMLElement>('[data-layout-conversation]');
        if (root) { conversationController.mount(root, typeof instanceData?.conversationTarget === 'string' ? instanceData.conversationTarget : ''); initializingConversation = false; }
        else if ((!initializingConversation && !conversationOpenHandshake) || _layoutId !== initialConversationLayoutId) conversationController.dispose();
    }
    if (size && pendingOverlayOpen && !pendingOverlayOpen.conversationTarget && s.layoutId === _layoutId && layoutData && Object.entries(pendingOverlayOpen.state).every(([key, value]) => layoutData[key] === value)) {
        const request = pendingOverlayOpen.request; pendingOverlayOpen = undefined;
        void Neutralino.storage.setData(editorOpenResultKey(request), JSON.stringify({ ok: true }));
    }
    if (NL_OS === 'Darwin' && !s.minimized && (layout.resizeMode ?? 'scale') === 'scale') {
        const root = document.querySelector<HTMLElement>('#stream .layout-root');
        if (root) setMacOriginalSize(window, 'natural', { width: root.offsetWidth, height: root.offsetHeight });
    }
    if (NL_OS === 'Darwin' && isChooserLayout(s.layoutId) && !s.minimized && isNativeUserResize()) {
        resizeMenuViewport(document, { width: window.innerWidth, height: window.innerHeight });
    }
    if (NL_OS === 'Darwin' && !s.minimized) {
        const currentSize = getUserContentSize();
        if (currentSize?.width !== savedUserSize?.width || currentSize?.height !== savedUserSize?.height) {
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
    if (size) {
        size = await setContentSize(size, !!s.minimized, !!nextSizing || (!!userSize && !s.minimized && (layout.resizeMode ?? 'scale') === 'scale'), nextSizing?.macSelection ? actual => {
            if (_layoutId !== s.layoutId || isNativeUserResize()) return;
            acceptNativeSizeChoice(actual);
            void overlayWrites.save().catch(error => console.warn('Could not save layout size', error));
        } : undefined);
        if (!s.minimized) {
            _previousLayoutSize = { ...size };
            if (NL_OS === 'Darwin' && userSize && !isNativeUserResize() && (layout.resizeMode ?? 'scale') === 'scale') {
                if (!savedUserSize || size.width !== savedUserSize.width || size.height !== savedUserSize.height) acceptNativeSizeChoice(size);
                _previousResizeRequest = { ...size };
                if (_storeReady && (size.width !== userSize.width || size.height !== userSize.height)) void overlayWrites.save().catch(error => console.warn('Could not save layout size', error));
            } else _previousResizeRequest = userSize && { ...userSize };
        }
        if (NL_OS === 'Darwin' && nextSizing?.macSelection && _nextLayoutSizing === nextSizing) {
            _nextLayoutSizing = undefined;
            acceptNativeSizeChoice(size);
            void overlayWrites.save().catch(error => console.warn('Could not save layout size', error));
        }
        const stream = document.getElementById('stream');
        if (stream) { stream.style.width = `${size.width}px`; stream.style.height = `${size.height}px`; }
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

    const hoverArea = document.getElementById('entropia-flow-client-hover-area');
    if (hoverArea) hoverArea.classList.toggle('entropia-flow-client-minimized', !!s.minimized);
    if (minimizeButton) { minimizeButton.title = s.minimized ? 'Restore' : 'Minimize'; minimizeButton.setAttribute('aria-label', minimizeButton.title); }
    indicatorMode = layout?.resizeMode === 'reflow' ? 'reflow' : 'scale';
    if (NL_OS === 'Darwin' && !s.minimized && !isChooserLayout(s.layoutId) && s.layoutId !== WAITING_LAYOUT_ID && layout) {
        const transform = document.querySelector<HTMLElement>('#stream .layout-root')?.style.transform ?? '';
        const match = /^scale\(([\d.]+)\)$/.exec(transform);
        _lastLayoutZoom = indicatorMode === 'scale' && match ? Number(match[1]) : 1;
        _lastSelectedLayoutId = s.layoutId;
    }
    updateSizeIndicator(!s.minimized && !!size && !!d.layouts[s.layoutId] && !isChooserLayout(s.layoutId) && !_availability.waiting);
    if (!s.minimized) captureMacOpeningSize();

    const layoutDiv = document.getElementById('entropia-flow-client-layout');
    if (layoutDiv) layoutDiv.innerText = layout?.name ?? '';
    displayedLayoutId = s.layoutId;
    updateOverviewControl();

    if (s.layoutId !== OCR_LAYOUT_ID) {
        _stopScanner();
    } else {
        _restoreOcrText();
    }
    if (s.layoutId === SKILL_SCANNER_LAYOUT_ID && !s.minimized) {
        if (typeof NL_OS !== 'undefined' && NL_OS === 'Windows') _skillScannerUi.setBackend(_windowsSkillScannerBackend);
        const skillScanner = document.querySelector<HTMLElement>('[data-skill-scanner]');
        if (skillScanner) _skillScannerUi.mount(skillScanner);
    }

    if (layout?.action && s.layoutId !== _lastActionLayoutId) {
        _lastActionLayoutId = s.layoutId;
        layout.action();
    }
}
let _lastActionLayoutId: string | undefined;

/// Controller ///

//const _sLastWindowId;
let _overlayId: string = crypto.randomUUID();
const _desiredBackgrounds = new Map<string, number>();
let _layoutId = MENU_LAYOUT_ID;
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

function streamChanged(payload: any) {
    const started = performance.now();
    try {
    payload = stripDirectSnapshotMetadata(payload);
    if (payload?.kill) {
        void closeOverlay(false).catch(error => console.error('Could not close overlay', error));
        return;
    }
    _availability.onStream(payload);
    if (!payload || typeof payload !== 'object' || Object.keys(payload).length === 0) {
        void renderWaiting();
        return;
    }
    if (payload.layouts) payload = { ...payload, layouts: replaceRemoteLayouts(_lastData.layouts, payload.layouts) };
    receive(payload, true);
    if (payload.layouts && _selectedChooserId && _layoutId === _selectedChooserId && !isChooserLayout(_selectedChooserId)) _layoutId = MENU_LAYOUT_ID;
    if (_layoutId === MENU_LAYOUT_ID && _selectedChooserId && payload.layouts && !isChooserLayout(_selectedChooserId) && !_chooserFallbackReported) {
        _chooserFallbackReported = true;
        void Neutralino.os.showMessageBox('Chooser unavailable', 'The selected chooser is unavailable. Using the built-in chooser.');
    }
    if (_layoutId === MENU_LAYOUT_ID && _selectedChooserId && isChooserLayout(_selectedChooserId)) _layoutId = _selectedChooserId;
    if (payload.layouts) {
        const previous = _layoutId;
        _layoutId = resolveAvailableLayout(_layoutId, _lastData.layouts);
        if (previous !== _layoutId && _storeReady) void storeWindowData().catch(error => console.warn('Could not save fallback layout', error));
    }
    if (_availability.waiting) void renderWaiting();
    else void render({ layoutId: _layoutId, minimized: _minimized });
    } finally { if (_standaloneMenu) recordLayoutTiming('overlay.receive', performance.now() - started); }
}

let _storeIntervalId: number = 0;
let _resizeSaveTimer: ReturnType<typeof setTimeout> | undefined;
let _storeReady = false;
let _closing = false;
let _freshChooser = true;
let _openingLayout = false;
async function prepareLayoutOpening(layoutId: string): Promise<boolean> {
    const chooserPosition = await Neutralino.window.getPosition();
    const prepared = await requestOverlayGeometry<{ source: 'open' | 'remembered' | 'new'; sourceOverlayId?: string; snapshotId?: string; geometry?: OverlayGeometry }>('prepare', { layoutId, pid: Number(NL_PID), chooserPosition });
    await requestOverlayInstance('initialize-overlay', { overlayId: _overlayId, layoutId, sourceOverlayId: prepared?.sourceOverlayId, snapshotId: prepared?.snapshotId });
    const geometry = prepared?.geometry;
    if (geometry) {
        restoreUserContentSize(geometry.userSize);
        _restoredLayoutZoom = NL_OS === 'Darwin' && geometry.layoutZoom && geometry.layoutZoom > 0
            ? { layoutId, zoom: geometry.layoutZoom, size: geometry.userSize ?? { width: geometry.width, height: geometry.height } } : undefined;
        await restoreOverlayGeometry(geometry, Neutralino.window);
        await keepWindowOnScreen(false);
    }
    return !!geometry;
}
async function closeOverlay(removeSavedData: boolean, beforeExit?: () => Promise<void>): Promise<void> {
    if (_closing) return;
    _closing = true;
    _skillScannerUi.dispose();
    conversationController.dispose();
    try {
        if (removeSavedData && !_layoutId.startsWith(PREFIX_LAYOUT_ID)) {
            await overlayWrites.save();
            const geometry = JSON.parse(await Neutralino.storage.getData(interpolate(STORE_WINDOW, NL_PID))) as WindowData;
            await requestOverlayGeometry('remember', { layoutId: _layoutId, pid: Number(NL_PID), overlayId: _overlayId, geometry });
        }
        if (NL_OS !== 'Darwin') {
            await overlayWrites.close(removeSavedData);
            if (removeSavedData) await sendMessageToMain('layout-closed', { pid: Number(NL_PID), overlayId: _overlayId });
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
            if (removeSavedData) {
                await sendMessageToMain('layout-closed', { pid: Number(NL_PID), overlayId: _overlayId });
            }
        }, async command => { await Neutralino.os.execCommand(command); }, () => Neutralino.app.exit());
    } catch (error) {
        _closing = false;
        void Neutralino.os.showMessageBox('Could not close layout', String(error));
        throw error;
    }
}
async function persistWindowData() {
    const pos = await Neutralino.window.getPosition();
    const size = await Neutralino.window.getSize();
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
    if (_storeIntervalId) window.clearInterval(_storeIntervalId);
    await overlayWrites.save();
    _storeReady = true;
    _storeIntervalId = window.setInterval(() => { void overlayWrites.save(); }, 40000);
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
    if (NL_OS === 'Darwin' && isChooserLayout(_layoutId) && !_minimized && isNativeUserResize()) {
        resizeMenuViewport(document, { width: window.innerWidth, height: window.innerHeight });
    }
    if (_nextLayoutSizing && !isNativeUserResize() && (window.innerWidth !== _nextLayoutSizing.viewport.width || window.innerHeight !== _nextLayoutSizing.viewport.height)) _nextLayoutSizing = undefined;
    const indicator = document.getElementById('entropia-flow-client-size-indicator');
    if (indicator && !indicator.hidden && indicatorMode === 'reflow') updateSizeIndicator(true);
    if (indicator && !indicator.hidden && indicatorMode === 'scale' && document.getElementById('entropia-flow-client-hover-area')?.classList.contains('entropia-flow-client-resizing')) {
        void render({ layoutId: _layoutId, minimized: false });
    }
    if (!_storeReady) return;
    if (_resizeSaveTimer) clearTimeout(_resizeSaveTimer);
    _resizeSaveTimer = setTimeout(() => {
        if (isChooserLayout(_layoutId) && !_minimized && getUserContentSize()) _reRenderMenu();
        else if (!_minimized && getUserContentSize()) {
            void render({ layoutId: _layoutId, minimized: false });
        }
        void overlayWrites.save().catch(error => console.warn('Could not save window size', error));
    }, 300);
});

async function setInitData(initData: WindowData) {
    _overlayId = overlayIdentity(initData.overlayId, () => _overlayId);
    _overlayRole = initData.role || 'all';
    _requestedLayout = undefined;
    restoreUserContentSize(initData.userSize);
    const restoredSize = initData.userSize ?? { width: initData.width, height: initData.height };
    _restoredLayoutZoom = NL_OS === 'Darwin' && Number.isFinite(initData.layoutZoom) && initData.layoutZoom! > 0 && restoredSize.width > 0 && restoredSize.height > 0
        ? { layoutId: initData.layoutId, zoom: initData.layoutZoom!, size: restoredSize } : undefined;
    _layoutId = initData.layoutId;
    _freshChooser = isChooserLayout(_layoutId);
    _minimized = initData.minimized;
    await restoreOverlayGeometry(initData, Neutralino.window);
    if (!initData.overlayId && !_layoutId.startsWith(PREFIX_LAYOUT_ID)) await prepareLayoutOpening(_layoutId);
    await initializeOverlayContext(initData);
    if (_storeReady) await storeWindowData();
    if (!_availability.waiting) {
        await render({ layoutId: _layoutId, minimized: _minimized });
    }
}

async function selectLayout(layoutId: string) {
    if (_openingLayout) return;
    if (shouldPrepareChooserSelection(_freshChooser, layoutId, isChooserLayout(layoutId))) {
        _openingLayout = true;
        let restored: boolean;
        try { restored = await prepareLayoutOpening(layoutId); }
        catch (error) { await Neutralino.os.showMessageBox('Could not open layout', String(error)); return; }
        finally { _openingLayout = false; }
        _freshChooser = false;
        _nextLayoutSizing = !restored && NL_OS === 'Darwin' && layoutId !== _lastSelectedLayoutId
            ? { layoutId, viewport: { width: window.innerWidth, height: window.innerHeight }, scale: _lastLayoutZoom, macSelection: true }
            : undefined;
        _layoutId = layoutId;
        await storeWindowData();
        await render({ layoutId: _layoutId, minimized: _minimized });
        return;
    }
    _nextLayoutSizing = NL_OS === 'Darwin' && layoutId !== _lastSelectedLayoutId
        ? { layoutId, viewport: { width: window.innerWidth, height: window.innerHeight }, scale: _lastLayoutZoom, macSelection: true }
        : undefined;
    _layoutId = layoutId;
    storeWindowData();
    render({ layoutId: _layoutId, minimized: _minimized });
}

function switchMinimized() {
    _minimized = !_minimized;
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
window.addEventListener('beforeunload', () => { _skillScannerUi.dispose(); conversationController.dispose(); });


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
    closeOverlay,
    saveOverlayPosition,
    standaloneAccountChanged,
    updateLiveStatus,
    setStandaloneMenu,
    streamChanged,
    settingsChanged,
    setInitData,
    ocrResult
}
