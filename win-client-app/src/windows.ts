import { customizationLayoutChoices } from './menuLayout';
import { StandaloneStorage } from './standaloneStorage';
import { StandaloneStreamStorage } from './standaloneStreamStorage';
import { PreparedDefinitionWindow, readDefinitionSelection, preferOriginSelection, PreparedInitializationUnknown, deliverPreparedInitialization, definitionRequestExpired, definitionWindowData, withDefinitionPreview, conversationWindowData } from './editorOpen';
import { designSystemWindowOptions, designSystemWindowUrl } from './layoutWindowChrome';
import { STORE_WINDOW } from "./const";
import { SKILL_SCANNER_LAYOUT_ID } from './menuLayout';
import { sendInitMessageToWindow } from "./messages";
import { sendMessageToRelay, wakeOverlayStorage, wakePreparedOverlayStorage, sendPreparedOverlayInitialization, offerPreparedOverlayInitialization, requestPreparedDefinitionChoice, requestDirectOverlaySaves, hasReadyOverlay, currentDefinitionPreview } from "./socket";
import { interpolate } from "./utils";
import { readClientSettings, withInspectorEnabled, type ClientSettings } from "./clientSettings";
import { WindowLayoutRegistry } from './windowLayoutRegistry';
import { captureOverlayScreenshot, inspectRenderedOverlay, requestOverlayData, inspectOverlayVariables } from './overlayScreenshot';
import { openMacEditorWindow, openOverlayWindow } from './clientPlatform';
import { removeClosedOverlayRecords, ActiveOverlayRole, readAcknowledgedOverlayRecords, chooseOverlayGeometry, excludeClosed, launchRestoredOverlays, launchRestoredOverlaysWithSettings, PendingOverlayLaunches, publishRememberedOverlayGeometry, rememberedOverlayGeometryKey, requestOverlaySaves, selectRestoredWindows, SerializedOverlayCloses, snapshotRoleOverlays, selectLiveOverlaySource, switchRoleOverlays, planRoleWindowReuse, requestRoleReuse, MINIMIZED_OVERLAY_SIZE, PREPARED_DEFINITION_GEOMETRY, type OverlayGeometry, type OverlaySnapshot, type RememberedOverlayGeometry } from './overlayLifecycle';

const overlaySnapshotKey = 'overlay-session';
const rememberedOverlayOperations = new SerializedOverlayCloses();

const usedLayouts = new WindowLayoutRegistry(ids => sendMessageToRelay('used-layouts', ids), overlays => { for (const overlay of overlays) sendMessageToRelay('register-overlay', overlay); });
let _gcIntervalId: ReturnType<typeof setInterval>;
const preparedDefinitionWindow = new PreparedDefinitionWindow(2);
let preparedDefinitionStopped = false;
let coldDefinitionReports = 0;

function sendUsedLayouts() {
    usedLayouts.publish();
}

type WindowData = {
    overlayId?: string;
    role?: string;
    layoutId: string;
    minimized: boolean;
    time: number;
    x: number;
    y: number;
    width: number;
    height: number;
    userSize?: { width: number; height: number };
    layoutZoom?: number;
    initialState?: Record<string, string>;
    originPid?: number;
    openRequest?: string;
    prepared?: boolean;
    revealPrepared?: boolean;
    definitionPreview?: Record<string, unknown>;
    requestedAt?: number;
}

async function layoutChanged(pid: number, layoutId: string, overlayId?: string) {
    usedLayouts.set(pid, layoutId, overlayId);
}

function layoutClosed(pid: number) { usedLayouts.remove(pid); }
function overlayFocused(pid: number) { usedLayouts.markFocused(pid); }
function findOverlayForLayout(id: string, preferred?: number): number | undefined { return usedLayouts.find(id, preferred); }
function overlayForOrigin(pid: number, layoutId: string): string | undefined { return usedLayouts.overlayFor(pid, layoutId); }
const captureQueue = new Map<number, Promise<unknown>>();
function requestOpenOverlayData(target: { pid: number; overlayId: string }, selectedLayout: string, kind: 'screenshot' | 'html' | 'variables', names?: string[]) {
        const previous = captureQueue.get(target.pid) ?? Promise.resolve();
        const pending = previous.catch(() => {}).then(() => requestOverlayData(target, selectedLayout, kind, {
            read: async key => { try { return await Neutralino.storage.getData(key); } catch (error) { if ((error as { code?: string })?.code === 'NE_ST_NOSTKEX') return undefined; throw error; } },
            write: (key, value) => Neutralino.storage.setData(key, value as string),
        }, wakeOverlayStorage, Date.now, undefined, names));
        captureQueue.set(target.pid, pending);
        void pending.finally(() => { if (captureQueue.get(target.pid) === pending) captureQueue.delete(target.pid); }).catch(() => {});
        return pending;
}
function captureOpenOverlay(layoutId: string, overlayId?: string) {
    return captureOverlayScreenshot(layoutId, overlayId, id => usedLayouts.instances(id), NL_OS, NL_PATH, command => Neutralino.os.execCommand(command), (target, selectedLayout) => requestOpenOverlayData(target, selectedLayout, 'screenshot'));
}
function inspectOpenOverlay(layoutId: string, overlayId?: string) {
    return inspectRenderedOverlay(layoutId, overlayId, id => usedLayouts.instances(id), (target, selectedLayout) => requestOpenOverlayData(target, selectedLayout, 'html'));
}

function inspectOpenOverlayVariables(layoutId: string, overlayId: string | undefined, names: string[]) {
    return inspectOverlayVariables(layoutId, overlayId, names, id => usedLayouts.instances(id), (target, id, selected) => requestOpenOverlayData(target, id, 'variables', selected));
}

/** Select a live source or the last closed geometry before initializing a chooser. */
function prepareOverlayOpening(layoutId: string, chooserPid: number, chooserPosition: { x: number; y: number }): Promise<{ source: 'open' | 'remembered' | 'new'; sourceOverlayId?: string; snapshotId?: string; geometry?: OverlayGeometry }> {
    return rememberedOverlayOperations.run(layoutId, async () => {
        const active = await selectLiveOverlaySource({
            select: () => usedLayouts.mostRecentlyOpened(layoutId, chooserPid),
            save: async source => {
                const timedOut = await requestOverlaySaves([String(source.pid)], crypto.randomUUID(), {
                read: async key => { try { return await Neutralino.storage.getData(key); } catch { return undefined; } },
                write: (key, value) => Neutralino.storage.setData(key, value),
                remove: key => Neutralino.storage.setData(key, null!),
                now: Date.now,
                sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
                }, 4000, wakeOverlayStorage, undefined, undefined, async (pids, token) => requestDirectOverlaySaves(pids, token));
                return timedOut.length === 0;
            },
            isAlive: overlayProcessAlive,
            discard: source => { if (usedLayouts.overlayFor(source.pid, layoutId) === source.overlayId) usedLayouts.remove(source.pid); },
        });
        if (active) {
            if (usedLayouts.overlayFor(active.pid, layoutId) !== active.overlayId) throw new Error('The open overlay changed while it was being copied. Please try again.');
            const live = JSON.parse(await Neutralino.storage.getData(interpolate(STORE_WINDOW, String(active.pid)))) as WindowData;
            if (live.overlayId !== active.overlayId || live.layoutId !== layoutId) throw new Error('The open overlay changed while it was being copied. Please try again.');
            const selected = chooseOverlayGeometry(chooserPosition, live, undefined);
            if (!selected) throw new Error('The open overlay has invalid geometry. Please try again.');
            return { source: 'open', sourceOverlayId: active.overlayId, geometry: selected.geometry };
        }
        let raw: string;
        try { raw = await Neutralino.storage.getData(await rememberedOverlayGeometryKey(layoutId)); }
        catch (error) {
            if ((error as { code?: string })?.code === 'NE_ST_NOSTKEX') return { source: 'new' };
            throw error;
        }
        const remembered = JSON.parse(raw) as RememberedOverlayGeometry;
        if (!remembered || typeof remembered.snapshotId !== 'string' || !/^[a-f0-9-]{36}$/.test(remembered.snapshotId) || !remembered.geometry) throw new Error('The remembered overlay is invalid.');
        const selected = chooseOverlayGeometry(chooserPosition, undefined, remembered.geometry);
        if (!selected) throw new Error('The remembered overlay has invalid geometry.');
        return { source: 'remembered', geometry: selected.geometry, snapshotId: remembered.snapshotId };
    });
}

/** Coordinate backend and geometry persistence in close-request order. */
function rememberOverlayGeometry(layoutId: string, geometry: OverlayGeometry, commit: (snapshotId: string) => Promise<void>): Promise<void> {
    return rememberedOverlayOperations.run(layoutId, async () => {
        await publishRememberedOverlayGeometry(geometry, crypto.randomUUID(), commit,
            async record => Neutralino.storage.setData(await rememberedOverlayGeometryKey(layoutId), JSON.stringify(record)));
    });
}

async function openGameWindow(savedSettings?: ClientSettings, layoutId?: string, initialData?: WindowData, reservedLaunchId?: string) {
    const clientSettings = savedSettings ?? await readClientSettings();
    const pending = initialData ?? (layoutId ? { layoutId, minimized: false, time: Date.now(), x: 100, y: 100, width: 400, height: 250 } : undefined);
    const launchId = pending ? reservedLaunchId ?? crypto.randomUUID() : undefined;
    if (pending && launchId) _pendingWindowData.add(launchId, pending);
    const eagerDefinition = !!(pending?.overlayId && pending.initialState?.definitionFixedTarget === '1' && launchId);
    if (eagerDefinition) usedLayouts.reserveMany([{ launchId: launchId!, layoutId: pending!.layoutId, overlayId: pending!.overlayId, initialState: pending!.initialState }]);
    const options = withInspectorEnabled({
        title: 'Entropia Flow Client',
        icon: '/resources/img/appIcon.png',
        minWidth: MINIMIZED_OVERLAY_SIZE,
        minHeight: MINIMIZED_OVERLAY_SIZE,
        center: true,
        alwaysOnTop: true,
        transparent: true,
        borderless: true,
        hidden: pending?.prepared === true,
        exitProcessOnClose: true,
    } as any, clientSettings); // use any since the definition is wrong in center, x, y
    try {
        await openOverlayWindow(typeof NL_OS === 'undefined' ? '' : NL_OS, options, openMacEditorWindow,
            (url, windowOptions) => Neutralino.window.create(url, windowOptions), launchId ? `/streamView.html?launch=${encodeURIComponent(launchId)}${pending?.prepared ? '&prepared=1' : ''}` : undefined);
    } catch (error) {
        if (launchId) _pendingWindowData.discard(launchId);
        if (eagerDefinition && launchId && usedLayouts.cancelReservation(launchId) && pending?.overlayId && !usedLayouts.hasOverlay(pending.overlayId)) sendMessageToRelay('unregister-overlay', { overlayId: pending.overlayId });
        throw error;
    }
}

/** Lease the ready hidden overlay for an independent comparison when available. */
async function openLayoutDiffWindow(data: WindowData): Promise<void> {
    const pid = typeof NL_OS !== 'undefined' && NL_OS === 'Darwin' ? preparedDefinitionWindow.take(hasReadyOverlay) : undefined;
    if (pid !== undefined) {
        const reservation = crypto.randomUUID();
        const preparedData = { ...data, revealPrepared: true };
        usedLayouts.reserveMany([{ launchId: reservation, layoutId: data.layoutId, overlayId: data.overlayId, initialState: data.initialState }]);
        try {
            await sendInitMessageToWindow(pid, preparedData);
            sendPreparedOverlayInitialization(pid, preparedData);
            wakePreparedOverlayStorage(pid);
            usedLayouts.restore(pid, preparedData, reservation);
            setTimeout(() => { void prepareDefinitionWindow(); }, 1000);
            return;
        } catch (error) {
            if (usedLayouts.cancelReservation(reservation) && data.overlayId && !usedLayouts.hasOverlay(data.overlayId)) sendMessageToRelay('unregister-overlay', { overlayId: data.overlayId });
            console.warn('Could not assign prepared comparison window', error);
            setTimeout(() => { void prepareDefinitionWindow(); }, 1000);
        }
    }
    await openGameWindow(undefined, undefined, data);
}

async function openLayoutEditorWindow(id: string, requestId?: string, originPid?: number, mode?: 'chat', availableLayouts?: Record<string, { name?: string; author?: string; purpose?: string }>, requestedAt?: number, originChoice?: Promise<string | undefined>) {
    if (requestId && mode !== 'chat' && definitionRequestExpired(requestedAt)) throw new Error('The Definition request expired. Please try again.');
    const started = Date.now();
    const stages: Record<string, number> = {};
    const mark = (name: string) => { stages[name] = Date.now() - started; };
    mark('received');
    const kind = mode === 'chat' ? 'chat' : 'definition';
    let settings: Promise<ClientSettings> | undefined;
    const getSettings = () => settings ??= readClientSettings();
    let settingsSource: 'main' | 'prepared' | 'origin' = 'main';
    const preparedCandidate = kind === 'definition' && !!requestId && typeof NL_OS !== 'undefined' && NL_OS === 'Darwin' ? preparedDefinitionWindow.peek(hasReadyOverlay) : undefined;
    const selected = kind === 'definition'
        ? await preferOriginSelection(originChoice, async () => {
            let source: 'main' | 'prepared' | 'origin' = 'main';
            const preparedChoice = preparedCandidate === undefined ? undefined : requestPreparedDefinitionChoice(preparedCandidate);
            const value = await readDefinitionSelection(getSettings().then(item => item.definitionLayoutId ?? ''), preparedChoice, selectedSource => { source = selectedSource; });
            return { value, source };
        }).then(result => { settingsSource = result.source; return result.value; })
        : (await getSettings()).conversationLayoutId ?? '';
    mark('settings');
    let choices = customizationLayoutChoices(availableLayouts ?? {}, selected, kind);
    if (!choices.selected || (selected && choices.unavailable)) {
        const native = { getData: (key: string) => Neutralino.storage.getData(key), setData: (key: string, value: string | null) => Neutralino.storage.setData(key, value as string), getKeys: () => Neutralino.storage.getKeys() };
        const layouts = (await new StandaloneStreamStorage(new StandaloneStorage(native, 'stream')).loadStream()).layouts;
        choices = customizationLayoutChoices(layouts, selected, kind);
    }
    if (!choices.selected) throw new Error('The selected layout is unavailable. Select an available layout in Settings.');
    mark('choices');
    const originOverlayId = originPid ? overlayForOrigin(originPid, id) : undefined;
    const baseData = kind === 'chat'
        ? conversationWindowData(id, requestId, originPid, choices.selected)
        : withDefinitionPreview(definitionWindowData(id, requestId, originPid, originOverlayId, choices.selected), id, originOverlayId, currentDefinitionPreview);
    const data: WindowData = { ...baseData, ...(Number.isSafeInteger(requestedAt) && requestedAt! > 0 ? { requestedAt } : {}) };
    mark('preview');
    const preparedPid = kind === 'definition' && !!requestId && typeof NL_OS !== 'undefined' && NL_OS === 'Darwin' ? preparedDefinitionWindow.take(hasReadyOverlay) : undefined;
    if (preparedPid !== undefined) {
        const reservation = crypto.randomUUID();
        const preparedData: WindowData = { ...data, revealPrepared: true };
        usedLayouts.reserveMany([{ launchId: reservation, layoutId: preparedData.layoutId, overlayId: preparedData.overlayId, initialState: preparedData.initialState }]);
        try {
            mark('reservation');
            const initializationPath = await deliverPreparedInitialization(() => offerPreparedOverlayInitialization(preparedPid, reservation, preparedData), () => sendInitMessageToWindow(preparedPid, preparedData), () => wakePreparedOverlayStorage(preparedPid), () => sendPreparedOverlayInitialization(preparedPid, preparedData));
            mark('init-sent');
            try { void Neutralino.debug.log(`Definition preparation: ${JSON.stringify({ stages, settingsSource, initializationPath, sinceClickMs: Number.isSafeInteger(requestedAt) ? Date.now() - requestedAt! : undefined, preview: !!preparedData.definitionPreview })}`).catch(() => {}); } catch { /* Diagnostics do not affect opening. */ }
            usedLayouts.restore(preparedPid, preparedData, reservation);
            setTimeout(() => { void prepareDefinitionWindow(); }, 1000);
            return;
        } catch (error) {
            if (error instanceof PreparedInitializationUnknown) {
                usedLayouts.restore(preparedPid, preparedData, reservation);
                setTimeout(() => { void prepareDefinitionWindow(); }, 1000);
                throw error;
            }
            if (usedLayouts.cancelReservation(reservation) && preparedData.overlayId && !usedLayouts.hasOverlay(preparedData.overlayId)) sendMessageToRelay('unregister-overlay', { overlayId: preparedData.overlayId });
            console.warn('Could not assign prepared Definition window', error);
            setTimeout(() => { void prepareDefinitionWindow(); }, 1000);
        }
    }
    if (kind === 'definition' && coldDefinitionReports++ < 512) try {
        const prepared = preparedDefinitionWindow.readiness(hasReadyOverlay);
        void Neutralino.debug.log(`Definition preparation: ${JSON.stringify({ stages, settingsSource, initializationPath: 'new-window', prepared, sinceClickMs: Number.isSafeInteger(requestedAt) ? Date.now() - requestedAt! : undefined, preview: !!data.definitionPreview })}`).catch(() => {});
    } catch { /* Diagnostics are optional. */ }
    if (kind === 'definition' && typeof NL_OS !== 'undefined' && NL_OS === 'Darwin') setTimeout(() => {
        void preparedDefinitionWindow.pruneDead(pid => overlayProcessAlive(String(pid))).then(() => prepareDefinitionWindow()).catch(error => console.warn('Could not replenish prepared Definition windows', error));
    }, 1000);
    return openGameWindow(await getSettings(), undefined, data);
}

async function openLayoutManagerWindow() {
    const settings = await readClientSettings();
    await Neutralino.window.create('/layoutManager.html', withInspectorEnabled({
        title: 'Layouts', icon: '/resources/img/appIcon.png', width: 700, height: 650,
        minWidth: 350, minHeight: 300, center: true, hidden: false, exitProcessOnClose: true,
    } as any, settings));
}

async function openDesignSystemsWindow(id?: string) {
    const settings = await readClientSettings();
    await Neutralino.window.create(designSystemWindowUrl(id), withInspectorEnabled(designSystemWindowOptions as any, settings));
}

async function openSettingsWindow() {
    const clientSettings = await readClientSettings();
    const options = withInspectorEnabled({
        title: 'Entropia Flow Client Settings',
        icon: '/resources/img/appIcon.png',
        width: 700,
        height: 470,
        minWidth: 200,
        minHeight: 100,
        center: true,
        hidden: false,
        exitProcessOnClose: true,
    } as any, clientSettings); // use any since the definition is wrong in center, x, y
    await openOverlayWindow(typeof NL_OS === 'undefined' ? '' : NL_OS, options, openMacEditorWindow,
        (url, windowOptions) => Neutralino.window.create(url, windowOptions), '/settings.html');
}

const _pendingWindowData = new PendingOverlayLaunches<WindowData>();
function isInitializedOverlayLaunch(pid: unknown, launchId: unknown): boolean {
    return typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 0 && typeof launchId === 'string' && _pendingWindowData.completed(launchId, pid);
}
async function identifyWindow(pid: number, launchId?: string, directHint = false) {
    if (!Number.isSafeInteger(pid) || pid <= 0) return;
    if (launchId && _pendingWindowData.known(launchId)) {
        const initialize = async (initData: WindowData) => {
            if (initData.prepared) {
                if (preparedDefinitionStopped) { await terminatePreparedWindow(pid); return; }
                if (!preparedDefinitionWindow.identified(launchId, pid)) throw new Error('The prepared window is no longer available.');
                return;
            }
            const previousOverlay = usedLayouts.overlayAt(pid);
            await sendInitMessageToWindow(pid, initData);
            usedLayouts.restore(pid, initData, launchId);
            if (previousOverlay && previousOverlay !== initData.overlayId && !usedLayouts.hasOverlay(previousOverlay)) sendMessageToRelay('unregister-overlay', { overlayId: previousOverlay });
        };
        try { await _pendingWindowData.identify(launchId, pid, initialize); }
        catch (error) {
            if (directHint) throw error;
            await _pendingWindowData.identify(launchId, pid, initialize);
        }
        return;
    }
    if (!directHint) await sendInitMessageToWindow(pid);
}

/** Start a hidden Mac process so the next Definition does not wait for native startup. */
async function prepareDefinitionWindow(): Promise<void> {
    if (preparedDefinitionStopped || typeof NL_OS === 'undefined' || NL_OS !== 'Darwin') return;
    const launchIds: string[] = [];
    for (;;) {
        const launchId = crypto.randomUUID();
        if (!preparedDefinitionWindow.begin(launchId)) break;
        launchIds.push(launchId);
    }
    if (!launchIds.length) return;
    const settings = readClientSettings();
    await Promise.all(launchIds.map(async launchId => {
        try {
            const current = await settings;
            if (preparedDefinitionStopped || current.operatingMode !== 'standalone') { preparedDefinitionWindow.cancel(launchId); return; }
            const data: WindowData = { layoutId: '', minimized: false, time: Date.now(), ...PREPARED_DEFINITION_GEOMETRY, prepared: true };
            await openGameWindow(current, undefined, data, launchId);
        } catch (error) {
            preparedDefinitionWindow.cancel(launchId);
            console.warn('Could not prepare a Definition window', error);
        }
    }));
}
async function terminatePreparedWindow(pid: number): Promise<void> {
    if (!Number.isSafeInteger(pid) || pid <= 0) return;
    try { await Neutralino.os.execCommand(`/bin/kill -TERM ${pid}`); }
    catch (error) { console.warn('Could not close prepared Definition window', error); }
}
async function stopPreparedDefinitionWindow(): Promise<void> {
    preparedDefinitionStopped = true;
    const pids = preparedDefinitionWindow.clear();
    await Promise.all(pids.map(terminatePreparedWindow));
}

const roleGroupsKey = 'overlay-role-groups';
type RoleWindow = WindowData & { restorePid?: string };
async function readRoleGroups(): Promise<Record<string, RoleWindow[]>> {
    try {
        const groups = JSON.parse(await Neutralino.storage.getData(roleGroupsKey));
        if (!groups || typeof groups !== 'object' || Array.isArray(groups)) throw new Error('Invalid saved role groups.');
        return groups;
    } catch (error) {
        if ((error as { code?: string })?.code === 'NE_ST_NOSTKEX') return {};
        throw error;
    }
}
const roleStorage = {
    read: async (key: string) => { try { return await Neutralino.storage.getData(key); } catch { return undefined; } },
    write: (key: string, value: string) => Neutralino.storage.setData(key, value),
    remove: (key: string) => Neutralino.storage.setData(key, null!),
    now: Date.now,
    sleep: (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
};
const activeOverlayRole = new ActiveOverlayRole(async () => {
    try { return await Neutralino.storage.getData('overlay-active-role'); }
    catch (error) { if ((error as { code?: string })?.code === 'NE_ST_NOSTKEX') return undefined; throw error; }
}, role => Neutralino.storage.setData('overlay-active-role', role));
async function overlayProcessAlive(pid: string): Promise<boolean> {
    if (!/^[1-9]\d*$/.test(pid)) throw new Error('Invalid overlay process ID.');
    const mac = typeof NL_OS !== 'undefined' && NL_OS === 'Darwin';
    const command = mac ? `/bin/ps -p ${pid} -o pid=`
        : `powershell -NoProfile -NonInteractive -Command "if (Get-Process -Id ${pid} -ErrorAction SilentlyContinue) { exit 0 } else { exit 3 }"`;
    const result = await Neutralino.os.execCommand(command);
    if (result.exitCode === 0) return true;
    if (result.exitCode === (mac ? 1 : 3)) return false;
    throw new Error('Could not check whether an overlay is still open.');
}
async function switchOverlayRole(role: string, chooserPid: number): Promise<void> {
    if (!/^[a-z0-9_-]{1,40}$/i.test(role) || !Number.isSafeInteger(chooserPid) || chooserPid <= 0) throw new Error('Invalid role request.');
    const started = performance.now(), id = crypto.randomUUID();
    const stage = (name: string) => { try { void Neutralino.debug.log(`Role switch timing: ${JSON.stringify({ id, stage: name, elapsedMs: Math.round(performance.now() - started) })}`).catch(() => {}); } catch { /* Optional diagnostics. */ } };
    stage('read-start');
    stage('settings-prefetch-start');
    const clientSettings = readClientSettings();
    void clientSettings.then(() => stage('settings-prefetch-complete'), () => stage('settings-prefetch-failed'));
    const groups = readRoleGroups();
    void groups.catch(() => {});
    stage('snapshot-prefetch-start');
    const initialRecords = Neutralino.storage.getKeys().then(keys => readOverlayRecords(keys) as Promise<RoleWindow[]>);
    void initialRecords.then(() => stage('snapshot-prefetch-complete'), () => stage('snapshot-prefetch-failed'));
    const previous = await activeOverlayRole.get();
    let reuse: ReturnType<typeof planRoleWindowReuse<RoleWindow>> | undefined;
    stage('read-complete');
    await switchRoleOverlays(previous, role, groups, {
        snapshot: () => snapshotRoleOverlays(String(chooserPid), {
            read: async pids => pids === undefined ? initialRecords : readAcknowledgedOverlayRecords(pids, {
                read: async pid => {
                    try { return { ...JSON.parse(await Neutralino.storage.getData(interpolate(STORE_WINDOW, pid))), restorePid: pid } as RoleWindow; }
                    catch (error) { if ((error as { code?: string })?.code === 'NE_ST_NOSTKEX') return undefined; throw error; }
                },
                closed: async pid => {
                    try { return !!await Neutralino.storage.getData(`overlay-closed-${pid}`); }
                    catch (error) { if ((error as { code?: string })?.code === 'NE_ST_NOSTKEX') return false; throw error; }
                },
            }),
            save: (pids, afterWait) => requestOverlaySaves(pids, crypto.randomUUID(), roleStorage, 4000, wakeOverlayStorage, stage, afterWait, async (ids, token) => requestDirectOverlaySaves(ids, token)),
            stage,
            isAlive: overlayProcessAlive,
            discard: async row => {
                const key = interpolate(STORE_WINDOW, row.restorePid!);
                const current = JSON.parse(await Neutralino.storage.getData(key)) as WindowData;
                if (current.time !== row.time || current.overlayId !== row.overlayId) throw new Error('An overlay changed while switching roles. Please try again.');
                await roleStorage.remove(key);
                layoutClosed(Number(row.restorePid));
            },
        }),
        persist: loadedGroups => Neutralino.storage.setData(roleGroupsKey, JSON.stringify(loadedGroups)),
        close: async rows => {
            reuse = planRoleWindowReuse(rows, (await groups)[role] ?? []);
            rows = reuse.close;
            const token = crypto.randomUUID();
            const pids = rows.map(row => row.restorePid).filter((pid): pid is string => !!pid);
            stage("close-publish-start");
            await Promise.all(pids.map(pid => roleStorage.write(`overlay-role-close-${pid}`, token)));
            stage("close-publish-complete");
            wakeOverlayStorage();
            const pending = new Set(pids);
            const deadline = Date.now() + 5000;
            try {
                while (pending.size && Date.now() < deadline) {
                    await Promise.all([...pending].map(async pid => {
                        if (await roleStorage.read(`overlay-role-close-${pid}`) === `done:${token}`) pending.delete(pid);
                    }));
                    if (pending.size) await roleStorage.sleep(50);
                }
                stage("close-wait-complete");
                stage("close-records-start");
                const removed: number[] = [];
                try {
                    await removeClosedOverlayRecords(rows.filter(row => row.restorePid && !pending.has(row.restorePid)), async row => {
                        await roleStorage.remove(interpolate(STORE_WINDOW, row.restorePid!));
                        removed.push(Number(row.restorePid));
                        if (row.overlayId) sendMessageToRelay('unregister-overlay', { overlayId: row.overlayId });
                    });
                } finally { usedLayouts.removeMany(removed); }
                stage("close-records-complete");
                if (pending.size) {
                    const closed = rows.filter(row => row.restorePid && !pending.has(row.restorePid));
                    await launchRestoredOverlays(closed, row => openGameWindow(undefined, undefined, row));
                    throw new Error('Some overlays could not close. Please try again.');
                }
            } finally { stage("close-cleanup-start"); await Promise.all(pids.map(pid => roleStorage.remove(`overlay-role-close-${pid}`).catch(() => {}))); stage("close-cleanup-complete"); }
        },
        activate: () => activeOverlayRole.set(role),
        open: async rows => {
            if (rows.length) await clientSettings;
            const reusable = reuse?.pairs ?? [];
            const planned = (reuse?.open ?? rows).map(({ restorePid: _pid, originPid: _origin, openRequest: _request, ...row }, index) => ({ row, index, launchId: crypto.randomUUID() }));
            const reloads = reusable.map(({ outgoing, incoming: { restorePid: _pid, originPid: _origin, openRequest: _request, ...row } }, index) => ({ pid: outgoing.restorePid!, row, index, launchId: crypto.randomUUID() }));
            usedLayouts.reserveMany([...planned, ...reloads].map(({ row, launchId }) => ({ launchId, layoutId: row.layoutId, overlayId: row.overlayId })));
            for (const { row, launchId } of reloads) _pendingWindowData.add(launchId, row);
            await Promise.all([launchRestoredOverlaysWithSettings(planned, clientSettings, async ({ row, launchId, index }, settings) => {
                stage(`launch-${index}-start`);
                try { await openGameWindow(settings, undefined, row, launchId); stage(`launch-${index}-complete`); }
                catch (error) {
                    stage(`launch-${index}-failed`);
                    const removed = usedLayouts.cancelReservation(launchId);
                    if (removed && row.overlayId && !usedLayouts.hasOverlay(row.overlayId)) sendMessageToRelay('unregister-overlay', { overlayId: row.overlayId });
                    throw error;
                }
            }), ...reloads.map(async ({ pid, launchId, index }) => {
                stage(`reuse-${index}-start`);
                await requestRoleReuse(pid, launchId, { ...roleStorage, wake: wakeOverlayStorage });
                stage(`reuse-${index}-complete`);
            })]);
        },
        stage,
    });
}

async function openLastGameWindows() {
    // restore windows from last time
    const storeWindowKeyStart = interpolate(STORE_WINDOW, '');
    const role = activeOverlayRole.get();
    void role.catch(() => {});
    const [winKeys, clientSettings] = await Promise.all([
        Neutralino.storage.getKeys(),
        readClientSettings(),
    ]);
    const records = await readOverlayRecords(winKeys);
    let snapshot: OverlaySnapshot<WindowData> | undefined;
    try { snapshot = JSON.parse(await Neutralino.storage.getData(overlaySnapshotKey)); } catch { /* Legacy or interrupted startup. */ }
    if (snapshot?.state === 'clean' && Array.isArray(snapshot.windows)) {
        snapshot.windows = excludeClosed(snapshot.windows as (WindowData & { restorePid?: string })[], winKeys);
    }
    const windows = selectRestoredWindows(records, snapshot, Date.now()).map(({ originPid: _oldPid, openRequest: _oldRequest, initialState: _initialState, ...window }) => window);
    await Neutralino.storage.setData(overlaySnapshotKey, JSON.stringify({ state: 'running', windows: [] }));
    await Promise.all(winKeys.filter(key => key.startsWith(storeWindowKeyStart) || key.startsWith('overlay-closed-'))
        .map(key => Neutralino.storage.setData(key, null!)));
    let activeRole = 'all';
    try { activeRole = await role; } catch { /* Fall back for startup; later reads retry. */ }
    const groups = await readRoleGroups();
    for (const window of windows.filter(window => (window.role || 'all') !== activeRole)) {
        const role = window.role || 'all';
        const group = groups[role] ??= [];
        if (!group.some(row => row.overlayId && row.overlayId === window.overlayId)) group.push(window);
    }
    await Neutralino.storage.setData(roleGroupsKey, JSON.stringify(groups));
    const isUnattendedWindows = typeof NL_OS !== 'undefined' && NL_OS === 'Windows';
    const activeWindows = windows.filter(window => (window.role || 'all') === activeRole)
        .map(window => isUnattendedWindows && window.layoutId === SKILL_SCANNER_LAYOUT_ID ? { ...window, minimized: false } : window);
    await launchRestoredOverlays(activeWindows, window => openGameWindow(clientSettings, undefined, window));
    if (!activeWindows.length) await openGameWindow(clientSettings);

    // garbage collect old windows every 60 seconds
    _gcIntervalId = window.setInterval(async () => {
        try {
            const winKeys = await Neutralino.storage.getKeys();
            const windowKeys = winKeys.filter(key => key.startsWith(storeWindowKeyStart));
            for (const key of windowKeys) {
                const data = await Neutralino.storage.getData(key);
                const parsed: WindowData = JSON.parse(data);
                if (Date.now() - parsed.time > 60000) {
                    await Neutralino.storage.setData(key, null!);
                    const pid = parseInt(key.split('-')[1]);
                    usedLayouts.remove(pid);
                }
            }
        } catch {} // fails when there are no keys
    }, 60000);
}

async function readOverlayRecords(keys: string[]): Promise<WindowData[]> {
    const prefix = interpolate(STORE_WINDOW, '');
    const closed = new Set(keys.filter(key => key.startsWith('overlay-closed-')).map(key => key.slice('overlay-closed-'.length)));
    const records = await Promise.all(keys.filter(key => key.startsWith(prefix) && !closed.has(key.slice(prefix.length))).map(async key => {
        try { return { ...JSON.parse(await Neutralino.storage.getData(key)), restorePid: key.slice(prefix.length) } as WindowData; } catch { return undefined; }
    }));
    return records.filter((item): item is WindowData => item !== undefined);
}

async function snapshotOverlayWindows(): Promise<void> {
    const recordsBeforeSave = await readOverlayRecords(await Neutralino.storage.getKeys());
    const pids = recordsBeforeSave.map(record => (record as WindowData & { restorePid?: string }).restorePid).filter((pid): pid is string => !!pid);
    const timedOut = await requestOverlaySaves(pids, crypto.randomUUID(), {
        read: async key => { try { return await Neutralino.storage.getData(key); } catch { return undefined; } },
        write: (key, value) => Neutralino.storage.setData(key, value),
        remove: key => Neutralino.storage.setData(key, null!),
        now: Date.now,
        sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    }, 4000, wakeOverlayStorage);
    if (timedOut.length) console.warn('Some overlay windows did not confirm saving their positions.');
    const records = await readOverlayRecords(await Neutralino.storage.getKeys());
    const windows = selectRestoredWindows(records, { state: 'clean', windows: records }, Date.now());
    await Neutralino.storage.setData(overlaySnapshotKey, JSON.stringify({ state: 'clean', windows }));
}

export {
    switchOverlayRole,
    openGameWindow,
    openLayoutDiffWindow,
    openLayoutEditorWindow,
    openLayoutManagerWindow,
    openDesignSystemsWindow,
    openSettingsWindow,
    openLastGameWindows,
    prepareDefinitionWindow,
    stopPreparedDefinitionWindow,
    snapshotOverlayWindows,
    sendUsedLayouts,
    identifyWindow,
    isInitializedOverlayLaunch,
    overlayFocused,
    findOverlayForLayout,
    captureOpenOverlay,
    inspectOpenOverlay,
    inspectOpenOverlayVariables,
    overlayForOrigin,
    prepareOverlayOpening,
    rememberOverlayGeometry,
    layoutChanged,
    layoutClosed,
    withInspectorEnabled,
    WindowData
}
