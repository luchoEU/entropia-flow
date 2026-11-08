import { setupLiveVoice } from './liveVoiceControl';
import type { StandaloneStreamStorage } from './standaloneStreamStorage';

type VoiceStop = ReturnType<typeof setupLiveVoice>;
type ConversationMessage = { role: 'user' | 'assistant' | 'system'; text: string };
const introduction = 'Hi! Tell me what you’d like to change about this layout, and I’ll help you update it. You can also ask me questions about how the layout works.';
const progressMessages: Record<string, string> = { loading: 'Loading the layout and conversation…', request: 'Waiting for the assistant’s response…', validation: 'Validating the proposed changes…', saving: 'Saving the updated layout…' };
type Api = {
    storage(): Promise<StandaloneStreamStorage>;
    send(type: string, payload: Record<string, unknown>): Promise<void>;
    select(id: string): Promise<void> | void;
    openDefinition(id: string): Promise<void>;
    voice?: typeof setupLiveVoice;
    ready?(id: string, error?: string): void;
};

/** Connect a normal overlay template to the local conversation and voice services. */
export class ConversationController {
    private root?: HTMLElement;
    private target = '';
    private pendingSelection?: { id: string; failed: boolean; acknowledged: boolean };
    private selectionRevision = 0;
    private draft = '';
    private error = '';
    private voice?: VoiceStop;
    private voiceButton?: HTMLButtonElement;
    private voiceStatus?: HTMLElement;
    private observer?: MutationObserver;
    private timer?: ReturnType<typeof setInterval>;
    private generation = 0;
    private refreshing = false;
    private refreshAgain = false;
    private messagesKey = '';
    private messagesElement?: HTMLElement;
    private lastMessages: ConversationMessage[] = [];
    private progress?: { started: number; seenUpdating: boolean; assistantCount: number; stage: string };
    constructor(private readonly api: Api) {}

    setInitialTarget(id: string): void {
        this.selectionRevision++;
        this.pendingSelection = { id, failed: false, acknowledged: false };
    }
    confirmInitialTarget(id: string): boolean {
        if (!this.pendingSelection || this.pendingSelection.id !== id || this.pendingSelection.failed) return false;
        this.pendingSelection.acknowledged = true;
        return true;
    }

    mount(root: HTMLElement, target: string): void {
        const pending = this.pendingSelection;
        if (pending) {
            if (!pending.failed && pending.acknowledged && pending.id === target) this.pendingSelection = undefined;
            else target = pending.id;
        }
        const targetChanged = target !== this.target;
        if (targetChanged) {
            this.stopVoice(); this.target = target; this.draft = ''; this.error = ''; this.messagesKey = ''; this.lastMessages = []; this.progress = undefined; this.generation++;
        }
        this.root = root;
        root.querySelector('[data-conversation-status]')?.remove();
        const select = root.querySelector<HTMLSelectElement>('[data-conversation-target]')!;
        const definition = root.querySelector<HTMLButtonElement>('[data-conversation-definition]')!;
        const voice = root.querySelector<HTMLButtonElement>('[data-conversation-voice]')!;
        const clear = root.querySelector<HTMLButtonElement>('[data-conversation-clear]')!;
        const form = root.querySelector<HTMLFormElement>('[data-conversation-form]')!;
        const input = form.querySelector<HTMLTextAreaElement>('textarea')!;
        input.value = this.draft;
        input.oninput = () => { this.draft = input.value; };
        input.onkeydown = event => {
            if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || event.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            form.requestSubmit();
        };
        select.onchange = () => {
            const id = select.value;
            const revision = ++this.selectionRevision;
            this.error = '';
            const pending: { id: string; failed: boolean; acknowledged: boolean } = { id, failed: false, acknowledged: false };
            this.pendingSelection = pending;
            this.mount(root, id);
            void Promise.resolve().then(() => this.api.select(id)).then(() => {
                if (revision !== this.selectionRevision || this.pendingSelection !== pending) return;
                pending.acknowledged = true;
            }, error => {
                if (revision !== this.selectionRevision || this.pendingSelection !== pending) return;
                pending.failed = true;
                this.error = `Could not save layout selection: ${error instanceof Error ? error.message : String(error)}. Choose the layout again to retry.`;
                void this.refresh();
            });
        };
        definition.onclick = () => { void this.run(() => this.api.openDefinition(this.target)); };
        clear.onclick = () => { this.progress = undefined; void this.run(() => this.api.send('clear-layout-conversation', { id: this.target })); };
        voice.onclick = () => { this.ensureVoice(); this.voiceButton?.click(); this.syncVoice(); };
        form.onsubmit = event => {
            event.preventDefault(); const text = input.value.trim(); if (!text || !this.target) return;
            const targetId = this.target;
            input.value = ''; this.draft = '';
            this.progress = { started: Date.now(), seenUpdating: false, assistantCount: this.lastMessages.filter(message => message.role === 'assistant').length, stage: 'loading' };
            this.renderMessages(root, this.lastMessages, '', true);
            void this.run(async () => { try { await this.api.send('layout-agent-message', { id: targetId, input: text }); } catch (error) { if (this.target === targetId) this.progress = undefined; throw error; } });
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
        if (status) { const message = this.voiceStatus?.textContent ?? ''; status.textContent = message.startsWith('Voice stopped.') ? '' : message; }
    }
    private async run(action: () => Promise<void>): Promise<void> {
        this.error = '';
        try { await action(); } catch (error) { this.error = error instanceof Error ? error.message : String(error); }
        await this.refresh();
    }
    private renderMessages(root: HTMLElement, messages: ConversationMessage[], error: string, showIntroduction: boolean): void {
        const key = JSON.stringify([messages, error, showIntroduction, !!this.progress]);
        if (key === this.messagesKey) { this.updateProgress(root); return; }
        this.messagesKey = key;
        const box = root.querySelector<HTMLElement>('[data-conversation-messages]')!;
        box.replaceChildren();
        const append = (role: string, content: string) => {
            const row = root.ownerDocument.createElement('div'); row.className = 'conversation-message';
            const label = root.ownerDocument.createElement('strong'); label.textContent = role;
            const text = root.ownerDocument.createElement('span'); text.textContent = content;
            row.append(label, text); box.append(row);
        };
        if (showIntroduction) append('Agent', introduction);
        for (const message of messages) append(message.role === 'user' ? 'You' : message.role === 'assistant' ? 'Agent' : 'Note', message.text);
        if (error) append('Error', error);
        if (this.progress && !error) {
            const row = root.ownerDocument.createElement('div'); row.className = 'conversation-message'; row.setAttribute('role', 'status'); row.setAttribute('data-conversation-progress', ''); box.append(row);
            this.updateProgress(root);
        }
        box.scrollTop = box.scrollHeight;
    }
    private updateProgress(root: HTMLElement): void {
        const row = root.querySelector<HTMLElement>('[data-conversation-progress]');
        if (!row || !this.progress) return;
        const seconds = Math.floor((Date.now() - this.progress.started) / 1000);
        row.textContent = `${progressMessages[this.progress.stage] ?? 'Working on your request…'} ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    }
    private async refresh(): Promise<void> {
        if (!this.root) return;
        if (this.refreshing) { this.refreshAgain = true; return; }
        this.refreshing = true;
        const generation = this.generation, root = this.root, id = this.target;
        try {
            const storage = await this.api.storage();
            const stream = await storage.loadStream();
            const layout = stream.layouts[id];
            const [messages, status] = layout ? await Promise.all([storage.loadLayoutConversation(id), storage.loadLayoutAgentStatus(id)]) : [[], undefined];
            if (generation !== this.generation || root !== this.root || !root.isConnected) return;
            const select = root.querySelector<HTMLSelectElement>('[data-conversation-target]')!;
            const options = Object.entries(stream.layouts).filter(([, item]) => !item.readonly).sort((a, b) => a[1].name.localeCompare(b[1].name));
            const key = JSON.stringify(options.map(([key, value]) => [key, value.name]));
            if (select.dataset.options !== key) {
                select.replaceChildren(); const blank = root.ownerDocument.createElement('option'); blank.value = ''; blank.textContent = 'Choose a layout'; select.append(blank);
                for (const [value, item] of options) { const option = root.ownerDocument.createElement('option'); option.value = value; option.textContent = item.name; select.append(option); }
                select.dataset.options = key;
            }
            select.value = layout && !layout.readonly && !this.pendingSelection?.failed ? id : '';
            const editable = !!layout && !layout.readonly;
            root.querySelector<HTMLElement>('[data-conversation-readonly]')!.hidden = !layout?.readonly;
            root.querySelector<HTMLButtonElement>('[data-conversation-definition]')!.disabled = !layout;
            root.querySelector<HTMLElement>('[data-conversation-voice]')!.hidden = !editable;
            root.querySelector<HTMLElement>('[data-conversation-clear]')!.hidden = !editable;
            root.querySelector<HTMLElement>('[data-conversation-form]')!.hidden = !editable;
            root.querySelector<HTMLElement>('[data-conversation-voice-status]')!.hidden = !editable;
            if (!editable && this.voice) this.stopVoice();
            if (editable && layout) this.voice?.updateLayout({ name: layout.name, description: layout.description ?? '', author: layout.author ?? '', roles: layout.roles ?? [], dependencies: layout.dependencies ?? [], resizeMode: layout.resizeMode ?? 'scale' });
            const error = this.error || (!layout && id ? 'This layout is no longer available. Choose another layout.' : status?.state === 'error' ? `${status.detail ?? 'Something went wrong.'} Please try again.` : '');
            if (status?.state === 'updating') {
                this.progress ??= { started: Date.now(), seenUpdating: true, assistantCount: messages.filter(message => message.role === 'assistant').length, stage: status.detail ?? '' };
                this.progress.seenUpdating = true;
                this.progress.stage = status.detail ?? '';
            } else if (this.progress && (error || (status?.state === 'ready' && (this.progress.seenUpdating || messages.filter(message => message.role === 'assistant').length > this.progress.assistantCount)))) this.progress = undefined;
            this.lastMessages = messages;
            this.renderMessages(root, messages, error, !!id);
            this.syncVoice();
            if (id) this.api.ready?.(id, layout ? undefined : 'This layout is no longer available.');
        } catch (error) {
            if (generation === this.generation && root === this.root && root.isConnected) {
                const message = `Could not load conversation: ${error instanceof Error ? error.message : String(error)}`;
                this.progress = undefined;
                this.renderMessages(root, this.lastMessages, `${message}. Please try again.`, !!id);
                if (id) this.api.ready?.(id, message);
            }
        }
        finally { this.refreshing = false; if (this.refreshAgain) { this.refreshAgain = false; void this.refresh(); } }
    }
    private stopVoice(): void { this.voice?.(); this.voice = undefined; this.observer?.disconnect(); this.observer = undefined; this.voiceButton = undefined; this.voiceStatus = undefined; }
    dispose(): void { this.generation++; this.selectionRevision++; this.pendingSelection = undefined; this.refreshAgain = false; this.stopVoice(); if (this.timer) clearInterval(this.timer); this.timer = undefined; this.root = undefined; this.target = ''; this.draft = ''; this.messagesKey = ''; this.messagesElement = undefined; this.lastMessages = []; this.progress = undefined; }
}
