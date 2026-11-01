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
                this.report(`The copy was created but its overview could not be opened. Open it from layout management. ${detail}`);
            }
        } finally { this.busy = false; this.setBusy(false); }
    }
}
