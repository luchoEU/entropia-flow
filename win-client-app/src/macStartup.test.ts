import { describe, expect, it } from 'bun:test';
import { reportMacStartupFailure } from './macStartup';

describe('Mac background startup', () => {
    it('reports a startup failure through a visible dialog', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const messages: string[] = [];
        const show = async (title: string, message: string) => { messages.push(`${title}: ${message}`); };
        // ============================================================================
        // ACT
        // ============================================================================
        await reportMacStartupFailure(show);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(messages).toEqual(['Entropia Flow: The Mac client could not start. Check the development log and restart the client.']);
    });
});
