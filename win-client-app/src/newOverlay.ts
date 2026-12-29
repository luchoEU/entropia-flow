/**
 * Open one more overlay with the layout menu. Every activation is independent, so a
 * window that is slow or fails to start never blocks the next one.
 */
export function openNewOverlay(source: string, open: () => Promise<unknown>,
    log: (message: string) => unknown = message => Neutralino.debug.log(message)): Promise<void> {
    const report = (detail: string) => { try { void Promise.resolve(log(`New window from ${source}: ${detail}`)).catch(() => {}); } catch { /* Optional diagnostics. */ } };
    report('requested');
    return open().then(() => report('created'), error => {
        console.error('Could not open a new window', error);
        report(`failed: ${error instanceof Error ? error.message : JSON.stringify(error)}`);
    });
}
