import { StandaloneStorage } from './standaloneStorage';
import { StandaloneStreamStorage } from './standaloneStreamStorage';
import { decodeHTML } from '../../chrome-extension/src/common/html';

interface StreamPublisher {
    initialize(): Promise<void>;
    tick(): Promise<boolean>;
    setUsedLayouts(ids: string[]): void;
    toggleFavorite(role: string, layoutId: string): Promise<void>;
    setBackground(layoutId: string, backgroundType: number): Promise<void>;
    changeState(key: string, value: unknown): Promise<void>;
    onGameLog(message: string): Promise<void>;
}

interface StreamLibrary {
    createStandaloneStream(api: StandaloneStreamStorage, inventory: StandaloneStorage, send: (delta: any) => Promise<void>, manager?: unknown): StreamPublisher;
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
    private active = false;
    private generation = 0;

    constructor(
        private readonly load: () => Promise<StreamLibrary>,
        private readonly api: StandaloneStreamStorage,
        private readonly inventory: StandaloneStorage,
        private readonly publish: (delta: any) => Promise<void>,
        private readonly inventoryManager?: unknown,
    ) {}

    async start(): Promise<void> {
        const generation = ++this.generation;
        this.active = true;
        const library = await this.load();
        if (!this.active || generation !== this.generation) return;
        this.publisher = library.createStandaloneStream(this.api, this.inventory, async delta => {
            if (this.active) await this.publish(delta);
        }, this.inventoryManager);
        await this.publisher.initialize();
        if (!this.active || generation !== this.generation) return;
        await this.tick();
        if (!this.active || generation !== this.generation) return;
        this.timer = setInterval(() => { void this.tick(); }, 200);
    }

    async command(type: string, payload: any): Promise<boolean> {
        if (!this.active || !this.publisher) return false;
        switch (type) {
            case 'used-layouts': this.publisher.setUsedLayouts(payload); break;
            case 'toggle-favorite': await this.publisher.toggleFavorite(payload.role, payload.layoutId); break;
            case 'set-background': await this.publisher.setBackground(payload.layoutId, payload.backgroundType); break;
            case 'change-state': await this.publisher.changeState(payload.key, payload.value); break;
            case 'log': await this.publisher.onGameLog(decodeHTML(payload)); break;
            default: return false;
        }
        await this.tick();
        return true;
    }

    private async tick(): Promise<void> {
        if (!this.active || !this.publisher || this.tickPending) return;
        const publisher = this.publisher;
        const pending = (async () => { await publisher.tick(); })();
        this.tickPending = pending;
        try { await pending; }
        catch (error) { console.error('Standalone stream update failed', error); }
        finally { if (this.tickPending === pending) this.tickPending = undefined; }
    }

    async stop(): Promise<void> {
        this.active = false;
        ++this.generation;
        if (this.timer !== undefined) clearInterval(this.timer);
        this.timer = undefined;
        await this.tickPending;
        this.publisher = undefined;
    }
}

export { StandaloneStreamRuntime, loadStreamLibrary };
