import { Socket } from "./socket";
import { Tray } from "./tray";
import { Updater } from "./updater";
import { openLastGameWindows } from "./windows";
import { initMacMenu } from './macMenu';
import { reportMacStartupFailure } from './macStartup';
import { StandaloneStorage } from './standaloneStorage';
import { resetStandaloneDefinitions } from './resetStandaloneDefinitions';

Neutralino.init();
if (NL_OS === 'Darwin') Neutralino.events.on('ready', () => {
    void Neutralino.window.hide().catch(error => console.error('Could not hide the background window', error));
});
async function start(): Promise<void> {
    const native = {
        getData: (key: string) => Neutralino.storage.getData(key),
        setData: (key: string, value: string | null) => Neutralino.storage.setData(key, value as string),
        getKeys: () => Neutralino.storage.getKeys(),
    };
    // No windows or stream readers may start until recovery and reset finish.
    const reset = resetStandaloneDefinitions(new StandaloneStorage(native, 'stream'), {
        keys: async () => {
            try { return await native.getKeys(); }
            catch (error) { if ((error as { code?: string })?.code === 'NE_ST_NOSTDIR') return []; throw error; }
        },
        get: async key => {
            try { return await native.getData(key); }
            catch (error) { if ((error as { code?: string })?.code === 'NE_ST_NOSTKEX') return undefined; throw error; }
        },
        set: async (key, value) => { await native.setData(key, value as string); },
        remove: async key => { await native.setData(key, null); },
    });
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
        void Neutralino.os.showMessageBox('Client startup failed', 'The client could not start. Check the development log and restart the client.');
    }
});
