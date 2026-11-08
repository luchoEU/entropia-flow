import { getDefaultStore } from "jotai";
import { createNewSessionAtom } from "../atoms/activity";
import messagesApi from "../../services/api/messages";

export const executeStreamClickAction = (click: string, layoutId?: string) => {
    if (click.startsWith('set-local-input:')) {
        try {
            const { key, value } = JSON.parse(click.slice('set-local-input:'.length))
            if (typeof key === 'string' && typeof value === 'string') messagesApi.changeLayoutState(key, value, layoutId, true)
        } catch { /* Ignore malformed input actions. */ }
        return
    }
    if (click.startsWith('set-input:') || click.startsWith('set-state:')) {
        try {
            const isInput = click.startsWith('set-input:')
            const parsed = JSON.parse(click.slice(isInput ? 'set-input:'.length : 'set-state:'.length))
            const updates = isInput && typeof parsed.key === 'string' && typeof parsed.value === 'string' ? { [parsed.key]: parsed.value } : !isInput && parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined
            if (updates) layoutId ? messagesApi.changeLayoutState(updates, undefined, layoutId) : messagesApi.changeLayoutState(updates)
        } catch { /* Ignore malformed layout actions. */ }
        return
    }
    if (click.startsWith('set:')) {
        const remainder = click.slice(4);
        const parts = remainder.split(/[;&]/);
        const updates: Record<string, any> = {};
        for (const part of parts) {
            let cleanPart = part.trim();
            if (cleanPart.startsWith('set:')) {
                cleanPart = cleanPart.slice(4);
            }
            const index = cleanPart.indexOf('=');
            if (index !== -1) {
                const k = cleanPart.slice(0, index).trim();
                const v = cleanPart.slice(index + 1).trim();
                updates[k] = v;
            }
        }
        if (layoutId) messagesApi.changeLayoutState(updates, undefined, layoutId)
        else messagesApi.changeLayoutState(updates)
        return
    }
    if (click.startsWith('copy:')) {
        const text = click.slice(5);
        navigator.clipboard.writeText(text).catch(err => {
            console.error('Failed to copy text to clipboard:', err);
        });
        return;
    }
    switch (click) {
        case 'flowSetLast':
            getDefaultStore().set(createNewSessionAtom)
            break;
        default: {
            console.log(`Unknown click action: ${click}`);
            break;
        }
    }
};
