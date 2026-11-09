import { historyIntent } from './conversationalHistory';
import { writeDebug } from './layoutDebug';
import { readClientSettings } from './clientSettings';
import type { StreamSavedLayout } from '../../chrome-extension/src/stream/data';
import type { StandaloneStreamStorage } from './standaloneStreamStorage';

type ConversationMessage = { role: 'user' | 'assistant' | 'system'; text: string };
type AgentResult = { explanation: string; action?: 'undo' | 'redo'; changes?: Partial<StreamSavedLayout> };
type GenerateLayout = (layout: StreamSavedLayout, conversation: ConversationMessage[], input: string, signal: AbortSignal, layoutId: string) => Promise<AgentResult>;
type AgentStatus = 'updating' | 'ready' | 'error';

/** Coordinates one layout's agent requests and ignores interrupted results. */
class StandaloneLayoutAgent {
    private generation = 0;
    private current?: AbortController;
    private queue: Promise<void> = Promise.resolve();

    constructor(
        private readonly id: string,
        private readonly storage: StandaloneStreamStorage,
        private readonly generate: GenerateLayout,
        private readonly status: (status: AgentStatus, detail?: string, failure?: { code: number; model: string; requestId: string }) => void,
        private readonly updated: () => Promise<void> = async () => {},
        private readonly validate: (id: string, layout: StreamSavedLayout) => Promise<void> = async () => {},
    ) {}

    private async serialize<T>(operation: () => Promise<T>): Promise<T> {
        const result = this.queue.then(operation);
        this.queue = result.then(() => {}, () => {});
        return result;
    }

    cancel(): void {
        ++this.generation;
        this.current?.abort();
        this.current = undefined;
    }

    async record(message: ConversationMessage): Promise<void> {
        await this.serialize(async () => {
            const messages = await this.storage.loadLayoutConversation(this.id);
            messages.push(message);
            await this.storage.saveLayoutConversation(this.id, messages);
        });
    }

    async send(input: string, retry = false): Promise<AgentResult | undefined> {
        if (!input.trim()) return;
        const interrupted = !!this.current;
        this.current?.abort();
        const abort = new AbortController();
        this.current = abort;
        const generation = ++this.generation;
        this.status('updating', 'loading');
        const current = () => generation === this.generation && !abort.signal.aborted;

        let stage = 'conversation persistence';
        try {
            const conversation = await this.serialize(async () => {
                const messages = await this.storage.loadLayoutConversation(this.id);
                if (interrupted) messages.push({ role: 'system', text: 'Previous work stopped.' });
                if (retry) {
                    const last = messages[messages.length - 1];
                    if (!last || last.role !== 'user' || last.text !== input) throw new Error('The conversation changed. Send your request again.');
                } else {
                    messages.push({ role: 'user', text: input });
                    await this.storage.saveLayoutConversation(this.id, messages);
                }
                return messages;
            });
            if (!current()) return;
            stage = 'layout loading';
            const layout = (await this.storage.loadStream()).layouts[this.id];
            if (!layout || layout.readonly) throw new Error('Layout is missing or read-only');
            const intent = historyIntent(input);
            stage = 'request';
            if (!intent) this.status('updating', 'request');
            const result: AgentResult = intent ? { action: intent, explanation: intent === 'undo' ? 'Undone.' : 'Redone.' } : await this.generate(layout, conversation, input, abort.signal, this.id);
            if (!current()) return;
            if (typeof result.explanation !== 'string' || (result.action && result.changes)) throw new Error('Invalid agent response');
            stage = 'layout validation';
            if (result.changes) { this.status('updating', 'validation'); await this.validate(this.id, { ...layout, ...result.changes }); }
            if (!current()) return;
            stage = 'layout persistence';
            if (result.action || result.changes) this.status('updating', 'saving');
            await this.serialize(async () => {
                if (!current()) return;
                if (result.action === 'undo') await this.storage.undoLayout(this.id, current);
                else if (result.action === 'redo') await this.storage.redoLayout(this.id, current);
                else if (result.action) throw new Error('Invalid history action');
                else if (result.changes) await this.storage.applyLayoutResult(this.id, result.changes, current);
                if (!current()) return;
                const messages = await this.storage.loadLayoutConversation(this.id);
                messages.push({ role: 'assistant', text: result.explanation });
                await this.storage.saveLayoutConversation(this.id, messages);
                if (result.action || result.changes) await this.updated();
            });
            if (current()) this.status('ready');
            return current() ? result : undefined;
        } catch (error) {
            if (current()) {
                const message = error instanceof Error ? error.message : String(error);
                let diagnosticFailed = false;
                try {
                    const settings = await readClientSettings();
                    const failure = error as { code?: unknown; status?: unknown };
                    await writeDebug(this.id, 'activity', crypto.randomUUID(), { time: Date.now(), source: 'agent', model: settings.geminiModel, stage, status: 'failed', error: { name: error instanceof Error ? error.name : 'Error', message, code: failure?.code, status: failure?.status } }, settings.geminiApiKey ?? '');
                } catch { diagnosticFailed = true; console.error('Could not save layout failure diagnostics.'); }
                const failure = error as { code?: unknown };
                const settings = await readClientSettings();
                if (current()) this.status('error', diagnosticFailed ? `${message} (Could not save diagnostics.)` : message,
                    stage === 'request' && failure?.code === 503 ? { code: 503, model: settings.geminiModel ?? '', requestId: crypto.randomUUID() } : undefined);
            }
        } finally {
            if (current()) this.current = undefined;
        }
    }
}

export { StandaloneLayoutAgent };
export type { AgentResult, AgentStatus, ConversationMessage, GenerateLayout };
