import { listOpenAIModels } from './openaiModels';
import { chooserSettingsChoices, customizationLayoutChoices, LayoutSelectionWriter } from './menuLayout';
import { initMacMenu } from './macMenu';
import { closeEditorWindow } from './clientPlatform';
import { accountRefreshCountdown, type CountdownState } from './accountRefreshCountdown';
import { applyAccountControls, refreshVisible } from "./accountControls";
import { GeminiKeyAutosave, GeminiModelSelector, listGeminiModels } from "./geminiModels";
import { STORE_SETTINGS, STORE_STREAM } from "./const";
import { receiveUpdates, sendMessageToMain } from "./messages";
import { createDesktopShortcut } from "./shortcut";
import { copyTextToClipboard } from "./utils";
import { formatSelectedLogPath, normalizeManifestUrl, readClientSettings, saveClientSettings } from "./clientSettings";

const chooserLayout = document.getElementById('chooserLayout') as HTMLSelectElement;
const chooserStatus = document.getElementById('chooserLayoutStatus') as HTMLElement;
const layoutSettingWrites = new LayoutSelectionWriter(readClientSettings, saveClientSettings);
function saveLayoutChoice(setting: 'chooserLayoutId' | 'conversationLayoutId' | 'definitionLayoutId', value: string): Promise<void> {
    return layoutSettingWrites.save(setting, value);
}
let selectedChooser = '';
let layoutSettingsLoaded = false;
let chooserRevision = 0, chooserFailed = '', chooserNotice = '';
let lastChooserPayload: any;
function updateChooserChoices(payload: any): void {
    const layouts = payload?.layouts;
    if (!chooserLayout || !layouts || typeof layouts !== 'object') return;
    lastChooserPayload = payload;
    for (const control of customizationControls) control.refresh(layouts);
    const choices = chooserSettingsChoices(layouts, selectedChooser);
    if (layoutSettingsLoaded && !choices.selected) { ++chooserRevision; chooserFailed = ''; chooserNotice = ''; layoutSettingWrites.cancel('chooserLayoutId'); }
    if (layoutSettingsLoaded && choices.selected && choices.selected !== selectedChooser && choices.selected !== chooserFailed) {
        const previous = selectedChooser, value = choices.selected, revision = ++chooserRevision;
        selectedChooser = value;
        chooserNotice = choices.unavailable ? 'Previous chooser unavailable; selected the first available layout.' : '';
        void saveLayoutChoice('chooserLayoutId', value).catch(() => {
            if (revision !== chooserRevision) return;
            selectedChooser = previous; chooserFailed = value;
            chooserNotice = 'Could not save the automatic chooser selection. Select a layout to retry.';
            chooserStatus.textContent = chooserNotice;
            if (!Array.from(chooserLayout.options).some(option => !option.value)) chooserLayout.prepend(new Option('Select a chooser layout', ''));
            chooserLayout.value = '';
        });
    }
    chooserLayout.replaceChildren(...choices.options.map(option => new Option(option.label, option.id)));
    chooserLayout.value = choices.selected;
    if (chooserFailed && chooserFailed === choices.selected) {
        if (!Array.from(chooserLayout.options).some(option => !option.value)) chooserLayout.prepend(new Option('Select a chooser layout', ''));
        chooserLayout.value = '';
    }
    chooserLayout.disabled = !layoutSettingsLoaded || choices.options.every(option => !option.id);
    chooserStatus.textContent = chooserNotice || (!choices.selected ? 'No chooser layouts available.' : '');
}
chooserLayout?.addEventListener('change', async () => {
    ++chooserRevision; chooserFailed = ''; chooserNotice = '';
    try { selectedChooser = chooserLayout.value; await saveLayoutChoice('chooserLayoutId', selectedChooser); chooserStatus.textContent = 'Chooser saved.'; }
    catch { chooserStatus.textContent = 'Could not save chooser selection.'; }
});
const customizationControls = (['chat', 'definition'] as const).map(kind => {
    const id = kind === 'chat' ? 'conversationLayout' : 'definitionLayout';
    const field = document.getElementById(id) as HTMLSelectElement | null;
    const status = document.getElementById(`${id}Status`);
    const setting: 'conversationLayoutId' | 'definitionLayoutId' = kind === 'chat' ? 'conversationLayoutId' : 'definitionLayoutId';
    let selected = '';
    let revision = 0, failed = '', notice = '';
    const refresh = (layouts: Record<string, any>) => {
        if (!field || !status) return;
        const choices = customizationLayoutChoices(layouts, selected, kind);
        if (layoutSettingsLoaded && !choices.selected) { ++revision; failed = ''; notice = ''; layoutSettingWrites.cancel(setting); }
        if (layoutSettingsLoaded && choices.selected && choices.selected !== selected && choices.selected !== failed) {
            const previous = selected, value = choices.selected, current = ++revision;
            selected = value;
            notice = choices.unavailable ? 'Previous selection unavailable; selected the first available layout.' : '';
            void saveLayoutChoice(setting, value).catch(() => {
                if (current !== revision) return;
                selected = previous; failed = value; notice = 'Could not save the automatic selection. Select a layout to retry.';
                status.textContent = notice;
                if (!Array.from(field.options).some(option => !option.value)) field.prepend(new Option('Select a layout', ''));
                field.value = '';
            });
        }
        field.replaceChildren(...choices.options.map(option => new Option(option.label, option.id)));
        field.value = choices.selected; field.disabled = !layoutSettingsLoaded || !choices.options.length;
        if (failed && failed === choices.selected) {
            if (!Array.from(field.options).some(option => !option.value)) field.prepend(new Option('Select a layout', ''));
            field.value = '';
        }
        status.textContent = notice || (!choices.selected ? 'No matching layout is available.' : '');
    };
    field?.addEventListener('change', () => { void (async () => {
        ++revision; failed = ''; notice = '';
        try { selected = field.value; await saveLayoutChoice(setting, selected); if (status) status.textContent = 'Layout saved.'; }
        catch { if (status) status.textContent = 'Could not save layout selection.'; }
    })(); });
    return { setting, refresh, setSelected: (value: string) => { selected = value; } };
});

const logPathElement = document.getElementById('logPath');
const logPathFileElement = document.getElementById('logPathFile');
const logPathStatusElement = document.getElementById('logPathStatus');
const wsUriElement = document.getElementById('wsUri');
const wsStatusElement = document.getElementById('wsStatus');
const extStatusElement = document.getElementById('extStatus');
const wsPortElement = document.getElementById('wsPort') as HTMLInputElement;
const accountSettings = document.getElementById('accountSettings') as HTMLElement;
const accountStatus = document.getElementById('accountStatus') as HTMLElement;
const accountLastUpdate = document.getElementById('accountLastUpdate') as HTMLElement;
const accountNextRefresh = document.getElementById('accountNextRefresh') as HTMLElement;
let currentAccount: CountdownState | undefined;
function updateAccountCountdown() {
    if (!accountNextRefresh) return;
    const text = accountRefreshCountdown(currentAccount, Date.now());
    accountNextRefresh.textContent = text; accountNextRefresh.hidden = !text;
}
const countdownTimer = setInterval(updateAccountCountdown, 1000);
const accountSignIn = document.getElementById('accountSignIn') as HTMLButtonElement;
const accountSignOut = document.getElementById('accountSignOut') as HTMLButtonElement;
const accountRefresh = document.getElementById('accountRefresh') as HTMLButtonElement;
const accountMonitoring = document.getElementById('accountMonitoring') as HTMLInputElement;
const accountInterval = document.getElementById('accountInterval') as HTMLInputElement;

async function loadSettings(payload: any) {
    try {
        if (payload?.log && logPathFileElement && logPathStatusElement) {
            logPathFileElement.textContent = payload.log.path;
            logPathStatusElement.textContent = payload.log.status;
        }
        if (payload?.ws && wsUriElement && wsStatusElement && extStatusElement && wsPortElement) {
            if (wsPortElement.value === '') {
                wsPortElement.value = payload.ws.port;
            }
            wsUriElement.textContent = payload.ws.uri;
            wsStatusElement.textContent = payload.ws.clientStatus;
            extStatusElement.textContent = payload.ws.extensionStatus;
        }
        if (payload?.account && accountStatus) {
            const account = payload.account;
            currentAccount = account; updateAccountCountdown();
            const label = account.status === 'signing-in' ? 'Signing in…'
                : account.status === 'sign-in-required' ? 'Sign in required'
                : account.status === 'refreshing' ? 'Refreshing inventory…'
                : account.status === 'waiting' ? 'Waiting for next refresh'
                : account.status === 'connected' ? 'Connected'
                : account.status === 'paused' ? 'Monitoring paused'
                : account.status === 'error' ? 'Refresh failed'
                : 'Signed out';
            accountStatus.textContent = [label, account.avatar, account.message].filter(Boolean).join(' — ');
            accountLastUpdate.textContent = account.lastUpdated ? `Last inventory: ${new Date(account.lastUpdated).toLocaleString()}` : 'No inventory synced yet.';
            applyAccountControls(accountSignIn, accountSignOut, account);
            accountRefresh.hidden = !refreshVisible(account);
            accountRefresh.disabled = !account.avatar || !account.monitoring || ['signing-in', 'refreshing', 'sign-in-required'].includes(account.status);
            accountMonitoring.checked = account.monitoring === true;
            if (document.activeElement !== accountInterval) accountInterval.value = String(account.intervalSeconds ?? 60);
        }
    } catch (err) {
        console.warn('Could not load settings', err);
    }
}

async function selectLogFile() {
    const defaultPath = logPathFileElement?.textContent;
    if (!defaultPath) return;

    const entries = await Neutralino.os.showOpenDialog('Select the Log File', {
        defaultPath,
        filters: [
            {name: 'Log file', extensions: ['log']},
            {name: 'All files', extensions: ['*']}
        ]
    });
    if (entries.length > 0 && logPathElement) {
        logPathElement.textContent = formatSelectedLogPath(entries[0], NL_OS);
        saveSettings();
    }
}

async function saveSettings() {
    const logPath = logPathElement?.textContent?.trim();
    const wsPort = wsPortElement?.value?.trim();
    sendMessageToMain('set-settings', { logPath, wsPort });
}

initMacMenu(false);
Neutralino.init();
if (NL_OS === 'Darwin') {
    document.getElementById('updateSettings')?.setAttribute('hidden', '');
    document.getElementById('shortcutSettings')?.setAttribute('hidden', '');
}
let _settingsIntervalId: ReturnType<typeof setInterval>;
let _chooserIntervalId: ReturnType<typeof setInterval>;
Neutralino.events.on('ready', () => {
    _chooserIntervalId = receiveUpdates(STORE_STREAM, 500, updateChooserChoices);
    _settingsIntervalId = receiveUpdates(STORE_SETTINGS, 500, (payload: any) => {
        if (payload?.kill) {
            void closeEditorWindow(NL_OS, Number(NL_PID), async () => {}, async command => {
                const result = await Neutralino.os.execCommand(command);
                if (typeof result.exitCode === 'number' && result.exitCode !== 0) throw new Error('Could not terminate Settings');
            }, () => Neutralino.app.exit()).catch(error => console.error('Could not close Settings', error));
        } else {
            loadSettings(payload);
        }
    });
});

window.addEventListener('beforeunload', () => {
    if (_settingsIntervalId) clearInterval(_settingsIntervalId);
    if (_chooserIntervalId) clearInterval(_chooserIntervalId);
    clearInterval(countdownTimer);
});


document.getElementById('copyLogPathButton')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    copyTextToClipboard(logPathFileElement?.textContent, 'copyLogPathPopup');
});
document.getElementById('copyWsUriButton')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    copyTextToClipboard(wsUriElement?.textContent, 'copyWsUriPopup');
});
wsPortElement?.addEventListener('change', saveSettings);
document.getElementById('selectLogPathButton')?.addEventListener('click', selectLogFile);
document.getElementById('createShortcutBtn')?.addEventListener('click', () => {
    const status = document.getElementById('shortcutStatus')!;
    status.textContent = 'Creating shortcut…';
    void createDesktopShortcut().then(message => { status.textContent = message; }).catch(error => {
        status.textContent = error instanceof Error ? error.message : 'Could not create the shortcut.';
    });
});

// Auto-update checkbox and dev manifest URL
const autoUpdateCheckbox = document.getElementById('autoUpdateCheckbox') as HTMLInputElement;
const devToolsCheckbox = document.getElementById('devToolsCheckbox') as HTMLInputElement;
const devManifestUrlInput = document.getElementById('devManifestUrl') as HTMLInputElement;
const devManifestUrlDisplay = document.getElementById('devManifestUrlDisplay') as HTMLElement;
const devManifestUrlText = document.getElementById('devManifestUrlText') as HTMLElement;
const operatingMode = document.getElementById('operatingMode') as HTMLSelectElement;
const modeStatus = document.getElementById('modeStatus') as HTMLElement;
const geminiApiKey = document.getElementById('geminiApiKey') as HTMLInputElement;
const geminiApiKeyStatus = document.getElementById('geminiApiKeyStatus') as HTMLElement;
const geminiModel = document.getElementById('geminiModel') as HTMLSelectElement;
const geminiModelStatus = document.getElementById('geminiModelStatus') as HTMLElement;
const refreshGeminiModels = document.getElementById('refreshGeminiModels') as HTMLButtonElement;
const modelSelector = new GeminiModelSelector(geminiModel, geminiModelStatus, refreshGeminiModels);
const geminiVoiceModel = document.getElementById('geminiVoiceModel') as HTMLSelectElement;
const geminiVoiceModelStatus = document.getElementById('geminiVoiceModelStatus') as HTMLElement;
const refreshGeminiVoiceModels = document.getElementById('refreshGeminiVoiceModels') as HTMLButtonElement;
const voiceSelector = new GeminiModelSelector(geminiVoiceModel, geminiVoiceModelStatus, refreshGeminiVoiceModels,
    key => listGeminiModels(key, fetch, 'voice'), 'gemini-3.8-live', 'voice');
refreshGeminiModels.addEventListener('click', () => { void voiceSelector.refreshForKey(geminiApiKey.value.trim()); });
refreshGeminiVoiceModels.addEventListener('click', () => { void modelSelector.refreshForKey(geminiApiKey.value.trim()); });
let geminiSettingsWrites: Promise<void> = Promise.resolve();
function updateGeminiSettings(change: { geminiApiKey?: string; geminiModel?: string; geminiVoiceModel?: string; chatProvider?: 'gemini' | 'openai'; openaiApiKey?: string; openaiModel?: string; openaiVoiceModel?: string }): Promise<void> {
    const write = geminiSettingsWrites.then(async () => {
        const settings = await readClientSettings();
        await saveClientSettings({ ...settings, ...change });
    });
    geminiSettingsWrites = write.catch(() => {});
    return write;
}
const keyAutosave = new GeminiKeyAutosave(geminiApiKey, geminiApiKeyStatus,
    key => updateGeminiSettings({ geminiApiKey: key }),
    key => { if (chatProvider.value !== 'openai') { void modelSelector.refreshForKey(key); void voiceSelector.refreshForKey(key); } },
    () => { modelSelector.invalidate(); voiceSelector.invalidate(); });

const chatProvider = document.getElementById('chatProvider') as HTMLSelectElement;
const openaiApiKey = document.getElementById('openaiApiKey') as HTMLInputElement;
const openaiKeyStatus = document.getElementById('openaiApiKeyStatus') as HTMLElement;
const openaiModel = document.getElementById('openaiModel') as HTMLSelectElement;
const openaiVoiceModel = document.getElementById('openaiVoiceModel') as HTMLSelectElement;
const chatProviderStatus = document.getElementById('chatProviderStatus') as HTMLElement;
const openaiSelector = new GeminiModelSelector(openaiModel, document.getElementById('openaiModelStatus') as HTMLElement, document.getElementById('refreshOpenaiModels') as HTMLButtonElement, key => listOpenAIModels(key), '', 'chat', 'OpenAI');
const openaiVoiceSelector = new GeminiModelSelector(openaiVoiceModel, document.getElementById('openaiVoiceModelStatus') as HTMLElement, document.getElementById('refreshOpenaiVoiceModels') as HTMLButtonElement, key => listOpenAIModels(key, fetch, 'voice'), '', 'voice', 'OpenAI');
const openaiKeyAutosave = new GeminiKeyAutosave(openaiApiKey, openaiKeyStatus,
    key => updateGeminiSettings({ openaiApiKey: key }),
    key => { if (chatProvider.value === 'openai') { void openaiSelector.refreshForKey(key); void openaiVoiceSelector.refreshForKey(key); } },
    () => { openaiSelector.invalidate(); openaiVoiceSelector.invalidate(); });
let providerSettingsEdited = false;
function showProvider() {
    (document.getElementById('googleModelSettings') as HTMLElement).hidden = chatProvider.value === 'openai';
    (document.getElementById('openaiModelSettings') as HTMLElement).hidden = chatProvider.value !== 'openai';
}
chatProvider.addEventListener('change', () => {
    providerSettingsEdited = true; showProvider();
    modelSelector.invalidate(); voiceSelector.invalidate(); openaiSelector.invalidate(); openaiVoiceSelector.invalidate();
    if (chatProvider.value === 'openai') { void openaiSelector.refreshForKey(openaiApiKey.value.trim()); void openaiVoiceSelector.refreshForKey(openaiApiKey.value.trim()); }
    else { void modelSelector.refreshForKey(geminiApiKey.value.trim()); void voiceSelector.refreshForKey(geminiApiKey.value.trim()); }
    chatProvider.disabled = true;
    void updateGeminiSettings({ chatProvider: chatProvider.value === 'openai' ? 'openai' : 'gemini' }).then(() => { chatProviderStatus.textContent = ''; }, async () => {
        const settings = await readClientSettings(); chatProvider.value = settings.chatProvider ?? 'gemini'; showProvider();
        chatProviderStatus.textContent = 'Could not save provider. Select it again to retry.';
    }).finally(() => { chatProvider.disabled = false; });
});
for (const [element, selector, status, field] of [
    [openaiModel, openaiSelector, 'openaiModelStatus', 'openaiModel'],
    [openaiVoiceModel, openaiVoiceSelector, 'openaiVoiceModelStatus', 'openaiVoiceModel'],
] as const) element.addEventListener('change', () => {
    const value = element.value; element.disabled = true;
    void updateGeminiSettings({ [field]: value }).then(() => { selector.setSavedModel(value); (document.getElementById(status) as HTMLElement).textContent = ''; }, async () => {
        const settings = await readClientSettings(); element.value = settings[field] ?? '';
        (document.getElementById(status) as HTMLElement).textContent = 'Could not save the model. Select it again to retry.';
    }).finally(() => { element.disabled = false; });
});
document.getElementById('getOpenaiApiKey')?.addEventListener('click', async () => {
    try { await Neutralino.os.open('https://platform.openai.com/api-keys'); }
    catch { openaiKeyStatus.textContent = 'Visit https://platform.openai.com/api-keys to create a key.'; }
});

function updateUrlDisplay(url: string) {
    devManifestUrlText.textContent = normalizeManifestUrl(url);
}

async function loadClientSettings() {
    try {
        const settings = await readClientSettings();
        if (!providerSettingsEdited) {
            chatProvider.value = settings.chatProvider ?? 'gemini';
            showProvider();
        }
        if (!openaiKeyAutosave.hasEdits) {
            openaiApiKey.value = settings.openaiApiKey ?? '';
            openaiSelector.setSavedModel(settings.openaiModel ?? ''); openaiVoiceSelector.setSavedModel(settings.openaiVoiceModel ?? '');
            if (chatProvider.value === 'openai') { void openaiSelector.refresh(settings.openaiApiKey ?? '', settings.openaiModel ?? ''); void openaiVoiceSelector.refresh(settings.openaiApiKey ?? '', settings.openaiVoiceModel ?? ''); }
        }
        if (!keyAutosave.hasEdits) {
            geminiApiKey.value = settings.geminiApiKey ?? '';
            modelSelector.setSavedModel(settings.geminiModel ?? 'gemini-3.8-flash'); voiceSelector.setSavedModel(settings.geminiVoiceModel ?? 'gemini-3.8-live');
            if (chatProvider.value !== 'openai') { void modelSelector.refresh(settings.geminiApiKey ?? '', settings.geminiModel ?? 'gemini-3.8-flash'); void voiceSelector.refresh(settings.geminiApiKey ?? '', settings.geminiVoiceModel ?? 'gemini-3.8-live'); }
        }
        selectedChooser = settings.chooserLayoutId ?? '';
        for (const control of customizationControls) control.setSelected(settings[control.setting] ?? '');
        layoutSettingsLoaded = true;
        if (lastChooserPayload) updateChooserChoices(lastChooserPayload);
        if (operatingMode) operatingMode.value = settings.operatingMode ?? 'extension';
        if (accountSettings) accountSettings.hidden = settings.operatingMode !== 'standalone';
        if (modeStatus) modeStatus.textContent = settings.operatingMode === 'standalone'
            ? 'Using standalone mode.' : 'Using the extension connection.';
        if (autoUpdateCheckbox) {
            autoUpdateCheckbox.checked = settings.autoUpdateEnabled !== false;
        }
        if (devToolsCheckbox) {
            devToolsCheckbox.checked = settings.devToolsEnabled === true;
        }
        const url = normalizeManifestUrl(settings.devManifestUrl);
        devManifestUrlInput.value = url;
        updateUrlDisplay(url);
    } catch {
        // No settings yet — default to enabled and use the development manifest.
        if (autoUpdateCheckbox) autoUpdateCheckbox.checked = true;
        devManifestUrlInput.value = normalizeManifestUrl();
        updateUrlDisplay(normalizeManifestUrl());
    }
}
loadClientSettings();

document.getElementById('getGeminiApiKey')?.addEventListener('click', async () => {
    try {
        await Neutralino.os.open('https://aistudio.google.com/app/apikey');
    } catch {
        geminiApiKeyStatus.textContent = 'Could not open Google AI Studio. Visit https://aistudio.google.com/app/apikey.';
    }
});
geminiModel?.addEventListener('change', async () => {
    const selected = geminiModel.value;
    geminiModel.disabled = true;
    try {
        await updateGeminiSettings({ geminiModel: selected });
        modelSelector.setSavedModel(selected);
        geminiModelStatus.textContent = '';
    } catch {
        geminiModelStatus.textContent = 'Could not save the model. Please try again.';
        const settings = await readClientSettings();
        geminiModel.value = settings.geminiModel ?? 'gemini-3.8-flash';
    } finally {
        geminiModel.disabled = false;
    }
});

geminiVoiceModel?.addEventListener('change', async () => {
    const selected = geminiVoiceModel.value;
    geminiVoiceModel.disabled = true;
    try {
        await updateGeminiSettings({ geminiVoiceModel: selected });
        voiceSelector.setSavedModel(selected);
        geminiVoiceModelStatus.textContent = '';
    } catch {
        geminiVoiceModelStatus.textContent = 'Could not save the model. Please try again.';
        const settings = await readClientSettings();
        geminiVoiceModel.value = settings.geminiVoiceModel ?? 'gemini-3.8-live';
    } finally {
        geminiVoiceModel.disabled = false;
    }
});

accountSignIn?.addEventListener('click', () => { void sendMessageToMain('account-sign-in', {}); });
accountSignOut?.addEventListener('click', () => { void sendMessageToMain('account-sign-out', {}); });
accountRefresh?.addEventListener('click', () => { void sendMessageToMain('account-refresh', {}); });
accountMonitoring?.addEventListener('change', () => {
    void sendMessageToMain('account-monitoring', { enabled: accountMonitoring.checked });
});
accountInterval?.addEventListener('change', () => {
    const seconds = Number(accountInterval.value);
    if (!Number.isFinite(seconds) || seconds < 60) {
        accountStatus.textContent = 'The refresh interval must be at least 60 seconds.';
        return;
    }
    void sendMessageToMain('account-interval', { seconds });
});

operatingMode?.addEventListener('change', async () => {
    const previous = await readClientSettings();
    const selected = operatingMode.value === 'standalone' ? 'standalone' : 'extension';
    if (selected === previous.operatingMode) return;
    operatingMode.disabled = true;
    modeStatus.textContent = 'Restarting client…';
    try {
        await saveClientSettings({ ...previous, operatingMode: selected });
        await sendMessageToMain('restart-for-mode', {});
    } catch {
        await saveClientSettings(previous).catch(() => {});
        operatingMode.value = previous.operatingMode ?? 'extension';
        operatingMode.disabled = false;
        modeStatus.textContent = 'Could not change the mode. Please try again.';
    }
});

devManifestUrlDisplay?.addEventListener('click', () => {
    devManifestUrlDisplay.style.display = 'none';
    devManifestUrlInput.style.display = '';
    devManifestUrlInput.focus();
});

async function saveDevManifestUrl() {
    const url = normalizeManifestUrl(devManifestUrlInput.value);
    devManifestUrlInput.style.display = 'none';
    devManifestUrlDisplay.style.display = '';
    updateUrlDisplay(url);
    try {
        const settings = await readClientSettings();
        settings.devManifestUrl = url;
        await saveClientSettings(settings);
    } catch (err) {
        console.warn('Failed to save dev manifest URL', err);
    }
    sendMessageToMain('set-dev-manifest-url', { url });
}

devManifestUrlInput?.addEventListener('change', saveDevManifestUrl);
devManifestUrlInput?.addEventListener('blur', saveDevManifestUrl);
devManifestUrlInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') devManifestUrlInput.blur();
});

autoUpdateCheckbox?.addEventListener('change', async () => {
    const enabled = autoUpdateCheckbox.checked;
    try {
        const settings = await readClientSettings();
        settings.autoUpdateEnabled = enabled;
        await saveClientSettings(settings);
    } catch (err) {
        console.warn('Failed to save auto-update setting', err);
    }
    sendMessageToMain('set-auto-update', { enabled });
});

devToolsCheckbox?.addEventListener('change', async () => {
    const enabled = devToolsCheckbox.checked;
    try {
        const settings = await readClientSettings();
        settings.devToolsEnabled = enabled;
        await saveClientSettings(settings);
    } catch (err) {
        console.warn('Failed to save DevTools setting', err);
    }
});
