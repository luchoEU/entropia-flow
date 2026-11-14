import { recordPopupError, showPopupError } from './popupDiagnostics';
import { installResourceUpdate } from './resourceUpdater';
import { bounded, prepareBinaryUpdate } from './binaryUpdate';
import { clientVersion, clientBinaryVersion, UPDATE_CHECK_INTERVAL, UPDATE_CHECK_INTERVAL_DEV, STORE_WINDOW, STORE_STREAM, STORE_SETTINGS, STORE_VER, STORE_UPDATE_PROGRESS } from './const';
import { ClientSettings, resolveManifestUrl, readClientSettings, saveClientSettings, withInspectorEnabled } from './clientSettings';
import { Socket } from './socket';
import { interpolate } from './utils';
import { releaseUpdateDialogLock, tryAcquireUpdateDialogLock } from './updateDialogLock';

interface UpdateManifest {
    applicationId: string;
    version: string;
    resourcesURL: string;
    binaryVersion: string;
    binaryURL: string;
    binaryURLs?: { x64?: string; arm64?: string };
}

export function selectBinaryUrl(manifest: UpdateManifest, architecture: string): string {
    if (!manifest.binaryURLs) return manifest.binaryURL;
    const arch = architecture.trim().toLowerCase();
    if (arch !== 'x64' && arch !== 'arm64') throw new Error('Unsupported Windows architecture');
    const url = manifest.binaryURLs[arch];
    if (!url) throw new Error('No update package for this Windows architecture');
    return url;
}

type WindowsArchitecture = 'x64' | 'arm64';

export function verifyWindowsRelay(data: ArrayBuffer, architecture: WindowsArchitecture): void {
    const view = new DataView(data);
    const invalid = () => { throw new Error('Update package is incompatible with this Windows machine'); };
    if (view.byteLength < 64 || view.getUint16(0, true) !== 0x5a4d) return invalid();
    const offset = view.getUint32(0x3c, true);
    if (offset > view.byteLength - 6 || view.getUint32(offset, true) !== 0x4550) return invalid();
    const machine = view.getUint16(offset + 4, true);
    if (machine !== 0x8664 && !(architecture === 'arm64' && machine === 0xaa64)) invalid();
}

async function detectWindowsArchitecture(): Promise<WindowsArchitecture> {
    // GetNativeSystemInfo and .NET OSArchitecture can report x64 under ARM emulation.
    // IsWow64Process2 returns the native machine even for an emulated process.
    const script = `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class EFArch { [DllImport("kernel32.dll")] public static extern bool IsWow64Process2(IntPtr process, out ushort processMachine, out ushort nativeMachine); }'; $p=[uint16]0; $n=[uint16]0; if (-not [EFArch]::IsWow64Process2([System.Diagnostics.Process]::GetCurrentProcess().Handle,[ref]$p,[ref]$n)) { exit 1 }; switch ($n) { 34404 { 'x64' } 43620 { 'arm64' } default { exit 1 } }`;
    const encoded = btoa(Array.from(script, character => `${character}\0`).join(''));
    const result = await bounded(Neutralino.os.execCommand(`powershell -NoProfile -NonInteractive -EncodedCommand ${encoded}`), 15000, 'Unsupported Windows architecture');
    if (result.exitCode !== 0) throw new Error('Unsupported Windows architecture');
    const architecture = result.stdOut.trim().toLowerCase();
    if (architecture !== 'x64' && architecture !== 'arm64') throw new Error('Unsupported Windows architecture');
    return architecture;
}

export async function binaryUpdateUrl(manifest: UpdateManifest): Promise<string> {
    if (!manifest.binaryURLs) return manifest.binaryURL;
    return selectBinaryUrl(manifest, await detectWindowsArchitecture());
}

type UpdateStatus =
    | { type: 'none' }
    | { type: 'resources'; manifest: UpdateManifest }
    | { type: 'binary'; manifest: UpdateManifest }
    | { type: 'error'; message: string };

// Dev mode: when running via `neu run` (NL_PORT is set), use local server
const isDevMode = typeof NL_PORT !== 'undefined' && NL_PORT !== 0;

// Temporary unattended Windows scanner testing; restore prompts afterward.
export async function confirmUpdateForTesting(platform: string, prompt: () => Promise<string>): Promise<string> {
    return platform === 'Windows' ? 'YES' : prompt();
}

function unattendedWindowsUpdate(): boolean {
    return typeof NL_OS !== 'undefined' && NL_OS === 'Windows';
}

export async function reportUpdateFailureForTesting(platform: string, log: () => Promise<unknown>, show: () => Promise<unknown>): Promise<void> {
    if (platform === 'Windows') await log(); else await show();
}

async function reportUpdateFailure(message: string): Promise<void> {
    await reportUpdateFailureForTesting(unattendedWindowsUpdate() ? 'Windows' : '',
        () => bounded(recordPopupError('Update Failed', message, 'updater'), 1000, 'Could not record update failure'),
        () => showPopupError('Update Failed', message, 'updater', 'OK' as Neutralino.os.MessageBoxChoice, 'ERROR' as Neutralino.os.Icon));
}

let _devManifestUrlOverride: string | undefined;

async function getManifestUrl(): Promise<string> {
    const settings = await readClientSettings();
    return resolveManifestUrl(settings, isDevMode, _devManifestUrlOverride);
}

function getCheckInterval(): number {
    return isDevMode ? UPDATE_CHECK_INTERVAL_DEV : UPDATE_CHECK_INTERVAL;
}

async function checkForUpdates(): Promise<UpdateStatus> {
    const url = await getManifestUrl();
    try {
        const raw = await Neutralino.updater.checkForUpdates(url);
        const manifest = raw as unknown as UpdateManifest;

        if (manifest.binaryVersion !== clientBinaryVersion) {
            return { type: 'binary', manifest };
        }

        if (manifest.version !== clientVersion) {
            return { type: 'resources', manifest };
        }

        return { type: 'none' };
    } catch (err: any) {
        const base = err?.message || err?.code || String(err);
        const message = `${base}\nURL: ${url}`;
        console.error('Update check failed:', message);
        return { type: 'error', message };
    }
}

function getCooldownMs(dismissCount: number): number {
    if (dismissCount <= 1) return 24 * 60 * 60 * 1000;      // 1 day
    if (dismissCount === 2) return 3 * 24 * 60 * 60 * 1000;  // 3 days
    return 7 * 24 * 60 * 60 * 1000;                           // 1 week
}

function isDismissedAndInCooldown(settings: ClientSettings, version: string): boolean {
    const d = settings.updateDismissed;
    if (!d || d.version !== version) return false;
    return Date.now() < d.nextCheckAfter;
}

async function writeProgress(pct: number, status: string, close = false): Promise<void> {
    await Neutralino.storage.setData(STORE_UPDATE_PROGRESS, JSON.stringify({ pct, status, ...(close ? { close: true } : {}) }));
}

async function downloadAndInstallBinaryUpdate(manifest: UpdateManifest): Promise<void> {
    const operationMs = 15000;
    const safeProgress = (pct: number, status: string) => bounded(writeProgress(pct, status), operationMs, 'Could not report update progress');
    let installerId: number | undefined;
    let workDir: string | undefined;
    let handoffStarted = false;
    const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;
    try {
        const clientSettings = await bounded(readClientSettings(), operationMs, 'Could not read update settings');
        // Clear a previous completion signal before the new progress window starts polling.
        await safeProgress(0, 'Preparing...');
        await bounded(Neutralino.window.create('/update.html', withInspectorEnabled({
            title: 'Entropia Flow Update', icon: '/resources/img/appIcon.png', width: 400, height: 116,
            minWidth: 400, minHeight: 116, center: true, alwaysOnTop: true, hidden: false,
            exitProcessOnClose: false,
        } as any, clientSettings)), operationMs, 'Could not open update progress');
        const architecture = await detectWindowsArchitecture();
        const prepared = await prepareBinaryUpdate(selectBinaryUrl(manifest, architecture), safeProgress);
        workDir = prepared.workDir;
        const relay = await bounded(Neutralino.filesystem.readBinaryFile(`${prepared.extractDir}\\relay\\EntropiaFlowClient-relay.exe`), operationMs, 'Update package is incompatible with this Windows machine');
        verifyWindowsRelay(relay, architecture);
        const appDir = NL_PATH.replace(/\//g, '\\').replace(/\\+$/, '');
        const installer = `${workDir}\\install.ps1`;
        const ready = `${workDir}\\installer-ready`;
        const script = [
            `$ErrorActionPreference = 'Stop'`,
            `$extract = ${quote(prepared.extractDir)}`, `$app = ${quote(appDir)}`,
            `$work = ${quote(workDir)}`, `$ready = ${quote(ready)}`,
            `$diagnostics = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Entropia Flow\\diagnostics'`,
            `$log = Join-Path $diagnostics 'update-installer.log'`,
            `function Write-UpdateLog([string]$message) { try { New-Item -ItemType Directory -Path $diagnostics -Force | Out-Null; Add-Content -LiteralPath $log -Value ((Get-Date).ToUniversalTime().ToString('o') + ' ' + $message) } catch {} }`,
            `try {`,
            `  Write-UpdateLog 'Installer ready; waiting for clients to exit'`,
            `  [System.IO.File]::WriteAllText($ready, 'READY')`,
            `  $deadline = (Get-Date).AddSeconds(30)`,
            `  $exe = Join-Path $app 'EntropiaFlowClient.exe'`,
            `  do { $remaining = @(Get-Process -Name 'EntropiaFlowClient' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe }); if ($remaining.Count -eq 0 -or (Get-Date) -ge $deadline) { break }; Start-Sleep -Seconds 1 } while ($true)`,
            `  foreach ($candidate in $remaining) {`,
            `    $client = Get-Process -Id $candidate.Id -ErrorAction SilentlyContinue`,
            `    if ($null -ne $client -and $client.Path -eq $exe) { Write-UpdateLog ('Stopping unresponsive client process ' + $client.Id); Stop-Process -Id $client.Id -Force -ErrorAction Stop }`,
            `  }`,
            `  $deadline = (Get-Date).AddSeconds(30)`,
            `  while (@(Get-Process -Name 'EntropiaFlowClient' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe }).Count -gt 0) { if ((Get-Date) -ge $deadline) { throw 'Timed out waiting for client processes' }; Start-Sleep -Seconds 1 }`,
            `  Write-UpdateLog 'Copying update files'`,
            `  Copy-Item -Path (Join-Path $extract '*') -Destination $app -Recurse -Force`,
            `  Write-UpdateLog 'Starting updated client'`,
            `  Start-Process (Join-Path $app 'EntropiaFlowClient.exe') -WorkingDirectory $app -ErrorAction Stop`,
            `  Write-UpdateLog 'Installation complete'`,
            `  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue`,
            `} catch {`,
            `  Write-UpdateLog ('Installation failed: ' + $_.Exception.Message)`,
            `  try { Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show('The update could not finish. Check Documents\\Entropia Flow\\diagnostics\\update-installer.log and restart the client to retry.', 'Entropia Flow Update') | Out-Null } catch {}`,
            `  exit 1`,
            `}`,
        ].join('\n');
        await bounded(Neutralino.filesystem.writeFile(installer, script), operationMs, 'Could not prepare installation');
        const launching = Neutralino.os.spawnProcess(`powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "${installer}"`);
        let launcherTimedOut = false;
        void launching.then(process => { if (launcherTimedOut) void Neutralino.os.updateSpawnedProcess(process.id, 'exit').catch(() => {}); }, () => {});
        let process: { id: number };
        try { process = await bounded(launching, operationMs, 'Could not start installation'); }
        catch { launcherTimedOut = true; throw new Error('Could not start installation'); }
        installerId = process.id;
        const deadline = Date.now() + operationMs;
        let isReady = false;
        while (Date.now() < deadline) {
            try { isReady = (await bounded(Neutralino.filesystem.readFile(ready), operationMs, 'Could not confirm installation')).trim() === 'READY'; }
            catch (error) { if (!['NE_FS_FILRDER', 'NE_FS_NOPATHE'].includes((error as { code?: string })?.code ?? '')) throw new Error('Could not confirm installation'); }
            if (isReady) break;
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        if (!isReady) throw new Error('Could not confirm installation');
        const settings = await bounded(readClientSettings(), operationMs, 'Could not read update settings');
        delete settings.updateDismissed;
        await bounded(saveClientSettings(settings), operationMs, 'Could not save update settings');
        await bounded(writeProgress(100, 'Installing...', true), operationMs, 'Could not report update progress');
        handoffStarted = true;
        await Socket.exit();
        // The progress window is another client process; allow it to consume the
        // close signal so the detached installer can wait for all clients to exit.
        await new Promise(resolve => setTimeout(resolve, 700));
        await Neutralino.app.exit();
    } catch (error) {
        if (installerId !== undefined) await bounded(Neutralino.os.updateSpawnedProcess(installerId, 'exit').catch(() => {}), operationMs, 'Could not stop installation').catch(() => {});
        if (workDir) await bounded(Neutralino.filesystem.remove(workDir).catch(() => {}), operationMs, 'Could not clean up update').catch(() => {});
        _updateInProgress = false;
        const allowed = new Set(['Invalid update address', 'Temporary directory is unavailable', 'Could not locate the temporary directory',
            'Could not prepare the update', 'Could not start the update download', 'Could not monitor update progress',
            'Update download or extraction stalled. Please retry.', 'Could not start the update download. Please retry.',
            'Download or package verification failed. Check the update server and retry.', 'Could not report update progress',
            'Could not prepare installation', 'Could not start installation', 'Could not confirm installation',
            'Could not open update progress', 'Could not read update settings', 'Could not save update settings',
            'Unsupported Windows architecture', 'No update package for this Windows architecture',
            'Update package is incompatible with this Windows machine']);
        const message = error instanceof Error && allowed.has(error.message) ? error.message : 'The update could not be prepared. Check the update server and retry.';
        await safeProgress(0, `Failed: ${message}`).catch(() => {});
        await reportUpdateFailure(`${message}\n\n${handoffStarted ? 'Restart the client and retry.' : 'The current application remains available.'}`).catch(() => {});
        try { if ((await bounded(readClientSettings(), operationMs, 'Could not read update settings')).autoUpdateEnabled) startPeriodicChecks(); } catch { /* A manual retry remains available. */ }
        throw new Error(message);
    }
}

async function installResourcesUpdate(manifest: UpdateManifest): Promise<void> {
    // Download and install while the current application is still running. If it
    // fails, keep its windows, relay, and stored state available for a retry.
    try {
        await installResourceUpdate(manifest.resourcesURL);
    } catch (err: any) {
        _updateInProgress = false;
        const settings = await readClientSettings();
        if (settings.autoUpdateEnabled) startPeriodicChecks();
        const reason = err?.message || err?.code || String(err);
        await reportUpdateFailure(`The update could not be installed. The current application is still running.\n\n${reason}`).catch(() => {});
        throw err;
    }

    // Clear dismissed state so next version starts fresh
    const settings = await readClientSettings();
    delete settings.updateDismissed;
    await saveClientSettings(settings);

    // Snapshot window states, clear stale keys, then restart
    const storeWindowKeyStart = interpolate(STORE_WINDOW, '');
    const allKeys = await Neutralino.storage.getKeys();
    const windowKeys = allKeys.filter(key => key.startsWith(storeWindowKeyStart));

    // Snapshot current window data
    const windowSnapshots: { key: string; data: string }[] = [];
    for (const key of windowKeys) {
        try {
            const data = await Neutralino.storage.getData(key);
            windowSnapshots.push({ key, data });
        } catch {}
    }

    // Clear all window keys to prevent stale data
    for (const key of windowKeys) {
        await Neutralino.storage.setData(key, null!);
    }

    await Socket.exit();

    // Brief delay to let child processes finish
    await new Promise(resolve => setTimeout(resolve, 300));

    // Reset stream/settings to clean state so restarted app doesn't see the kill signal.
    // Windows have already received the kill signal and are exiting; we clear it here so
    // the fresh process doesn't accidentally kill the newly opened windows on startup.
    await Neutralino.storage.setData(STORE_STREAM, JSON.stringify({}));
    await Neutralino.storage.setData(interpolate(STORE_VER, STORE_STREAM), '0');
    await Neutralino.storage.setData(STORE_SETTINGS, JSON.stringify({}));
    await Neutralino.storage.setData(interpolate(STORE_VER, STORE_SETTINGS), '0');

    // Re-write window states with fresh timestamps
    for (const { key, data } of windowSnapshots) {
        try {
            const parsed = JSON.parse(data);
            parsed.time = Date.now();
            await Neutralino.storage.setData(key, JSON.stringify(parsed));
        } catch {}
    }

    await Neutralino.app.restartProcess();
    await Neutralino.app.exit();
}

let _dialogOpen = false;
let _updateInProgress = false;
async function checkAndNotify(): Promise<void> {
    if (_dialogOpen || _updateInProgress) return;
    const status = await checkForUpdates();

    switch (status.type) {
        case 'resources': {
            const settings = await readClientSettings();
            if (!unattendedWindowsUpdate() && isDismissedAndInCooldown(settings, status.manifest.version)) return;

            const lockOwner = await tryAcquireUpdateDialogLock();
            if (!lockOwner) return;

            _dialogOpen = true;
            try {
                const dismissCount = (settings.updateDismissed?.version === status.manifest.version)
                    ? settings.updateDismissed!.count : 0;
                let message = `A new version (${status.manifest.version}) is available. You are running ${clientVersion}.\n\nWould you like to update and restart now?`;
                if (dismissCount >= 3) {
                    message += '\n\n(You can disable auto-update checks in Settings.)';
                }
                const result = await confirmUpdateForTesting(unattendedWindowsUpdate() ? 'Windows' : '', () => Neutralino.os.showMessageBox(
                    'Update Available', message,
                    'YES_NO' as Neutralino.os.MessageBoxChoice,
                    'QUESTION' as Neutralino.os.Icon
                ));
                if (result === 'YES') {
                    await releaseUpdateDialogLock(lockOwner);
                    _updateInProgress = true;
                    stopPeriodicChecks();
                    await installResourcesUpdate(status.manifest).catch(() => {});
                } else {
                    const newCount = dismissCount + 1;
                    settings.updateDismissed = {
                        version: status.manifest.version,
                        count: newCount,
                        nextCheckAfter: Date.now() + getCooldownMs(newCount)
                    };
                    await saveClientSettings(settings);
                }
            } finally {
                _dialogOpen = false;
                await releaseUpdateDialogLock(lockOwner);
            }
            break;
        }
        case 'binary': {
            const settings = await readClientSettings();
            if (!unattendedWindowsUpdate() && isDismissedAndInCooldown(settings, status.manifest.version)) return;

            const lockOwner = await tryAcquireUpdateDialogLock();
            if (!lockOwner) return;

            _dialogOpen = true;
            try {
                const dismissCount = (settings.updateDismissed?.version === status.manifest.version)
                    ? settings.updateDismissed!.count : 0;
                let message = `A new version (${status.manifest.version}) requires a full update (new executable/relay).\nYou are running ${clientVersion}.\n\nWould you like to download and install it now?`;
                if (dismissCount >= 3) {
                    message += '\n\n(You can disable auto-update checks in Settings.)';
                }
                const result = await confirmUpdateForTesting(unattendedWindowsUpdate() ? 'Windows' : '', () => Neutralino.os.showMessageBox(
                    'Update Available', message,
                    'YES_NO' as Neutralino.os.MessageBoxChoice,
                    'QUESTION' as Neutralino.os.Icon
                ));
                if (result === 'YES') {
                    await releaseUpdateDialogLock(lockOwner);
                    _updateInProgress = true;
                    stopPeriodicChecks();
                    await downloadAndInstallBinaryUpdate(status.manifest).catch(() => {});
                } else {
                    const newCount = dismissCount + 1;
                    settings.updateDismissed = {
                        version: status.manifest.version,
                        count: newCount,
                        nextCheckAfter: Date.now() + getCooldownMs(newCount)
                    };
                    await saveClientSettings(settings);
                }
            } finally {
                _dialogOpen = false;
                await releaseUpdateDialogLock(lockOwner);
            }
            break;
        }
        case 'error':
            // Silent on startup — don't bother user with network errors
            console.warn('Startup update check failed:', status.message);
            break;
        case 'none':
            break;
    }
}

let _checkIntervalId: ReturnType<typeof setInterval> | null = null;

function startPeriodicChecks(): void {
    if (_checkIntervalId !== null) return;
    _checkIntervalId = setInterval(checkAndNotify, getCheckInterval());
}

function stopPeriodicChecks(): void {
    if (_checkIntervalId !== null) {
        clearInterval(_checkIntervalId);
        _checkIntervalId = null;
    }
}

const Updater = {
    init: async () => {
        const settings = await readClientSettings();
        if (!settings.autoUpdateEnabled) return;
        setTimeout(async () => {
            await checkAndNotify();
            startPeriodicChecks();
        }, 5000);
    },
    setDevManifestUrl: (url: string) => {
        _devManifestUrlOverride = url || undefined;
    },
    checkForUpdates,
    installResourcesUpdate,
    downloadAndInstallBinaryUpdate,
    startPeriodicChecks,
    stopPeriodicChecks,
    getClientSettings: readClientSettings,
};

export { Updater };
