import { MiningView, type MiningObservationInterval } from './miningReader';
import type { MiningAttempt } from '../../chrome-extension/src/stream/miningSession';

/** Own one finder observer for all open Mining overlays. */
export class MiningSessionObserver {
    private view?: { mount(root: HTMLElement): void; dispose(): void };
    private attempt?: MiningAttempt;
    private readonly queue: MiningAttempt[] = [];
    private sending = false;
    private retry?: ReturnType<typeof setTimeout>;
    constructor(
        private readonly send: (attempt: MiningAttempt) => Promise<void>,
        private readonly createView: (publish: (active: boolean, detected: boolean, interval?: MiningObservationInterval, found?: boolean, empty?: boolean) => void) => { mount(root: HTMLElement): void; dispose(): void } = publish => new MiningView(undefined, undefined, undefined, publish),
        private readonly now: () => number = Date.now,
        private readonly newId: () => string = () => crypto.randomUUID(),
        private readonly retryDelay = 2000,
    ) {}
    setActive(active: boolean): void {
        if (active && !this.view) {
            this.view = this.createView((...args) => this.observe(...args));
            this.view.mount(document.createElement('div'));
        } else if (!active && this.view) {
            const view = this.view; this.view = undefined; view.dispose();
            this.observe(false, false);
        }
    }
    private publish(attempt: MiningAttempt): void {
        this.queue.push(attempt);
        void this.flush();
    }
    private async flush(): Promise<void> {
        if (this.sending || this.retry) return;
        this.sending = true;
        try {
            while (this.queue.length) {
                await this.send(this.queue[0]);
                this.queue.shift();
            }
        } catch (error) {
            console.error('Could not save mining observation; retrying', error);
            this.retry = setTimeout(() => { this.retry = undefined; void this.flush(); }, this.retryDelay);
        } finally { this.sending = false; }
    }
    private observe(active: boolean, detected: boolean, interval?: MiningObservationInterval, found?: boolean, empty?: boolean): void {
        if (detected) {
            if (this.attempt) this.publish({ ...this.attempt, outcome: 'unknown' });
            const time = Date.parse(interval?.end ?? '');
            this.attempt = { id: this.newId(), startedAt: Number.isFinite(time) ? time : this.now(), outcome: 'pending' };
            this.publish(this.attempt);
        }
        if (this.attempt && (found || empty || !active)) {
            this.publish({ ...this.attempt, outcome: found ? 'found' : empty ? 'empty' : 'unknown' });
            this.attempt = undefined;
        }
    }
}
