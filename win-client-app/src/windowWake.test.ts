import { describe, expect, it } from 'bun:test';
import { WindowWake } from './windowWake';

describe('window message wake', () => {
    it('notifies the main client immediately when the relay is connected', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: string[] = [];
        const socket = { readyState: 1, send: (message: string) => sent.push(message), onopen: null as (() => void) | null, onclose: null as (() => void) | null, onerror: null as (() => void) | null };
        const wake = new WindowWake(async () => 16522, () => socket);

        // ============================================================================
        // ACT
        // ============================================================================
        await wake.notify();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(JSON.parse(sent[0])).toMatchObject({ type: 'window-messages-ready', to: 'entropia-flow-client' });
    });

    it('sends one wake after a connection opens for messages queued during connection', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: string[] = [];
        const socket = { readyState: 0, send: (message: string) => sent.push(message), onopen: null as (() => void) | null, onclose: null as (() => void) | null, onerror: null as (() => void) | null };
        const wake = new WindowWake(async () => 16522, () => socket);

        // ============================================================================
        // ACT
        // ============================================================================
        await wake.notify(); await wake.notify();
        socket.readyState = 1; socket.onopen?.();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent).toHaveLength(1);
    });
    it('reports a wake only when it is sent or fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const outcomes: string[] = [];
        const socket = { readyState: 0, send: (_message: string) => {}, onopen: null as (() => void) | null, onclose: null as (() => void) | null, onerror: null as (() => void) | null };
        const wake = new WindowWake(async () => 16522, () => socket);
        // ============================================================================
        // ACT
        // ============================================================================
        await wake.notify(outcome => outcomes.push(outcome));
        const beforeOpen = outcomes.slice(); socket.readyState = 1; socket.onopen?.();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(beforeOpen).toEqual([]); expect(outcomes).toEqual(['sent']);
    });
});
