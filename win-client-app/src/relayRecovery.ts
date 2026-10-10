/** Tracks consecutive failed connections before restarting the local relay. */
export class RelayRecovery {
    private failures = 0;
    connected() { this.failures = 0; }
    connectionFailed(): boolean {
        this.failures++;
        if (this.failures < 3) return false;
        this.failures = 0;
        return true;
    }
}
