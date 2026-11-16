import { errorDescription, showPopupError } from './popupDiagnostics';
import { sendMessageToMain } from './messages';
import { closeEditorWindow } from './clientPlatform';
import { windowMessageSortKey } from './directOverlayCommands';

const stateKey = 'mac-menu-state';
const maxAge = 5000;
type MenuState = { time: number; signIn: boolean; session?: string };
const mainSession = crypto.randomUUID();
let observedSession: string | undefined;
export const macSession = () => mainSession;
export const currentMacSession = () => observedSession;
export const validMenuSession = (received: unknown, current: string) => typeof received === 'string' && received === current;
export const validOverviewRequest = (payload: any, current: string, now: number) => validMenuSession(payload?.session, current) && Number.isFinite(payload?.time) && payload.time <= now && now - payload.time <= 5000;
export function selectWindowMessages(keys: string[], mac: boolean): string[] {
    const messages = keys.filter(key => key.startsWith('message-')).sort((a, b) => { const left = windowMessageSortKey(a), right = windowMessageSortKey(b); return left < right ? -1 : left > right ? 1 : 0; });
    if (!mac) return messages;
    return [...keys.filter(key => key.startsWith('mac-command-')).sort(), ...keys.filter(key => key.startsWith('overview-request-')).sort().slice(0, 25), ...messages.slice(0, 25)];
}
const commands = ['NEW', 'SETTINGS', 'SIGN_IN', 'VERSION', 'QUIT'];
export async function dispatchMacMenuCommand(os: string, command: unknown, run: (command: string) => Promise<void>): Promise<boolean> {
    if (os !== 'Darwin' || typeof command !== 'string' || !commands.includes(command)) return false;
    await run(command);
    return true;
}
export function menuAvailability(value: string, now = Date.now()): { available: boolean; signIn: boolean } {
    try {
        const state = JSON.parse(value) as MenuState;
        const available = Number.isFinite(state.time) && state.time <= now && now - state.time < maxAge;
        return { available, signIn: available && state.signIn === true };
    } catch { return { available: false, signIn: false }; }
}

export function startMacMenuAfterReady(onReady: (callback: () => void) => void, gate: Promise<void>, start: () => void): void {
    let ready = false;
    let safe = false;
    let started = false;
    const maybeStart = () => {
        if (!started && ready && safe) { started = true; start(); }
    };
    onReady(() => { ready = true; maybeStart(); });
    void gate.then(() => { safe = true; maybeStart(); }, () => {});
}

/** Register readiness synchronously before beginning asynchronous startup. */
export function prepareMacMenuStartup(initialize: (gate: Promise<void>) => void, prepare: () => Promise<void>): Promise<void> {
    const gate = Promise.resolve().then(prepare);
    initialize(gate);
    return gate;
}

export async function routeNativeQuit(main: boolean, available: boolean, quit: () => void | Promise<void>, close: () => Promise<void>): Promise<void> {
    if (!main) { await close(); return; }
    if (!available) throw new Error('The client is not ready to quit. Please retry.');
    await quit();
}

export function singleNativeClose(close: () => Promise<void>): () => Promise<void> {
    let pending: Promise<void> | undefined;
    return () => {
        if (!pending) pending = Promise.resolve().then(close).finally(() => { pending = undefined; });
        return pending;
    };
}

export function initMacMenu(main: boolean, signIn: () => boolean = () => false, gate: Promise<void> = Promise.resolve(), closeWindow?: () => Promise<void>): void {
    if (typeof NL_OS === 'undefined' || NL_OS !== 'Darwin') return;
    const target = window as any;
    target.__flowMenuState = { available: false, signIn: false };
    target.__flowMenuCommand = (command: string) => {
        if (!commands.includes(command) || !target.__flowMenuState.available) return;
        if (command === 'SIGN_IN' && !target.__flowMenuState.signIn) return;
        return sendMessageToMain('mac-menu-command', { command, session: observedSession }).catch(() => {
            target.__flowMenuState = { available: false, signIn: false };
            void showPopupError('Client action failed', 'The client could not receive this command. Please retry.', 'mac-menu', 'OK' as Neutralino.os.MessageBoxChoice, 'ERROR' as Neutralino.os.Icon).catch(() => {});
        });
    };
    const nativeQuit = singleNativeClose(async () => {
        const close = closeWindow ?? (() => closeEditorWindow(NL_OS, Number(NL_PID), async () => {}, async command => {
            const result = await Neutralino.os.execCommand(command);
            if (typeof result.exitCode === 'number' && result.exitCode !== 0) throw new Error('Could not terminate the client process');
        }, () => Neutralino.app.exit()));
        await routeNativeQuit(main, target.__flowMenuState.available, () => target.__flowMenuCommand('QUIT'), close);
    });
    target.__flowNativeQuit = () => {
        void nativeQuit().catch(error => {
            void showPopupError('Could not close window', errorDescription(error), 'mac-menu').catch(() => {});
        });
    };
    let busy = false;
    const update = async () => {
        if (busy) return;
        busy = true;
        try {
            if (main) await Neutralino.storage.setData(stateKey, JSON.stringify({ time: Date.now(), signIn: signIn(), session: mainSession }));
            const value = await Neutralino.storage.getData(stateKey);
            target.__flowMenuState = menuAvailability(value);
            const state = JSON.parse(value) as MenuState;
            observedSession = target.__flowMenuState.available && typeof state.session === 'string' ? state.session : undefined;
            if (!observedSession) target.__flowMenuState = { available: false, signIn: false };
        } catch { observedSession = undefined; target.__flowMenuState = { available: false, signIn: false }; }
        finally { busy = false; }
    };
    startMacMenuAfterReady(callback => Neutralino.events.on('ready', callback), gate, () => {
        void update(); window.setInterval(() => { void update(); }, 1000);
    });
}
