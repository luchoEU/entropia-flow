import { describe, expect, it } from 'bun:test';
import { MiningSessionObserver } from './miningSessionObserver';
import type { MiningAttempt } from '../../chrome-extension/src/stream/miningSession';

describe('mining session observer', () => {
    it('sends each claim to the latest drop even after the finder result', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const previous = globalThis.document;
        (globalThis as any).document = new JSDOM('<body></body>').window.document;
        const sent: MiningAttempt[] = [];
        let publish!: (active: boolean, detected: boolean, interval?: any, found?: boolean) => void;
        const observer = new MiningSessionObserver(async event => { sent.push(event); }, callback => { publish = callback; return { mount: () => {}, dispose: () => {} }; }, () => 100, () => 'drop');
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            observer.setActive(true);
            publish(true, true);
            publish(false, false, undefined, true);
            observer.claim('one', 101);
            observer.claim('two', 102);
            await new Promise(resolve => setTimeout(resolve, 0));
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(sent.map(event => event.claimId).filter(Boolean)).toEqual(['one', 'two']);
            expect(sent.every(event => event.id === 'drop')).toBe(true);
        } finally { observer.setActive(false); (globalThis as any).document = previous; }
    });
    it('owns one reader and publishes each attempt in order', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const previous = globalThis.document;
        (globalThis as any).document = new JSDOM('<body></body>').window.document;
        const sent: MiningAttempt[] = [];
        let publish!: (active: boolean, detected: boolean, interval?: any, found?: boolean, empty?: boolean) => void;
        let mounted = 0, disposed = 0;
        const observer = new MiningSessionObserver(async event => { sent.push(event); }, callback => { publish = callback; return { mount: () => { mounted++; }, dispose: () => { disposed++; } }; }, () => 100, () => 'id');
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            observer.setActive(true);
            observer.setActive(true);
            publish(true, true);
            publish(true, false);
            publish(false, false, undefined, true);
            observer.setActive(false);
            await new Promise(resolve => setTimeout(resolve, 0));
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(mounted).toBe(1);
            expect(disposed).toBe(1);
            expect(sent).toEqual([{ id: 'id', startedAt: 100, outcome: 'pending' }, { id: 'id', startedAt: 100, outcome: 'found' }]);
        } finally { (globalThis as any).document = previous; }
    });
    it('records an interrupted attempt as unknown', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const previous = globalThis.document;
        (globalThis as any).document = new JSDOM('<body></body>').window.document;
        const sent: MiningAttempt[] = [];
        let publish!: (active: boolean, detected: boolean) => void;
        const observer = new MiningSessionObserver(async event => { sent.push(event); }, callback => { publish = callback; return { mount: () => {}, dispose: () => {} }; }, () => 100, () => 'id');
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            observer.setActive(true);
            publish(true, true);
            observer.setActive(false);
            await new Promise(resolve => setTimeout(resolve, 0));
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(sent.map(event => event.outcome)).toEqual(['pending', 'unknown']);
        } finally { (globalThis as any).document = previous; }
    });
    it('retries a failed publication before sending the result', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const previous = globalThis.document;
        (globalThis as any).document = new JSDOM('<body></body>').window.document;
        const sent: MiningAttempt[] = [];
        let publish!: (active: boolean, detected: boolean, interval?: any, found?: boolean) => void;
        let failures = 0;
        const observer = new MiningSessionObserver(async event => { if (!failures++) throw new Error('offline'); sent.push(event); }, callback => { publish = callback; return { mount: () => {}, dispose: () => {} }; }, () => 100, () => 'id', 1);
        const originalError = console.error;
        console.error = () => {};
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            observer.setActive(true);
            publish(true, true);
            publish(false, false, undefined, true);
            await new Promise(resolve => setTimeout(resolve, 30));
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(sent.map(event => event.outcome)).toEqual(['pending', 'found']);
            observer.setActive(false);
        } finally { console.error = originalError; (globalThis as any).document = previous; }
    });

    it('persists one complete claim from the real reader when both layouts are active', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const { MiningView } = await import('./miningReader');
        const { MiningSessionStore, newMiningSession } = await import('../../chrome-extension/src/stream/miningSession');
        const previous = globalThis.document;
        (globalThis as any).document = new JSDOM('<body></body>').window.document;
        let saved = newMiningSession(0), advance!: () => void, reads = 0;
        const store = new MiningSessionStore(async () => saved, async state => { saved = state; });
        const channel = { open: async () => {}, close: () => {}, request: async (action: string) => action === 'mining-calibrate' ? {} : ({ location: 'ARIS', longitude: 'LON 1', latitude: 'LAT 2', finderName: 'Finder', finderIdentity: 'finder', probeState: ++reads === 1 ? 'sending' : 'found' }) };
        const wait = (signal: AbortSignal) => new Promise<void>(resolve => { advance = resolve; signal.addEventListener('abort', () => resolve(), { once: true }); });
        const observer = new MiningSessionObserver(async event => { await store.record(event); }, callback => new MiningView(async () => channel, wait, undefined, callback, false), () => 100, () => 'one');
        const settle = async () => { for (let n = 0; n < 30; n++) await Promise.resolve(); };
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            observer.setActive(true);
            observer.setActive(true);
            await settle();
            advance();
            await settle();
            observer.setActive(false);
            await settle();
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(saved.attempts).toEqual([{ id: 'one', startedAt: 100, outcome: 'found' }]);
            expect(reads).toBe(2);
        } finally { observer.setActive(false); (globalThis as any).document = previous; }
    });

});

it('reads resources without counting attempts when only the resource list is open', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const previous = globalThis.document;
    (globalThis as any).document = new JSDOM('<body></body>').window.document;
    const sent: MiningAttempt[] = [];
    let publish!: (active: boolean, detected: boolean, interval?: any, found?: boolean) => void;
    const observer = new MiningSessionObserver(async event => { sent.push(event); }, callback => { publish = callback; return { mount: () => {}, dispose: () => {} }; }, () => 100, () => 'id');
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        observer.setActive(true, false);
        publish(true, true);
        publish(false, false, undefined, true);
        observer.setActive(true, true);
        publish(true, true);
        observer.setActive(true, false);
        await new Promise(resolve => setTimeout(resolve, 0));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent).toEqual([{ id: 'id', startedAt: 100, outcome: 'pending' }, { id: 'id', startedAt: 100, outcome: 'unknown' }]);
    } finally { observer.setActive(false); (globalThis as any).document = previous; }
});
