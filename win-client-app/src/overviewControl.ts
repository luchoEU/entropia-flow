type ControlState = { visible: boolean; enabled: boolean; title: string };

export function overviewControlState(id: string, layouts: readonly string[], standalone: boolean, waiting: boolean): ControlState {
    if (waiting || !layouts.includes(id)) return { visible: false, enabled: false, title: 'Open layout Definition' };
    return standalone
        ? { visible: true, enabled: true, title: 'Open layout Definition' }
        : { visible: true, enabled: false, title: 'Layout Definition is available in standalone mode' };
}

export async function openCurrentOverview(id: string, open: (id: string) => Promise<void>, report: (error: unknown) => void): Promise<void> {
    try { await open(id); } catch (error) { report(error); }
}

export function focusOverviewFromToolbar(event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'preventDefault'>, toolbarFocused: boolean,
    button: Pick<HTMLButtonElement, 'hidden' | 'disabled' | 'focus'> | null): void {
    if (event.key !== 'Tab' || event.shiftKey || !toolbarFocused || !button || button.hidden || button.disabled) return;
    event.preventDefault();
    button.focus();
}
