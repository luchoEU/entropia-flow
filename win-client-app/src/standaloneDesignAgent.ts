import { historyIntent } from './conversationalHistory';
import type { OverlayDesignSystems, DesignSystem } from './overlayDesignSystems';

type DesignMessage = { role: 'user' | 'assistant' | 'system'; text: string };
type DesignResult = { explanation: string; action?: 'undo' | 'redo'; changes?: Partial<DesignSystem> };
type GenerateDesign = (system: DesignSystem, messages: DesignMessage[], input: string, signal: AbortSignal) => Promise<DesignResult>;

class StandaloneDesignAgent {
    private generation = 0;
    private current?: AbortController;
    private queue: Promise<void> = Promise.resolve();
    constructor(private readonly id: string, private readonly storage: OverlayDesignSystems, private readonly generate: GenerateDesign,
        private readonly status: (state: 'updating' | 'ready' | 'error', detail?: string) => void, private readonly updated: () => Promise<void>) {}
    private async serialize<T>(operation: () => Promise<T>): Promise<T> {
        const result = this.queue.then(operation); this.queue = result.then(() => {}, () => {}); return result;
    }
    cancel(): void { ++this.generation; this.current?.abort(); this.current = undefined; }
    async record(message: DesignMessage): Promise<void> {
        await this.serialize(async () => {
            const messages = await this.storage.conversation(this.id);
            messages.push(message);
            await this.storage.saveConversation(this.id, messages);
        });
    }
    async send(input: string): Promise<DesignResult | undefined> {
        if (!input.trim()) return;
        const interrupted = !!this.current; this.current?.abort();
        const abort = new AbortController(); this.current = abort; const generation = ++this.generation;
        const current = () => generation === this.generation && !abort.signal.aborted;
        this.status('updating');
        try {
            const messages = await this.serialize(async () => {
                const conversation = await this.storage.conversation(this.id);
                if (interrupted) conversation.push({ role: 'system', text: 'Previous work stopped.' });
                conversation.push({ role: 'user', text: input });
                await this.storage.saveConversation(this.id, conversation); return conversation;
            });
            if (!current()) return;
            const system = (await this.storage.load()).systems[this.id];
            if (!system || system.readonly) throw new Error('System is missing or read-only');
            const intent = historyIntent(input);
            const result: DesignResult = intent ? { action: intent, explanation: intent === 'undo' ? 'Undone.' : 'Redone.' } : await this.generate(system, messages, input, abort.signal);
            if (!current()) return;
            if (typeof result.explanation !== 'string' || (result.action && result.changes)) throw new Error('Invalid agent response');
            await this.serialize(async () => {
                if (!current()) return;
                if (result.action === 'undo' || result.action === 'redo') await this.storage.moveHistory(this.id, result.action, current);
                else if (result.action) throw new Error('Invalid history action');
                else if (result.changes) await this.storage.apply(this.id, result.changes, current);
                if (!current()) return;
                const conversation = await this.storage.conversation(this.id);
                conversation.push({ role: 'assistant', text: result.explanation });
                await this.storage.saveConversation(this.id, conversation);
                if (result.action || result.changes) await this.updated();
            });
            if (current()) this.status('ready');
            return current() ? result : undefined;
        } catch (error) {
            if (current()) this.status('error', error instanceof Error ? error.message : String(error));
        } finally { if (current()) this.current = undefined; }
    }
}
export { StandaloneDesignAgent };
export type { GenerateDesign, DesignResult, DesignMessage };
