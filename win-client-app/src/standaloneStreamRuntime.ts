import { readClientSettings } from './clientSettings';
import { writeDebug, clearConversationDebug } from './layoutDebug';
import type { StreamSavedLayout } from '../../chrome-extension/src/stream/data';
import { StandaloneStorage } from './standaloneStorage';
import { StandaloneStreamStorage } from './standaloneStreamStorage';
import { StandaloneDesignAgent, type GenerateDesign } from './standaloneDesignAgent';
import type { OverlayDesignSystems } from './overlayDesignSystems';
import { StandaloneLayoutAgent, type GenerateLayout } from './standaloneLayoutAgent';
import { decodeHTML } from '../../chrome-extension/src/common/html';
import { recordLayoutTiming } from './layoutTiming';

interface StreamPublisher {
    initialize(): Promise<void>;
    tick(): Promise<boolean>;
    refreshLayouts(): Promise<void>;
    refreshItems(): Promise<void>;
    setLayoutStyles(styles: Record<string, string>): void;
    describeVariables(layoutId: string): Promise<string>;
    overviewData(layoutId: string): Record<string, any> | undefined;
    validateLayout(id: string, layout: StreamSavedLayout): Promise<void>;
    setUsedLayouts(ids: string[]): void;
    toggleFavorite(role: string, layoutId: string): Promise<void>;
    setBackground(layoutId: string, backgroundType: number): Promise<void>;
    changeState(layoutId: string, key: string, value: unknown): Promise<void>;
    resetSession(): Promise<void>;
    onGameLog(message: string): Promise<void>;
}

interface StreamLibrary {
    createStandaloneStream(api: StandaloneStreamStorage, inventory: StandaloneStorage, send: (delta: any) => Promise<void>, manager?: unknown, viewSettings?: unknown, timing?: (stage: string, duration: number) => void): StreamPublisher;
}

function loadStreamLibrary(): Promise<StreamLibrary> {
    const existing = (window as any).StandaloneStream as StreamLibrary | undefined;
    if (existing?.createStandaloneStream) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = '/stream/standaloneStream.js';
        script.onload = () => {
            const library = (window as any).StandaloneStream as StreamLibrary | undefined;
            if (library?.createStandaloneStream) resolve(library);
            else reject(new Error('Standalone stream library is unavailable'));
        };
        script.onerror = () => reject(new Error('Could not load standalone stream library'));
        document.head.appendChild(script);
    });
}

class StandaloneStreamRuntime {
    private publisher?: StreamPublisher;
    private timer?: ReturnType<typeof setInterval>;
    private tickPending?: Promise<void>;
    private resettingSession = false;
    private active = false;
    private generation = 0;
    private readonly layoutAgents = new Map<string, StandaloneLayoutAgent>();
    private readonly voiceEdits = new Map<string, { sessionId: string }>();
    private readonly designAgents = new Map<string, StandaloneDesignAgent>();

    constructor(
        private readonly load: () => Promise<StreamLibrary>,
        private readonly api: StandaloneStreamStorage,
        private readonly inventory: StandaloneStorage,
        private readonly publish: (delta: any) => Promise<void>,
        private readonly inventoryManager?: unknown,
        private readonly generateLayout?: GenerateLayout,
        private readonly designSystems?: OverlayDesignSystems,
        private readonly generateDesign?: GenerateDesign,
        private readonly viewSettings?: unknown,
    ) {}

    async start(): Promise<void> {
        const generation = ++this.generation;
        this.active = true;
        const library = await this.load();
        if (!this.active || generation !== this.generation) return;
        this.publisher = library.createStandaloneStream(this.api, this.inventory, async delta => {
            if (this.active) await this.publish(delta);
        }, this.inventoryManager, this.viewSettings, recordLayoutTiming);
        await this.publisher.initialize();
        for (const id of Object.keys((await this.api.loadStream()).layouts)) {
            if ((await this.api.loadLayoutAgentStatus(id)).state === 'updating') await this.api.setLayoutAgentStatus(id, { state: 'ready' });
        }
        if (this.designSystems && await this.designSystems.notice() === 'Updating…') await this.designSystems.setNotice('');
        await this.refreshDesignStyles();
        if (!this.active || generation !== this.generation) return;
        await this.tick();
        if (!this.active || generation !== this.generation) return;
        this.timer = setInterval(() => { void this.tick(); }, 200);
    }

    async command(type: string, payload: any): Promise<boolean> {
        if (!this.active || !this.publisher) return false;
        switch (type) {
            case 'layout-agent-message':
            case 'voice-layout-edit':
            case 'voice-layout-record': {
                if (!this.generateLayout || typeof payload?.id !== 'string' || typeof payload?.input !== 'string') throw new Error('Layout agent is unavailable');
                let agent = this.layoutAgents.get(payload.id);
                if (!agent) {
                    const id = payload.id;
                    let statusWrites = Promise.resolve();
                    agent = new StandaloneLayoutAgent(id, this.api, this.generateLayout,
                        (state, detail) => { statusWrites = statusWrites.then(() => this.api.setLayoutAgentStatus(id, { state, detail })).catch(error => console.error('Layout agent status could not be saved', error)); },
                        async () => { await this.publisher?.refreshLayouts(); await this.tick(); },
                        async (layoutId, layout) => { if (!this.publisher) throw new Error('Standalone stream is unavailable'); await this.publisher.validateLayout(layoutId, layout); });
                    this.layoutAgents.set(id, agent);
                }
                if (type === 'voice-layout-record') {
                    if (payload.role !== 'user' && payload.role !== 'assistant') throw new Error('Invalid voice message');
                    await agent.record({ role: payload.role, text: payload.input });
                } else if (type === 'voice-layout-edit') {
                    const key = `layout:${payload.id}`; const token = { sessionId: payload.sessionId }; this.voiceEdits.set(key, token);
                    try {
                        const result = await agent.send(payload.input);
                        if (!result) throw new Error('The editing agent did not complete the request.');
                        payload.respond(result.explanation);
                    } finally { if (this.voiceEdits.get(key) === token) this.voiceEdits.delete(key); }
                } else {
                    this.voiceEdits.delete(`layout:${payload.id}`);
                    const activityId = crypto.randomUUID(); const activity = { source: 'typed', time: Date.now(), request: payload.input, status: 'pending' };
                    void (async () => {
                        const request = agent!.send(payload.input);
                        const secret = (await readClientSettings()).geminiApiKey ?? '';
                        await writeDebug(payload.id, 'activity', activityId, activity, secret).catch(() => {});
                        const result = await request;
                        await writeDebug(payload.id, 'activity', activityId, { ...activity, status: result ? 'completed' : 'failed or interrupted', result: result?.explanation }, secret).catch(() => {});
                    })();
                }
                return true;
            }
            case 'voice-layout-cancel': { const key = `layout:${payload.id}`; if (this.voiceEdits.get(key)?.sessionId === payload.sessionId) { this.voiceEdits.delete(key); this.layoutAgents.get(payload.id)?.cancel(); } return true; }
            case 'voice-design-cancel': { const key = `design:${payload.id}`; if (this.voiceEdits.get(key)?.sessionId === payload.sessionId) { this.voiceEdits.delete(key); this.designAgents.get(payload.id)?.cancel(); } return true; }
            case 'clear-layout-conversation': await this.api.saveLayoutConversation(payload.id, []); await clearConversationDebug(payload.id).catch(() => {}); break;
            case 'used-layouts': this.publisher.setUsedLayouts(payload); break;
            case 'toggle-favorite': await this.publisher.toggleFavorite(payload.role, payload.layoutId); break;
            case 'set-background': await this.publisher.setBackground(payload.layoutId, payload.backgroundType); await this.refreshDesignStyles(); break;
            case 'refined-markup': await this.api.saveRefinedMarkup(payload.name, payload.value, payload.unit); await this.publisher.refreshItems(); break;
            case 'change-state':
                if (typeof payload?.layoutId !== 'string') throw new Error('Layout is unavailable');
                await this.publisher.changeState(payload.layoutId, payload.key, payload.value); break;
            case 'dispatch':
                if (payload !== 'flowSetLast') throw new Error(`Unsupported layout action: ${String(payload)}`);
                if (this.resettingSession) throw new Error('A session reset is already in progress');
                this.resettingSession = true;
                try { await this.tickPending; await this.publisher.resetSession(); }
                finally { this.resettingSession = false; }
                break;
            case 'log': await this.publisher.onGameLog(decodeHTML(payload)); break;
            case 'create-layout': {
                const stream = await this.api.loadStream();
                await this.api.createLayout(payload.id, { ...payload.layout, author: payload.layout.author || stream.defaultAuthor || '' });
                await this.publisher.refreshLayouts(); break;
            }
            case 'import-layout': await this.api.importLayout(payload.id, payload.content); await this.publisher.refreshLayouts(); break;
            case 'clone-layout': await this.api.cloneLayout(payload.sourceId, payload.id, payload.name, payload.author, payload.lastModified); await this.publisher.refreshLayouts(); break;
            case 'delete-layout': await this.api.deleteLayout(payload.id); await this.publisher.refreshLayouts(); break;
            case 'restore-layout': await this.api.restoreLayout(payload.id); await this.publisher.refreshLayouts(); break;
            case 'permanently-delete-layout': await this.api.permanentlyDeleteLayout(payload.id); await this.publisher.refreshLayouts(); break;
            case 'apply-layout-result': await this.api.applyLayoutResult(payload.id, payload.changes); await this.publisher.refreshLayouts(); break;
            case 'undo-layout':
            case 'redo-layout':
                try {
                    if (type === 'undo-layout') await this.api.undoLayout(payload.id); else await this.api.redoLayout(payload.id);
                    await this.publisher.refreshLayouts();
                    await this.api.setLayoutAgentStatus(payload.id, { state: 'ready' });
                } catch (error) {
                    await this.api.setLayoutAgentStatus(payload.id, { state: 'error', detail: error instanceof Error ? error.message : String(error) });
                    throw error;
                }
                break;
            case 'design-agent-message':
            case 'voice-design-edit':
            case 'voice-design-record': {
                if (!this.designSystems || !this.generateDesign || typeof payload?.id !== 'string' || typeof payload?.input !== 'string') throw new Error('Design agent is unavailable');
                let agent = this.designAgents.get(payload.id);
                if (!agent) {
                    const id = payload.id; let statusWrites = Promise.resolve();
                    agent = new StandaloneDesignAgent(id, this.designSystems, this.generateDesign,
                        (state, detail) => { statusWrites = statusWrites.then(() => this.designSystems!.setNotice(state === 'error' ? `Error: ${detail}` : state === 'updating' ? 'Updating…' : 'Ready')).catch(error => console.error('Design status could not be saved', error)); },
                        async () => { await this.refreshDesignStyles(); await this.tick(); });
                    this.designAgents.set(id, agent);
                }
                if (type === 'voice-design-record') {
                    if (payload.role !== 'user' && payload.role !== 'assistant') throw new Error('Invalid voice message');
                    await agent.record({ role: payload.role, text: payload.input });
                } else if (type === 'voice-design-edit') {
                    const key = `design:${payload.id}`; const token = { sessionId: payload.sessionId }; this.voiceEdits.set(key, token);
                    try {
                        const result = await agent.send(payload.input);
                        if (!result) throw new Error('The editing agent did not complete the request.');
                        payload.respond(result.explanation);
                    } finally { if (this.voiceEdits.get(key) === token) this.voiceEdits.delete(key); }
                } else { this.voiceEdits.delete(`design:${payload.id}`); void agent.send(payload.input); }
                return true;
            }
            case 'clear-design-conversation':
                if (!this.designSystems) throw new Error('Design systems are unavailable');
                await this.designSystems.saveConversation(payload.id, []); break;
            case 'create-design-system':
                if (!this.designSystems) throw new Error('Design systems are unavailable');
                await this.designSystems.create(payload.id, payload.name); break;
            case 'clone-design-system':
                if (!this.designSystems) throw new Error('Design systems are unavailable');
                await this.designSystems.clone(payload.sourceId, payload.id, payload.name); break;
            case 'import-design-system':
                if (!this.designSystems) throw new Error('Design systems are unavailable');
                await this.designSystems.import(payload.id, payload.content); break;
            case 'delete-design-system':
                if (!this.designSystems) throw new Error('Design systems are unavailable');
                await this.designSystems.setNotice((await this.designSystems.remove(payload.id, (await this.api.loadStream()).layouts)).join(' '));
                await this.refreshDesignStyles(); break;
            case 'restore-design-system':
                if (!this.designSystems) throw new Error('Design systems are unavailable');
                await this.designSystems.restore(payload.id); break;
            case 'permanently-delete-design-system':
                if (!this.designSystems) throw new Error('Design systems are unavailable');
                await this.designSystems.permanentlyDelete(payload.id); break;
            case 'undo-design-system':
            case 'redo-design-system':
                if (!this.designSystems) throw new Error('Design systems are unavailable');
                await this.designSystems.moveHistory(payload.id, type === 'undo-design-system' ? 'undo' : 'redo');
                await this.refreshDesignStyles(); break;
            case 'select-design-system':
                if (!this.designSystems) throw new Error('Design systems are unavailable');
                await this.designSystems.setNotice((await this.designSystems.select(payload.id, (await this.api.loadStream()).layouts)).join(' '));
                await this.refreshDesignStyles(); break;
            case 'set-layout-palette':
                if (!this.designSystems) throw new Error('Design systems are unavailable');
                await this.designSystems.setPalette(payload.layoutId, payload.paletteId);
                await this.refreshDesignStyles(); break;
            case 'refresh-design-systems': await this.refreshDesignStyles(); break;
            case 'refresh-layouts': await this.publisher.refreshLayouts(); await this.refreshDesignStyles(); break;
            default: return false;
        }
        if (['create-layout', 'import-layout', 'clone-layout', 'delete-layout', 'restore-layout', 'permanently-delete-layout'].includes(type)) await this.refreshDesignStyles();
        await this.tick(true);
        return true;
    }

    async describeVariables(layoutId: string): Promise<string> {
        if (!this.active || !this.publisher) throw new Error('Standalone stream is unavailable');
        return this.publisher.describeVariables(layoutId);
    }

    overviewData(layoutId: string): Record<string, any> | undefined {
        return this.active ? this.publisher?.overviewData(layoutId) : undefined;
    }

    private async refreshDesignStyles(): Promise<void> {
        if (!this.designSystems || !this.publisher) return;
        const layouts = (await this.api.loadStream()).layouts;
        const { styles, notices } = await this.designSystems.styles(layouts);
        this.publisher.setLayoutStyles(styles);
        if (notices.length) await this.designSystems.setNotice(notices.join(' '));
    }

    private async tick(waitForPending = false): Promise<void> {
        if (waitForPending) {
            while (this.tickPending) await this.tickPending.catch(() => {});
        }
        if (!this.active || !this.publisher || this.tickPending || this.resettingSession) return;
        const publisher = this.publisher;
        const pending = (async () => { await publisher.tick(); })();
        this.tickPending = pending;
        try { await pending; }
        catch (error) { console.error('Standalone stream update failed', error); }
        finally { if (this.tickPending === pending) this.tickPending = undefined; }
    }

    async stop(): Promise<void> {
        this.active = false;
        for (const agent of this.layoutAgents.values()) agent.cancel();
        for (const agent of this.designAgents.values()) agent.cancel();
        this.designAgents.clear();
        this.layoutAgents.clear();
        ++this.generation;
        if (this.timer !== undefined) clearInterval(this.timer);
        this.timer = undefined;
        await this.tickPending;
        this.publisher = undefined;
    }
}

export { StandaloneStreamRuntime, loadStreamLibrary };
