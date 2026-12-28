import { STORE_CLIENT_SETTINGS, UPDATE_MANIFEST_DEV_URL, UPDATE_MANIFEST_URL } from "./const";

interface UpdateDismissed {
    version: string;
    count: number;
    nextCheckAfter: number;
}

interface ClientSettings {
    autoUpdateEnabled: boolean;
    updateDismissed?: UpdateDismissed;
    devManifestUrl?: string;
    devToolsEnabled?: boolean;
    gameDataDirectory?: string;
    chooserLayoutId?: string;
    conversationLayoutId?: string;
    definitionLayoutId?: string;
    operatingMode?: OperatingMode;
    chatProvider?: 'gemini' | 'openai';
    openaiApiKey?: string;
    openaiModel?: string;
    openaiVoiceModel?: string;
    geminiApiKey?: string;
    geminiModel?: string;
    geminiVoiceModel?: string;
}

type OperatingMode = 'extension' | 'standalone';

class GameDataDirectoryDisplay {
    private path = '';
    private revision = 0;
    private running = false;
    constructor(private readonly discover: () => Promise<string>, private readonly publish: (text: string) => void) {}
    set(path: string): void {
        this.path = path; this.revision++;
        this.publish(path ? `Selected folder: ${path}` : 'Automatic detection: searching…');
        if (!path) void this.refresh();
    }
    async refresh(): Promise<void> {
        if (this.path || this.running) return;
        const revision = this.revision;
        this.running = true;
        try {
            const path = await this.discover();
            if (revision === this.revision && !this.path) this.publish(path ? `Automatic detection: ${path}` : 'Automatic detection: game data unavailable');
        } catch {
            if (revision === this.revision && !this.path) this.publish('Automatic detection: game data unavailable');
        } finally { this.running = false; }
    }
}

function formatSelectedLogPath(path: string, os: string): string {
    return os === 'Windows' ? path.replace(/\//g, '\\') : path;
}

const DEFAULT_CLIENT_SETTINGS: ClientSettings = {
    autoUpdateEnabled: true,
    devToolsEnabled: false,
    operatingMode: 'extension',
    chatProvider: 'gemini',
};

function normalizeClientSettings(settings?: Partial<ClientSettings> | null): ClientSettings {
    return {
        ...DEFAULT_CLIENT_SETTINGS,
        ...(settings ?? {}),
        devToolsEnabled: settings?.devToolsEnabled === true,
        gameDataDirectory: typeof settings?.gameDataDirectory === 'string' ? settings.gameDataDirectory.trim() : '',
        chooserLayoutId: typeof settings?.chooserLayoutId === 'string' ? settings.chooserLayoutId : '',
        conversationLayoutId: typeof settings?.conversationLayoutId === 'string' ? settings.conversationLayoutId : '',
        definitionLayoutId: typeof settings?.definitionLayoutId === 'string' ? settings.definitionLayoutId : '',
        operatingMode: settings?.operatingMode === 'standalone' ? 'standalone' : 'extension',
        chatProvider: settings?.chatProvider === 'openai' ? 'openai' : 'gemini',
        openaiApiKey: typeof settings?.openaiApiKey === 'string' ? settings.openaiApiKey.trim() : '',
        openaiVoiceModel: typeof settings?.openaiVoiceModel === 'string' ? settings.openaiVoiceModel.trim() : '',
        openaiModel: typeof settings?.openaiModel === 'string' ? settings.openaiModel.trim() : '',
        geminiApiKey: typeof settings?.geminiApiKey === 'string' ? settings.geminiApiKey.trim() : '',
        geminiVoiceModel: typeof settings?.geminiVoiceModel === 'string' && settings.geminiVoiceModel.trim() ? settings.geminiVoiceModel.trim() : undefined,
        geminiModel: typeof settings?.geminiModel === 'string' && settings.geminiModel.trim() ? settings.geminiModel : undefined,
    };
}

function normalizeManifestUrl(url?: string | null): string {
    const trimmedUrl = url?.trim().replace(/\/+$/, '');
    if (!trimmedUrl) return UPDATE_MANIFEST_DEV_URL;
    return /-manifest\.json$/i.test(trimmedUrl)
        ? trimmedUrl
        : `${trimmedUrl}/update-manifest.json`;
}

function resolveManifestUrl(settings: ClientSettings, isDevMode: boolean, override?: string): string {
    const configured = settings.devManifestUrl?.trim() || override?.trim();
    return configured ? normalizeManifestUrl(configured) : isDevMode ? UPDATE_MANIFEST_DEV_URL : UPDATE_MANIFEST_URL;
}

/** The address to save from Settings; empty and default addresses are not overrides. */
function manifestOverride(input: string, isDevMode: boolean): string | undefined {
    if (!input.trim()) return undefined;
    const url = normalizeManifestUrl(input);
    return url === resolveManifestUrl({ autoUpdateEnabled: true }, isDevMode) ? undefined : url;
}

async function readClientSettings(): Promise<ClientSettings> {
    const defaults = typeof NL_OS !== 'undefined' && NL_OS === 'Darwin'
        ? { ...DEFAULT_CLIENT_SETTINGS, operatingMode: 'standalone' as const, autoUpdateEnabled: false }
        : DEFAULT_CLIENT_SETTINGS;
    try {
        const data = await Neutralino.storage.getData(STORE_CLIENT_SETTINGS);
        return normalizeClientSettings({ ...defaults, ...JSON.parse(data) });
    } catch {
        return { ...defaults };
    }
}

/** A failed read is distinguishable from a genuinely unset selection. */
async function readDefinitionSelectionFromStorage(): Promise<string | undefined> {
    try {
        const data = await Neutralino.storage.getData(STORE_CLIENT_SETTINGS);
        return normalizeClientSettings(JSON.parse(data)).definitionLayoutId ?? '';
    } catch (error) {
        return (error as { code?: string })?.code === 'NE_ST_NOSTKEX' ? '' : undefined;
    }
}

async function saveClientSettings(settings: ClientSettings): Promise<void> {
    await Neutralino.storage.setData(STORE_CLIENT_SETTINGS, JSON.stringify(normalizeClientSettings(settings)));
}

function withInspectorEnabled(options: Neutralino.window.WindowOptions, settings: ClientSettings): Neutralino.window.WindowOptions {
    return {
        ...options,
        ...(typeof NL_OS !== 'undefined' && NL_OS === 'Darwin' ? { alwaysOnTop: false } : {}),
        enableInspector: settings.devToolsEnabled === true,
    };
}

export type { ClientSettings, OperatingMode };
export {
    GameDataDirectoryDisplay,
    DEFAULT_CLIENT_SETTINGS,
    normalizeClientSettings,
    normalizeManifestUrl,
    resolveManifestUrl,
    manifestOverride,
    readClientSettings,
    readDefinitionSelectionFromStorage,
    saveClientSettings,
    withInspectorEnabled,
    formatSelectedLogPath,
};
