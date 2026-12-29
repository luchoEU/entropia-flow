import { showPopupError } from './popupDiagnostics';
import { Socket } from "./socket";
import { Tray } from "./tray";
import { Updater } from "./updater";
import { openLastGameWindows, startSpareWindow } from "./windows";
import { initMacMenu, prepareMacMenuStartup } from './macMenu';
import { reportMacStartupFailure } from './macStartup';
import { StandaloneStorage } from './standaloneStorage';
import { resetStandaloneDefinitions } from './resetStandaloneDefinitions';
import { diagnosticStore } from './layoutDebug';
import { prepareWindowsStorage } from './windowsStorageMigration';
import { developmentClient } from './buildMode';
import { clientDataPaths, prepareClientDataPaths } from './clientDataPaths';
import { installNativeSocketRecovery } from './nativeSocketRecovery';
import { otherMainClient } from './singleInstance';

installNativeSocketRecovery(globalThis, NL_PORT, Socket.nativeDisconnected, Socket.nativeReconnected);
Neutralino.init();
if (NL_OS === 'Darwin') Neutralino.events.on('ready', () => {
    void Neutralino.window.hide().catch(error => console.error('Could not hide the background window', error));
});
async function start(): Promise<void> {
    if (await otherMainClient(NL_OS, Number(NL_PID), command => Neutralino.os.execCommand(command))) {
        await Neutralino.os.showMessageBox('Entropia Flow', 'Entropia Flow is already running.');
        await Neutralino.app.exit();
        return;
    }
    await prepareMacMenuStartup(gate => initMacMenu(true, Tray.canSignIn, gate), async () => {
        if (NL_OS === 'Windows' && !developmentClient) await prepareWindowsStorage(NL_PATH, await Neutralino.os.getPath('documents'), Number(NL_PID), await Neutralino.os.getPath('temp'), (path, data) => Neutralino.filesystem.writeFile(path, data), path => Neutralino.filesystem.remove(path), command => Neutralino.os.execCommand(command));
        else await prepareClientDataPaths(await clientDataPaths(), Neutralino.filesystem);
        const native = {
            getData: (key: string) => Neutralino.storage.getData(key),
            setData: (key: string, value: string | null) => Neutralino.storage.setData(key, value as string),
            getKeys: () => Neutralino.storage.getKeys(),
        };
        // No windows or stream readers may start until recovery and reset finish.
        await resetStandaloneDefinitions(new StandaloneStorage(native, 'stream'), diagnosticStore);
    });
    const startup = Socket.init();
    Tray.init();
    if (NL_OS === 'Windows') Updater.init();
    await Promise.all([startup, openLastGameWindows()]);
    startSpareWindow();
}

void start().catch(error => {
    console.error('Client startup failed:', error);
    if (NL_OS === 'Darwin') {
        void reportMacStartupFailure(async (title, message) => { await showPopupError(title, message, 'startup'); });
    } else {
        const message = error instanceof Error && error.message.startsWith('Could not prepare Windows storage.') ? error.message : 'The client could not start. Check the development log and restart the client.';
        void showPopupError('Client startup failed', message, 'startup');
    }
});
