/** Reject stale voice edits when cancellation and edit messages arrive out of order. */
class VoiceRequestOrder {
    private readonly sessions = new Map<string, { cancelled: number; latest: number; active?: number }>();
    begin(session: string, sequence: number): boolean {
        const state = this.sessions.get(session) ?? { cancelled: 0, latest: 0 };
        this.sessions.set(session, state);
        if (sequence <= state.cancelled || sequence <= state.latest) return false;
        state.latest = sequence; state.active = sequence; return true;
    }
    cancel(session: string, sequence: number): boolean {
        const state = this.sessions.get(session) ?? { cancelled: 0, latest: 0 };
        this.sessions.set(session, state); state.cancelled = Math.max(state.cancelled, sequence);
        if (state.active !== undefined && state.active < sequence) { state.active = undefined; return true; }
        return false;
    }
    finish(session: string, sequence: number): void {
        const state = this.sessions.get(session);
        if (state?.active === sequence) state.active = undefined;
    }
}
export { VoiceRequestOrder };
