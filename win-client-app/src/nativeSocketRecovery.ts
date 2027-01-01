/** Remember only stream failures that happened while native IPC was unavailable. */
export class NativeStreamRecovery {
    private interrupted = false;
    private restart = false;
    disconnected(): void { this.interrupted = true; }
    failed(): void { if (this.interrupted) this.restart = true; }
    reconnected(): boolean { const restart = this.restart; this.restart = false; this.interrupted = false; return restart; }
}
