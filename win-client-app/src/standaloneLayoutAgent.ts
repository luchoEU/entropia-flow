import { historyIntent } from './conversationalHistory';
import { writeDebug, updateRequestDebug } from './layoutDebug';
import { readClientSettings } from './clientSettings';
import type { StreamSavedLayout } from '../../chrome-extension/src/stream/data';
import type { StandaloneStreamStorage } from './standaloneStreamStorage';

type ConversationMessage = { role: 'user' | 'assistant' | 'system'; text: string };
type AgentResult = { explanation: string; action?: 'undo' | 'redo'; changes?: Partial<StreamSavedLayout>; edits?: { field: 'formulaJavaScript' | 'htmlTemplate' | 'cssTemplate'; oldText: string; newText: string }[]; changeMessage?: string; unfulfilledEdit?: boolean };
type GenerateLayout = (layout: StreamSavedLayout, conversation: ConversationMessage[], input: string, signal: AbortSignal, layoutId: string, requestId?: string, submittedAt?: number) => Promise<AgentResult>;
type RequestTiming = { requestId: string; submittedAt: number; receivedAt: number; retry: boolean; stages: Record<string, number>; action?: string; outcome?: string };
type AgentStatus = 'updating' | 'ready' | 'error';

function changeFormatError(result: AgentResult): string | undefined {
    const changes = result.changes;
    if (changes && (Object.prototype.hasOwnProperty.call(changes, 'changeMessage') || Object.prototype.hasOwnProperty.call(changes, 'edits'))) {
        return 'changeMessage and edits must be at the top level alongside explanation, not inside changes.';
    }
    if ((changes || result.edits !== undefined) && (typeof result.changeMessage !== 'string' || !result.changeMessage.trim() || result.changeMessage.length > 100 || /[\r\n]/.test(result.changeMessage))) {
        return 'A top-level changeMessage of 1 to 100 characters on one line is required.';
    }
}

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

    async send(input: string, retry = false, timing?: RequestTiming): Promise<AgentResult | undefined> {
        if (!input.trim()) return;
        const interrupted = !!this.current;
        this.current?.abort();
        const abort = new AbortController();
        this.current = abort;
        const generation = ++this.generation;
        this.status('updating', 'loading');
        const current = () => generation === this.generation && !abort.signal.aborted;

        let stage = 'queue';
        let stageStarted = Date.now();
        const mark = (next: string) => { if (timing) timing.stages[stage] = Date.now() - stageStarted; stage = next; stageStarted = Date.now(); };
        try {
            const conversation = await this.serialize(async () => {
                mark('conversation persistence');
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
            mark('layout loading');
            const layout = (await this.storage.loadStream()).layouts[this.id];
            if (!layout || layout.readonly) throw new Error('Layout is missing or read-only');
            const intent = historyIntent(input);
            mark('request');
            if (!intent) this.status('updating', 'request');
            let result: AgentResult = intent ? { action: intent, explanation: intent === 'undo' ? 'Undone.' : 'Redone.' } : await this.generate(layout, conversation, input, abort.signal, this.id, timing?.requestId, timing?.submittedAt);
            if (current() && result.unfulfilledEdit === true && !result.action && !result.changes && !result.edits) {
                const retryInput = 'Please make the requested edit using the available change format, or explain the specific blocker.';
                result = await this.generate(layout, [...conversation, { role: 'assistant', text: result.explanation }, { role: 'user', text: retryInput }], retryInput, abort.signal, this.id, timing?.requestId, timing?.submittedAt);
            }
            if (!current()) return;
            const formatError = changeFormatError(result);
            if (formatError) {
                const retryInput = `The response format is invalid: ${formatError} Place changeMessage and edits at the top level alongside explanation. Return the corrected JSON.`;
                result = await this.generate(layout, [...conversation, { role: 'assistant', text: JSON.stringify(result) }, { role: 'user', text: retryInput }], retryInput, abort.signal, this.id, timing?.requestId, timing?.submittedAt);
                if (!current()) return;
                if (changeFormatError(result)) throw new Error('The model could not produce a valid change response. Please retry.');
            }
            if (typeof result.explanation !== 'string' || (result.action && (result.changes || result.edits))) throw new Error('Invalid agent response');
            if (result.edits !== undefined) {
                if (!Array.isArray(result.edits) || !result.edits.length) throw new Error('Invalid targeted edits');
                const changes = { ...result.changes };
                const modified = new Set<string>();
                for (const edit of result.edits) {
                    if (!edit || !['formulaJavaScript', 'htmlTemplate', 'cssTemplate'].includes(edit.field) || typeof edit.oldText !== 'string' || !edit.oldText || typeof edit.newText !== 'string') throw new Error('Invalid targeted edit');
                    if (!modified.has(edit.field) && Object.prototype.hasOwnProperty.call(changes, edit.field)) throw new Error('A field cannot have both a replacement and targeted edits');
                    const source = modified.has(edit.field) ? changes[edit.field] : layout[edit.field];
                    if (typeof source !== 'string') throw new Error('Targeted edit field is unavailable');
                    const index = source.indexOf(edit.oldText);
                    if (index < 0 || source.indexOf(edit.oldText, index + 1) >= 0) throw new Error('Targeted edit text must match exactly once. Please retry.');
                    changes[edit.field] = source.slice(0, index) + edit.newText + source.slice(index + edit.oldText.length);
                    modified.add(edit.field);
                }
                result.changes = changes;
            }
            if (result.changes && (typeof result.changeMessage !== 'string' || !result.changeMessage.trim() || result.changeMessage.length > 100 || /[\r\n]/.test(result.changeMessage))) throw new Error('A one-line change message of at most 100 characters is required.');
            if (timing) timing.action = result.action ?? (result.changes ? 'change' : 'none');
            if (result.changes) { mark('layout validation'); this.status('updating', 'validation'); await this.validate(this.id, { ...layout, ...result.changes }); }
            if (!current()) return;
            mark('action queue');
            if (result.action || result.changes) this.status('updating', 'saving');
            await this.serialize(async () => {
                if (!current()) return;
                mark(result.action || result.changes ? 'layout persistence' : 'response persistence');
                if (result.action === 'undo') await this.storage.undoLayout(this.id, current);
                else if (result.action === 'redo') await this.storage.redoLayout(this.id, current);
                else if (result.action) throw new Error('Invalid history action');
                else if (result.changes) await this.storage.applyLayoutResult(this.id, result.changes, current, result.changeMessage, layout);
                if (!current()) return;
                if (result.action || result.changes) mark('response persistence');
                const messages = await this.storage.loadLayoutConversation(this.id);
                messages.push({ role: 'assistant', text: result.explanation });
                await this.storage.saveLayoutConversation(this.id, messages);
                if (result.action || result.changes) { mark('layout refresh'); await this.updated(); }
            });
            if (current()) this.status('ready');
            if (timing && current()) timing.outcome = 'completed';
            return current() ? result : undefined;
        } catch (error) {
            if (timing) timing.outcome = current() ? 'failed' : 'interrupted';
            if (current()) {
                const message = error instanceof Error ? error.message : String(error);
                let diagnosticFailed = false;
                try {
                    const settings = await readClientSettings();
                    const failure = error as { code?: unknown; status?: unknown };
                    const value = { time: Date.now(), source: 'agent', model: settings.chatProvider === 'openai' ? settings.openaiModel : settings.geminiModel, stage, status: 'failed', error: { name: error instanceof Error ? error.name : 'Error', message, code: failure?.code, status: failure?.status } };
                    const secret = (settings.chatProvider === 'openai' ? settings.openaiApiKey : settings.geminiApiKey) ?? '';
                    if (timing) await updateRequestDebug(this.id, timing.requestId, 'main', 'failure', value, timing.submittedAt, secret);
                    else await writeDebug(this.id, 'activity', crypto.randomUUID(), value, secret);
                } catch { diagnosticFailed = true; console.error('Could not save layout failure diagnostics.'); }
                const failure = error as { code?: unknown };
                const settings = await readClientSettings();
                if (current()) this.status('error', diagnosticFailed ? `${message} (Could not save diagnostics.)` : message,
                    stage === 'request' && settings.chatProvider !== 'openai' && failure?.code === 503 ? { code: 503, model: settings.geminiModel ?? '', requestId: crypto.randomUUID() } : undefined);
            }
        } finally {
            if (timing) { timing.stages[stage] = Date.now() - stageStarted; timing.outcome ??= 'interrupted'; }
            if (current()) this.current = undefined;
        }
    }
}

export { StandaloneLayoutAgent };
export type { AgentResult, AgentStatus, ConversationMessage, GenerateLayout, RequestTiming };
