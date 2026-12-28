import { showPopupError } from './popupDiagnostics';
import { clientVersion } from "./const";
import { developmentClient } from "./buildMode";
import { Socket } from "./socket";
import { Updater } from "./updater";
import { openGameWindow, openSettingsWindow } from "./windows";
import { openNewOverlay } from "./newOverlay";
import { accountNeedsSignIn } from './accountControls';
import { trayIcon, trayMenuItems } from './trayMenu';
import { closeEditorWindow } from './clientPlatform';

let showSignIn = false;
let trayUpdates = Promise.resolve();

/*
    Set up a system tray menu with options specific to the window mode.
*/
function setTray() {
    // Tray menu is only available in window mode
    if(NL_MODE != "window") {
        console.log("INFO: Tray menu is only available in the window mode.");
        return;
    }

    // Define tray menu items
    let tray = {
        icon: trayIcon(NL_OS),
        useTemplateIcon: NL_OS === 'Darwin',
        menuItems: trayMenuItems(showSignIn, clientVersion)
    };

    // Set the tray menu
    trayUpdates = trayUpdates.catch(() => {}).then(() => Neutralino.os.setTray(tray));
}

/*
    Handle click events on the tray menu items.
    Perform different actions based on the clicked item's ID,
    such as displaying version information or exiting the application.
*/
async function onTrayMenuItemClicked(event: any) {
    switch(event.detail.id) {
        case "SIGN_IN":
            if (showSignIn) Socket.signIn();
            break;
        case "SETTINGS":
            openSettingsWindow();
            break;
        case "NEW":
            void openNewOverlay('tray', () => openGameWindow());
            break;
        case "VERSION": {
            if (NL_OS !== 'Windows') {
                await Neutralino.os.showMessageBox('About', `Entropia Flow Client version ${clientVersion}${developmentClient ? '\nMac development build' : ''}`);
                break;
            }
            const result = await Neutralino.os.showMessageBox(
                "About",
                `Entropia Flow Client version ${clientVersion}\nCopyright \u00A9 2025-2026 Lucho MUCHO Ireton\n\nCheck for updates?`,
                'YES_NO' as Neutralino.os.MessageBoxChoice,
                'INFO' as Neutralino.os.Icon
            );
            if (result === 'YES') {
                await handleCheckForUpdates();
            }
            break;
        }
        case "QUIT":
            await closeEditorWindow(NL_OS, Number(NL_PID), () => Socket.exit(), async command => {
                const result = await Neutralino.os.execCommand(command);
                if (typeof result.exitCode === 'number' && result.exitCode !== 0) throw new Error('Could not terminate the client process');
            }, () => Neutralino.app.exit());
            break;
    }
}

async function handleCheckForUpdates() {
    const status = await Updater.checkForUpdates();
    switch (status.type) {
        case 'resources': {
            const result = await Neutralino.os.showMessageBox(
                'Update Available',
                `A new version (${status.manifest.version}) is available. You are running ${clientVersion}.\n\nWould you like to update and restart now?`,
                'YES_NO' as Neutralino.os.MessageBoxChoice,
                'QUESTION' as Neutralino.os.Icon
            );
            if (result === 'YES') {
                Updater.stopPeriodicChecks();
                await Updater.installResourcesUpdate(status.manifest).catch(() => {});
            }
            break;
        }
        case 'binary': {
            const result = await Neutralino.os.showMessageBox(
                'Update Available',
                `A new version (${status.manifest.version}) requires a full update (new executable/relay).\nYou are running ${clientVersion}.\n\nWould you like to download and install it now?`,
                'YES_NO' as Neutralino.os.MessageBoxChoice,
                'QUESTION' as Neutralino.os.Icon
            );
            if (result === 'YES') {
                Updater.stopPeriodicChecks();
                await Updater.downloadAndInstallBinaryUpdate(status.manifest).catch(() => {});
            }
            break;
        }
        case 'error': {
            const result = await showPopupError(
                'Update Check Failed',
                `Could not check for updates:\n${status.message}\n\nCopy error details to clipboard?`, 'updater',
                'YES_NO' as Neutralino.os.MessageBoxChoice,
                'ERROR' as Neutralino.os.Icon
            );
            if (result === 'YES') {
                await Neutralino.clipboard.writeText(status.message);
            }
            break;
        }
        case 'none':
            await Neutralino.os.showMessageBox('Up to Date', `You are running the latest version (${clientVersion}).`);
            break;
    }
}

const Tray = {
    canSignIn: () => showSignIn,
    command: (id: string) => onTrayMenuItemClicked({ detail: { id } }),
    setAccountState: (account: { status: string; avatar?: string }) => {
        const next = accountNeedsSignIn(account);
        if (next !== showSignIn) { showSignIn = next; setTray(); }
    },
    init: () => {
        setTray();
        Neutralino.events.on("trayMenuItemClicked", onTrayMenuItemClicked);
    }
}
export { Tray }
