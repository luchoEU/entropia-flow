import { describe, expect, it, beforeEach, afterEach } from "bun:test";
import {
    normalizeManifestUrl,
    resolveManifestUrl,
    manifestOverride,
    normalizeClientSettings,
    readClientSettings,
    readDefinitionSelectionFromStorage,
    saveClientSettings,
    withInspectorEnabled,
    formatSelectedLogPath,
    GameDataDirectoryDisplay,
} from "./clientSettings";

describe('client settings', () => {
    it('shows detected paths, recovers from missing data, and keeps overrides authoritative', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let discovered = '/Volumes/Game/ProgramData/entropia universe/public_users_data/dynamic_content';
        let fail = false;
        let finish!: (value: string) => void;
        let delayed = false;
        let text = '';
        const display = new GameDataDirectoryDisplay(async () => {
            if (fail) throw new Error('not found');
            if (delayed) return await new Promise<string>(resolve => { finish = resolve; });
            return discovered;
        }, value => { text = value; });
        // ============================================================================
        // ACT
        // ============================================================================
        display.set(''); await new Promise(resolve => setTimeout(resolve, 0));
        const automatic = text;
        fail = true; await display.refresh(); const missing = text;
        fail = false; discovered = '/new/game/data'; await display.refresh(); const recovered = text;
        delayed = true; const pending = display.refresh(); display.set('/selected'); finish('/old'); await pending;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(automatic).toContain('/Volumes/Game/ProgramData/entropia universe/public_users_data/dynamic_content');
        expect(missing).toBe('Automatic detection: game data unavailable');
        expect(recovered).toBe('Automatic detection: /new/game/data');
        expect(text).toBe('Selected folder: /selected');
    });
    it('defaults legacy settings to Gemini and preserves separate OpenAI settings', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const legacy = { autoUpdateEnabled: true, geminiApiKey: 'google', geminiModel: 'gemini-model' };
        // ============================================================================
        // ACT
        // ============================================================================
        const migrated = normalizeClientSettings(legacy);
        const selected = normalizeClientSettings({ ...migrated, chatProvider: 'openai', openaiApiKey: ' key ', openaiModel: ' model ' });
        const switched = normalizeClientSettings({ ...selected, chatProvider: 'gemini' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(migrated.chatProvider).toBe('gemini');
        expect(selected.openaiApiKey).toBe('key');
        expect(selected.openaiModel).toBe('model');
        expect(switched.openaiApiKey).toBe('key');
        expect(switched.geminiApiKey).toBe('google');
    });

    const originalNeutralino = (globalThis as any).Neutralino;
    const originalOs = (globalThis as any).NL_OS;

    beforeEach(() => {
        (globalThis as any).Neutralino = {
            storage: {
                getData: async () => '',
                setData: async () => undefined,
            },
        } as any;
    });

    afterEach(() => {
        (globalThis as any).Neutralino = originalNeutralino;
        (globalThis as any).NL_OS = originalOs;
    });

    it('distinguishes an unset Definition selection from a failed read', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let value = JSON.stringify({ definitionLayoutId: 'custom', openaiApiKey: 'private' });
        (globalThis as any).Neutralino.storage.getData = async () => value;
        // ============================================================================
        // ACT
        // ============================================================================
        const selected = await readDefinitionSelectionFromStorage();
        value = '{}';
        const unset = await readDefinitionSelectionFromStorage();
        (globalThis as any).Neutralino.storage.getData = async () => { throw { code: 'NE_ST_NOSTKEX' }; };
        const missing = await readDefinitionSelectionFromStorage();
        (globalThis as any).Neutralino.storage.getData = async () => { throw new Error('offline'); };
        const failed = await readDefinitionSelectionFromStorage();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([selected, unset, missing, failed]).toEqual(['custom', '', '', undefined]);
    });

    it('retains the selected chooser across settings normalization', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const saved = { autoUpdateEnabled: true, chooserLayoutId: 'my-chooser' };
        // ============================================================================
        // ACT
        // ============================================================================
        const restored = normalizeClientSettings(saved);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(restored.chooserLayoutId).toBe('my-chooser');
    });

    it('preserves Mac paths and converts selected Windows paths', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const path = '/Users/example/Entropia Universe/chat.log';

        // ============================================================================
        // ACT
        // ============================================================================
        const mac = formatSelectedLogPath(path, 'Darwin');
        const windows = formatSelectedLogPath('C:/Users/example/chat.log', 'Windows');

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(mac).toBe(path);
        expect(windows).toBe('C:\\Users\\example\\chat.log');
    });

    it('defaults a new Mac development client to standalone without automatic updates', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        (globalThis as any).NL_OS = 'Darwin';

        // ============================================================================
        // ACT
        // ============================================================================
        const settings = await readClientSettings();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(settings.operatingMode).toBe('standalone');
        expect(settings.autoUpdateEnabled).toBe(false);
    });

    it('uses a saved manifest address for packaged clients while preserving defaults', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const settings = { autoUpdateEnabled: true, devManifestUrl: 'http://10.211.55.2:9147' };
        // ============================================================================
        // ACT
        // ============================================================================
        const saved = resolveManifestUrl(settings, false);
        const production = resolveManifestUrl({ autoUpdateEnabled: true }, false);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved).toBe('http://10.211.55.2:9147/update-manifest.json');
        expect(production).toContain('raw.githubusercontent.com');
    });

    it('keeps a release manifest address and does not save the default as an override', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const release = resolveManifestUrl({ autoUpdateEnabled: true }, false);
        // ============================================================================
        // ACT
        // ============================================================================
        const normalized = normalizeManifestUrl(release);
        const untouched = manifestOverride(release, false);
        const cleared = manifestOverride('  ', false);
        const custom = manifestOverride('http://10.211.55.2:9147', false);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(normalized).toBe(release);
        expect(untouched).toBeUndefined();
        expect(cleared).toBeUndefined();
        expect(custom).toBe('http://10.211.55.2:9147/update-manifest.json');
    });

    it('defaults existing settings to extension mode and preserves standalone mode', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const existing = { autoUpdateEnabled: true };
        const standalone = { autoUpdateEnabled: true, operatingMode: 'standalone' as const };

        // ============================================================================
        // ACT
        // ============================================================================
        const oldSettings = normalizeClientSettings(existing);
        const newSettings = normalizeClientSettings(standalone);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(oldSettings.operatingMode).toBe('extension');
        expect(newSettings.operatingMode).toBe('standalone');
    });

    it('should use the complete development manifest URL by default', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const expectedUrl = 'http://127.0.0.1:9147/update-manifest.json';

        // ============================================================================
        // ACT
        // ============================================================================
        const result = normalizeManifestUrl();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toBe(expectedUrl);
    });

    it('should append the manifest filename to legacy base URLs', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const legacyBaseUrl = 'http://localhost:9147';

        // ============================================================================
        // ACT
        // ============================================================================
        const result = normalizeManifestUrl(legacyBaseUrl);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toBe('http://localhost:9147/update-manifest.json');
    });

    it('should default dev tools to disabled when the setting is missing', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const rawSettings = { autoUpdateEnabled: false };

        // ============================================================================
        // ACT
        // ============================================================================
        const result = normalizeClientSettings(rawSettings);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.autoUpdateEnabled).toBe(false);
        expect(result.devToolsEnabled).toBe(false);
    });

    it('should preserve the dev tools flag when enabled', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const rawSettings = { autoUpdateEnabled: true, devToolsEnabled: true, devManifestUrl: 'http://localhost:9147' };

        // ============================================================================
        // ACT
        // ============================================================================
        const result = normalizeClientSettings(rawSettings);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.devToolsEnabled).toBe(true);
        expect(result.devManifestUrl).toBe('http://localhost:9147');
    });

    it('keeps requested always-on-top behavior on Windows', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        (globalThis as any).NL_OS = 'Windows';
        const options = { title: 'Layout', alwaysOnTop: true } as any;
        const settings = normalizeClientSettings({});

        // ============================================================================
        // ACT
        // ============================================================================
        const result = withInspectorEnabled(options, settings);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.alwaysOnTop).toBe(true);
    });

    it('uses ordinary window ordering for Mac windows requesting always-on-top', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        (globalThis as any).NL_OS = 'Darwin';
        const options = { title: 'Layout', alwaysOnTop: true } as any;
        const settings = normalizeClientSettings({});

        // ============================================================================
        // ACT
        // ============================================================================
        const result = withInspectorEnabled(options, settings);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.alwaysOnTop).toBe(false);
        expect(options.alwaysOnTop).toBe(true);
    });

    it('should enable inspector for new windows when dev tools are enabled', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const windowOptions = { title: 'Entropia Flow Client' } as any;
        const settings = normalizeClientSettings({ devToolsEnabled: true });

        // ============================================================================
        // ACT
        // ============================================================================
        const result = withInspectorEnabled(windowOptions, settings);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.enableInspector).toBe(true);
    });

    it('should leave inspector disabled when dev tools are off', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const windowOptions = { title: 'Entropia Flow Client' } as any;
        const settings = normalizeClientSettings({ devToolsEnabled: false });

        // ============================================================================
        // ACT
        // ============================================================================
        const result = withInspectorEnabled(windowOptions, settings);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.enableInspector).toBe(false);
    });

    it('should read client settings with safe defaults when storage is empty', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        (globalThis as any).Neutralino.storage.getData = async () => { throw new Error('missing'); };

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await readClientSettings();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.autoUpdateEnabled).toBe(true);
        expect(result.devToolsEnabled).toBe(false);
    });

    it('persists, reads, and clears the Gemini key without losing other settings', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let stored = JSON.stringify({ autoUpdateEnabled: false, operatingMode: 'standalone' });
        (globalThis as any).Neutralino.storage.getData = async () => stored;
        (globalThis as any).Neutralino.storage.setData = async (_key: string, data: string) => { stored = data; };

        // ============================================================================
        // ACT
        // ============================================================================
        const initial = await readClientSettings();
        await saveClientSettings({ ...initial, geminiApiKey: '  test-key  ' });
        const saved = await readClientSettings();
        await saveClientSettings({ ...saved, geminiApiKey: '' });
        const cleared = await readClientSettings();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved.geminiApiKey).toBe('test-key');
        expect(cleared.geminiApiKey).toBe('');
        expect(cleared.autoUpdateEnabled).toBe(false);
        expect(cleared.operatingMode).toBe('standalone');
    });

    it('migrates the voice model independently and preserves other settings', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { normalizeClientSettings } = await import('./clientSettings');
        const legacy = { autoUpdateEnabled: false, geminiApiKey: 'key', geminiModel: 'gemini-2.5-flash' };
        // ============================================================================
        // ACT
        // ============================================================================
        const migrated = normalizeClientSettings(legacy);
        const changed = normalizeClientSettings({ ...migrated, geminiVoiceModel: 'gemini-3.8-live-extended-thinking' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(migrated.geminiVoiceModel).toBeUndefined();
        expect(changed.geminiVoiceModel).toBe('gemini-3.8-live-extended-thinking');
        expect(changed.geminiModel).toBe(legacy.geminiModel);
        expect(changed.geminiApiKey).toBe(legacy.geminiApiKey);
        expect(changed.autoUpdateEnabled).toBe(false);
    });

    it('starts without a Gemini model and persists a selected model', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let stored = JSON.stringify({ autoUpdateEnabled: true, geminiApiKey: 'test-key' });
        (globalThis as any).Neutralino.storage.getData = async () => stored;
        (globalThis as any).Neutralino.storage.setData = async (_key: string, data: string) => { stored = data; };

        // ============================================================================
        // ACT
        // ============================================================================
        const initial = await readClientSettings();
        await saveClientSettings({ ...initial, geminiModel: 'gemini-2.5-flash' });
        const saved = await readClientSettings();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initial.geminiModel).toBeUndefined();
        expect(saved.geminiModel).toBe('gemini-2.5-flash');
        expect(saved.geminiApiKey).toBe('test-key');
    });

    it('should persist client settings with the dev tools flag included', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let savedPayload = '';
        (globalThis as any).Neutralino.storage.setData = async (_key: string, data: string) => {
            savedPayload = data;
        };

        // ============================================================================
        // ACT
        // ============================================================================
        await saveClientSettings(normalizeClientSettings({ autoUpdateEnabled: false, devToolsEnabled: true }));

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(JSON.parse(savedPayload)).toMatchObject({
            autoUpdateEnabled: false,
            devToolsEnabled: true,
        });
    });
});
