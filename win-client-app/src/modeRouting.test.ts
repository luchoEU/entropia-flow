import { describe, expect, it } from 'bun:test';
import { acceptRelayMessage, allowRelayDestination } from './modeRouting';

describe('operating mode routing', () => {
    it('blocks extension traffic in standalone while retaining relay services', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const extension = { from: 'chrome-extension', type: 'stream' };
        const logwatcher = { from: 'logwatcher', type: 'logwatcher_status' };

        // ============================================================================
        // ACT
        // ============================================================================
        const receivedExtension = acceptRelayMessage('standalone', extension);
        const receivedLog = acceptRelayMessage('standalone', logwatcher);
        const sendExtension = allowRelayDestination('standalone', 'chrome-extension');
        const sendLog = allowRelayDestination('standalone', 'logwatcher');

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(receivedExtension).toBe(false);
        expect(receivedLog).toBe(true);
        expect(sendExtension).toBe(false);
        expect(sendLog).toBe(true);
    });

    it('preserves extension-connected routing and blocks source-less stale stream data in standalone', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const stream = { type: 'stream' };

        // ============================================================================
        // ACT
        // ============================================================================
        const extensionMode = acceptRelayMessage('extension', stream);
        const standaloneMode = acceptRelayMessage('standalone', stream);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(extensionMode).toBe(true);
        expect(standaloneMode).toBe(false);
        expect(allowRelayDestination('extension', 'chrome-extension')).toBe(true);
    });
});
