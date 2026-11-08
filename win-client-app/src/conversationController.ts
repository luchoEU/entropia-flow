import { setupLiveVoice } from './liveVoiceControl';
import type { StandaloneStreamStorage } from './standaloneStreamStorage';

type VoiceStop = ReturnType<typeof setupLiveVoice>;
type Api = {
    storage(): Promise<StandaloneStreamStorage>;
    send(type: string, payload: Record<string, unknown>): Promise<void>;
    select(id: string): void;
    openDefinition(id: string): Promise<void>;
    voice?: typeof setupLiveVoice;
};

/** Connect a normal overlay template to the local conversation and voice services. */
export class ConversationController {
    private root?: HTMLElement;
    private target = '';
    private draft = '';
    private error = '';
    private voice?: VoiceStop;
    private voiceButton?: HTMLButtonElement;
    private voiceStatus?: HTMLElement;
    private observer?: MutationObserver;
    private timer?: ReturnType<typeof setInterval>;
    private generation = 0;
    private refreshing = false;
    private messagesKey = '';
    private messagesElement?: HTMLElement;
    constructor(private readonly api: Api) {}

    mount(root: HTMLElement, target: string): void {
        const targetChanged = target !== this.target;
        if (targetChanged) {
            this.stopVoice(); this.target = target; this.draft = ''; this.error = ''; this.messagesKey = ''; this.generation++;
        }
        this.root = root;
        const select = root.querySelector<HTMLSelectElement>('[data-conversation-target]')!;
        const definition = root.querySelector<HTMLButtonElement>('[data-conversation-definition]')!;
        const voice = root.querySelector<HTMLButtonElement>('[data-conversation-voice]')!;
        const clear = root.querySelector<HTMLButtonElement>('[data-conversation-clear]')!;
        const form = root.querySelector<HTMLFormElement>('[data-conversation-form]')!;
        const input = form.querySelector<HTMLTextAreaElement>('textarea')!;
        input.value = this.draft;
        input.oninput = () => { this.draft = input.value; };
        select.onchange = () => { this.api.select(select.value); this.mount(root, select.value); };
        definition.onclick = () => { void this.run(() => this.api.openDefinition(this.target)); };
        clear.onclick = () => { void this.run(() => this.api.send('clear-layout-conversation', { id: this.target })); };
        voice.onclick = () => { this.ensureVoice(); this.voiceButton?.click(); this.syncVoice(); };
        form.onsubmit = event => {
            event.preventDefault(); const text = input.value.trim(); if (!text || !this.target) return;
            const targetId = this.target;
            input.value = ''; this.draft = '';
            void this.run(() => this.api.send('layout-agent-message', { id: targetId, input: text }));
        };
        const messagesElement = root.querySelector<HTMLElement>('[data-conversation-messages]')!;
        if (messagesElement !== this.messagesElement) { this.messagesElement = messagesElement; this.messagesKey = ''; }
        if (targetChanged) {
            definition.disabled = true; voice.hidden = true; clear.hidden = true; form.hidden = true;
            root.querySelector<HTMLElement>('[data-conversation-voice-status]')!.hidden = true;
            root.querySelector<HTMLElement>('[data-conversation-readonly]')!.hidden = true;
            messagesElement.replaceChildren();
        }
        this.syncVoice();
        if (!this.timer) this.timer = setInterval(() => { void this.refresh(); }, 1000);
        void this.refresh();
    }

    private ensureVoice(): void {
        if (this.voice) return;
        const doc = this.root!.ownerDocument;
        this.voiceButton = doc.createElement('button'); this.voiceStatus = doc.createElement('div');
        const id = this.target;
        this.voice = (this.api.voice ?? setupLiveVoice)(this.voiceButton, this.voiceStatus, 'layout', () => id,
            async () => (await this.api.storage()).loadLayoutConversation(id), async () => {
                const layout = (await (await this.api.storage()).loadStream()).layouts[id];
                if (!layout || layout.readonly) throw new Error('This layout cannot be edited.');
                return { name: layout.name, description: layout.description ?? '', author: layout.author ?? '', roles: layout.roles ?? [], dependencies: layout.dependencies ?? [], resizeMode: layout.resizeMode ?? 'scale' };
            });
        const Observer = doc.defaultView?.MutationObserver;
        if (Observer) { this.observer = new Observer(() => this.syncVoice()); this.observer.observe(this.voiceButton, { attributes: true, childList: true, subtree: true }); this.observer.observe(this.voiceStatus, { childList: true, subtree: true, characterData: true }); }
    }
    private syncVoice(): void {
        const button = this.root?.querySelector<HTMLButtonElement>('[data-conversation-voice]');
        const status = this.root?.querySelector<HTMLElement>('[data-conversation-voice-status]');
        if (button) { button.textContent = this.voiceButton?.textContent ?? 'Start voice'; button.disabled = this.voiceButton?.disabled ?? false; button.setAttribute('aria-pressed', this.voiceButton?.getAttribute('aria-pressed') ?? 'false'); button.title = 'Voice sends microphone audio and this conversation to Google while active.'; }
        if (status) status.textContent = this.voiceStatus?.textContent ?? 'Starting voice sends microphone audio and this conversation to Google.';
    }
    private async run(action: () => Promise<void>): Promise<void> {
        this.error = '';
        try { await action(); } catch (error) { this.error = error instanceof Error ? error.message : String(error); }
        await this.refresh();
    }
    private async refresh(): Promise<void> {
        if (this.refreshing || !this.root) return;
        this.refreshing = true;
        const generation = this.generation, root = this.root, id = this.target;
        try {
            const storage = await this.api.storage();
            const stream = await storage.loadStream();
            const layout = stream.layouts[id];
            const [messages, status] = layout ? await Promise.all([storage.loadLayoutConversation(id), storage.loadLayoutAgentStatus(id)]) : [[], undefined];
            if (generation !== this.generation || root !== this.root) return;
            const select = root.querySelector<HTMLSelectElement>('[data-conversation-target]')!;
            const options = Object.entries(stream.layouts).filter(([, item]) => !item.readonly).sort((a, b) => a[1].name.localeCompare(b[1].name));
            const key = JSON.stringify(options.map(([key, value]) => [key, value.name]));
            if (select.dataset.options !== key) {
                select.replaceChildren(); const blank = root.ownerDocument.createElement('option'); blank.value = ''; blank.textContent = 'Choose a layout'; select.append(blank);
                for (const [value, item] of options) { const option = root.ownerDocument.createElement('option'); option.value = value; option.textContent = item.name; select.append(option); }
                select.dataset.options = key;
            }
            select.value = layout && !layout.readonly ? id : '';
            const editable = !!layout && !layout.readonly;
            root.querySelector<HTMLElement>('[data-conversation-readonly]')!.hidden = !layout?.readonly;
            root.querySelector<HTMLButtonElement>('[data-conversation-definition]')!.disabled = !layout;
            root.querySelector<HTMLElement>('[data-conversation-voice]')!.hidden = !editable;
            root.querySelector<HTMLElement>('[data-conversation-clear]')!.hidden = !editable;
            root.querySelector<HTMLElement>('[data-conversation-form]')!.hidden = !editable;
            root.querySelector<HTMLElement>('[data-conversation-voice-status]')!.hidden = !editable;
            if (!editable && this.voice) this.stopVoice();
            if (editable && layout) this.voice?.updateLayout({ name: layout.name, description: layout.description ?? '', author: layout.author ?? '', roles: layout.roles ?? [], dependencies: layout.dependencies ?? [], resizeMode: layout.resizeMode ?? 'scale' });
            root.querySelector<HTMLElement>('[data-conversation-status]')!.textContent = this.error || (!layout ? (id ? 'This layout is no longer available. Choose another layout.' : 'Choose a layout.') : status?.state === 'error' ? `Error: ${status.detail ?? 'Please retry.'}` : status?.state === 'updating' ? 'Updating…' : 'Ready');
            const messageKey = JSON.stringify(messages);
            if (messageKey !== this.messagesKey) {
                this.messagesKey = messageKey;
                const box = root.querySelector<HTMLElement>('[data-conversation-messages]')!; box.replaceChildren();
                for (const message of messages) { const row = root.ownerDocument.createElement('div'); row.className = 'conversation-message'; const role = root.ownerDocument.createElement('strong'); role.textContent = message.role === 'user' ? 'You' : message.role === 'assistant' ? 'Agent' : 'Note'; const text = root.ownerDocument.createElement('span'); text.textContent = message.text; row.append(role, text); box.append(row); }
                box.scrollTop = box.scrollHeight;
            }
            this.syncVoice();
        } catch (error) { if (generation === this.generation && root === this.root) root.querySelector<HTMLElement>('[data-conversation-status]')!.textContent = `Could not load conversation: ${error instanceof Error ? error.message : String(error)}`; }
        finally { this.refreshing = false; }
    }
    private stopVoice(): void { this.voice?.(); this.voice = undefined; this.observer?.disconnect(); this.observer = undefined; this.voiceButton = undefined; this.voiceStatus = undefined; }
    dispose(): void { this.generation++; this.stopVoice(); if (this.timer) clearInterval(this.timer); this.timer = undefined; this.root = undefined; this.target = ''; this.draft = ''; this.messagesKey = ''; this.messagesElement = undefined; }
}
