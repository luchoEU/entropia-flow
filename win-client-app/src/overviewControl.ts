type ControlState = { visible: boolean; enabled: boolean; title: string };

export function overviewControlState(id: string, layouts: readonly string[], standalone: boolean, waiting: boolean, readonly = false): ControlState {
    if (waiting || !layouts.includes(id)) return { visible: false, enabled: false, title: 'Open layout chat' };
    return standalone
        ? { visible: true, enabled: true, title: readonly ? 'Open layout Definition' : 'Open layout chat' }
        : { visible: true, enabled: false, title: readonly ? 'Layout Definition is available in standalone mode' : 'Layout chat is available in standalone mode' };
}

export function overviewOpenMessage(readonly: boolean): 'edit-layout' | 'open-layout-chat' {
    return readonly ? 'edit-layout' : 'open-layout-chat';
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

/** The chooser changes the current overlay rather than opening another window. */
export function setupLayoutChooserControl(button: Pick<HTMLElement, 'addEventListener'> | null, choose: () => void): void {
    button?.addEventListener('pointerdown', event => event.stopPropagation());
    button?.addEventListener('click', event => { event.stopPropagation(); choose(); });
}
