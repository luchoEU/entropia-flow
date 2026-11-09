import { Socket } from "./socket";
import { Tray } from "./tray";
import { Updater } from "./updater";
import { openLastGameWindows } from "./windows";
import { initMacMenu } from './macMenu';
import { reportMacStartupFailure } from './macStartup';
import { StandaloneStorage } from './standaloneStorage';
import { resetStandaloneDefinitions } from './resetStandaloneDefinitions';
import { diagnosticStore } from './layoutDebug';
import { prepareWindowsStorage } from './windowsStorageMigration';
import { developmentClient } from './buildMode';
import { clientDataPaths, prepareClientDataPaths } from './clientDataPaths';

Neutralino.init();
if (NL_OS === 'Darwin') Neutralino.events.on('ready', () => {
    void Neutralino.window.hide().catch(error => console.error('Could not hide the background window', error));
});
async function start(): Promise<void> {
    if (NL_OS === 'Windows' && !developmentClient) await prepareWindowsStorage(NL_PATH, await Neutralino.os.getPath('documents'), Number(NL_PID), await Neutralino.os.getPath('temp'), (path, data) => Neutralino.filesystem.writeFile(path, data), path => Neutralino.filesystem.remove(path), command => Neutralino.os.execCommand(command));
    else await prepareClientDataPaths(await clientDataPaths(), Neutralino.filesystem);
    const native = {
        getData: (key: string) => Neutralino.storage.getData(key),
        setData: (key: string, value: string | null) => Neutralino.storage.setData(key, value as string),
        getKeys: () => Neutralino.storage.getKeys(),
    };
    // No windows or stream readers may start until recovery and reset finish.
    const reset = resetStandaloneDefinitions(new StandaloneStorage(native, 'stream'), diagnosticStore);
    initMacMenu(true, Tray.canSignIn, reset);
    await reset;
    const startup = Socket.init();
    Tray.init();
    if (NL_OS === 'Windows') Updater.init();
    await Promise.all([startup, openLastGameWindows()]);
}

void start().catch(error => {
    console.error('Client startup failed:', error);
    if (NL_OS === 'Darwin') {
        void reportMacStartupFailure(async (title, message) => { await Neutralino.os.showMessageBox(title, message); });
    } else {
        const message = error instanceof Error && error.message.startsWith('Could not prepare Windows storage.') ? error.message : 'The client could not start. Check the development log and restart the client.';
        void Neutralino.os.showMessageBox('Client startup failed', message);
    }
});
