import { Socket } from "./socket";
import { Tray } from "./tray";
import { Updater } from "./updater";
import { openGameWindow, openLastGameWindows, openSettingsWindow } from "./windows";
import { initMacMenu } from './macMenu';

Neutralino.init();
initMacMenu(true, Tray.canSignIn);
const startup = Socket.init();
Tray.init();
if (NL_OS === 'Windows') Updater.init();
openLastGameWindows();

if (NL_OS === 'Darwin') {
    const status = document.getElementById('macClientStatus');
    void startup.then(() => { if (status) status.textContent = 'Client started. Check Settings for connection status.'; })
        .catch(() => { if (status) status.textContent = 'Could not start the client. Check the development log.'; });
    document.getElementById('macOpenSettings')?.addEventListener('click', () => { void openSettingsWindow(); });
    document.getElementById('macOpenOverlay')?.addEventListener('click', () => { void openGameWindow(); });
    const exit = async () => { await Socket.exit(); await Neutralino.app.exit(); };
    document.getElementById('macExit')?.addEventListener('click', () => { void exit(); });
    Neutralino.events.on('windowClose', () => { void exit(); });
}
