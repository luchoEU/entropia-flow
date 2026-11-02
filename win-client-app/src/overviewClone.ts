/** The copy may have been created even though confirmation was not received. */
export class CloneOutcomeUnknown extends Error {}

/** Runs one clone at a time and distinguishes creation failure from opening failure. */
export class OverviewClone {
    private busy = false;
    constructor(
        private readonly clone: () => Promise<string>,
        private readonly open: (id: string) => Promise<void>,
        private readonly report: (message: string) => void,
        private readonly setBusy: (busy: boolean) => void,
        private readonly select: (id: string) => Promise<void> = async () => {},
        private readonly closeOriginal: () => Promise<void> = async () => {},
    ) {}
    async run(): Promise<void> {
        if (this.busy) return;
        this.busy = true;
        this.setBusy(true);
        try {
            let id: string;
            try { id = await this.clone(); }
            catch (error) {
                const detail = error instanceof Error ? error.message : String(error);
                this.report(error instanceof CloneOutcomeUnknown ? detail : `Could not clone the layout: ${detail}`);
                return;
            }
            try { await this.open(id); }
            catch (error) {
                const detail = error instanceof Error ? error.message : String(error);
                this.report(`The copy was created but its Definition could not be opened. Open it from layout management. ${detail}`);
                return;
            }
            try { await this.select(id); await this.closeOriginal(); }
            catch (error) {
                const detail = error instanceof Error ? error.message : String(error);
                this.report(`The copy was created, but the original view could not be replaced. Open the copy from layout management. ${detail}`);
            }
        } finally { this.busy = false; this.setBusy(false); }
    }
}

export function overlayFocusKey(pid: number): string { return `overlay-focus-${pid}`; }

export function overlayCloneSwitchKey(pid: number): string { return `clone-switch-${pid}`; }

/** Decide a targeted overlay switch without affecting another or a changed selection. */
export function decideOverlayCloneSwitch(request: { sourceId: string; id: string }, current: string, hasCopy: boolean): 'select' | 'pending' | 'changed' {
    if (current !== request.sourceId) return 'changed';
    return hasCopy ? 'select' : 'pending';
}
