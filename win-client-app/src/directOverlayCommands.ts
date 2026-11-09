/** Commands whose existing window dispatcher is safe to invoke from a direct overlay. */
const local = new Set([
    'overlay-instance-request', 'overlay-geometry-request', 'hunter-item-action-request', 'refined-markup-request',
    'voice-request', 'open-layout-manager', 'open-design-system', 'create-design-system-editor', 'create-layout-editor',
    'edit-layout', 'open-layout-chat', 'assign-layout-author', 'rename-layout-from-overview', 'clone-layout-from-overview',
    'focus-or-open-layout-overlay', 'delete-layout-from-overview', 'open-layout-overlay', 'overview-closed',
    'menu', 'identify', 'overlay-focused', 'layout-changed', 'layout-closed', 'retry-standalone-stream',
]);

export function isDirectOverlayCommand(type: unknown, destination: unknown): boolean {
    if (typeof type !== 'string' || typeof destination !== 'string' || !/^[a-z][a-z0-9_-]{0,79}$/.test(type)) return false;
    if (destination === 'entropia-flow-client') return local.has(type);
    if (destination === 'chrome-extension') return true;
    return destination === 'ocr' && type === 'ocr_request';
}

/** Serialize direct and storage dispatch without poisoning later work after failure. */
export class WindowDispatchQueue {
    private pending: Promise<unknown> = Promise.resolve();
    run<T>(operation: () => Promise<T>): Promise<T> {
        const current = this.pending.catch(() => {}).then(operation);
        this.pending = current;
        return current;
    }
}

/** Keep role changes ordered without blocking independent window commands. */
export class RoleSwitchDispatcher {
    private pending: Promise<void> = Promise.resolve();
    schedule(operation: () => Promise<void>): void {
        this.pending = this.pending.catch(() => {}).then(operation).catch(error => { console.error('Role switch dispatch failed', error); });
    }
    settled(): Promise<void> { return this.pending; }
}
