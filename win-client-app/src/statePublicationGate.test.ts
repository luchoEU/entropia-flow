import { expect, it } from 'bun:test';
import { StatePublicationGate } from './statePublicationGate';

it('waits for both the matching publication and acknowledgement', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const gate = new StatePublicationGate(() => new Error('unknown')); let complete = false;
    const pending = gate.wait('one').then(() => { complete = true; });
    // ============================================================================
    // ACT
    // ============================================================================
    gate.acknowledged('one'); gate.published('other'); await Promise.resolve();
    const before = complete;
    gate.published('one'); await pending;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(before).toBe(false);
    expect(complete).toBe(true);
});

it('reports unknown outcomes when the connection is lost', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const gate = new StatePublicationGate(() => new Error('unknown'));
    const pending = gate.wait('one');
    // ============================================================================
    // ACT
    // ============================================================================
    gate.published('one'); gate.rejectAll();
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(pending).rejects.toThrow('unknown');
});

it('accepts a publication marker before its acknowledgement', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const gate = new StatePublicationGate(() => new Error('unknown'));
    const pending = gate.wait('one');
    // ============================================================================
    // ACT
    // ============================================================================
    gate.published('one'); gate.acknowledged('one');
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(pending).resolves.toBeUndefined();
});
