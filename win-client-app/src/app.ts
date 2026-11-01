import { Socket } from "./socket";
import { Tray } from "./tray";
import { Updater } from "./updater";
import { openLastGameWindows } from "./windows";
import { initMacMenu } from './macMenu';
import { reportMacStartupFailure } from './macStartup';

Neutralino.init();
initMacMenu(true, Tray.canSignIn);
const startup = Socket.init();
Tray.init();
if (NL_OS === 'Windows') Updater.init();
const windows = openLastGameWindows();

if (NL_OS === 'Darwin') {
    void Promise.all([startup, windows]).catch(error => {
        console.error('Mac client startup failed:', error);
        void reportMacStartupFailure(async (title, message) => { await Neutralino.os.showMessageBox(title, message); });
    });
}
