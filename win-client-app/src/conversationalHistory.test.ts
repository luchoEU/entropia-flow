import { describe, expect, it } from 'bun:test';
import { historyIntent } from './conversationalHistory';

describe('conversational history intent', () => {
    it('recognizes direct history requests without treating other instructions as commands', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const inputs = ['Could you undo the last change?', 'Redo that please', "Don't undo that", 'Explain undo'];

        // ============================================================================
        // ACT
        // ============================================================================
        const intents = inputs.map(historyIntent);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(intents).toEqual(['undo', 'redo', undefined, undefined]);
    });
});
