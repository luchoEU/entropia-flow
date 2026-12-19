import { describe, expect, it, jest } from 'bun:test';
import { LayoutOpeningTiming, LayoutTiming, LogEventTiming, OpeningOperationBatch, openingContentStatus, summarizePageStartup } from './layoutTiming';

describe('standalone layout timing', () => {
    it('records only the fixed inventory fingerprint phases', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const writes: string[] = [];
        const timing = new LayoutTiming(async message => { writes.push(message); }, 'main');
        // ============================================================================
        // ACT
        // ============================================================================
        for (const phase of ['validation', 'clone', 'serialization', 'rejected', 'private-value']) timing.record(`module.direct.history.${phase}`, 5);
        await timing.flush();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(writes).toHaveLength(1);
        for (const phase of ['validation', 'clone', 'serialization', 'rejected']) expect(writes[0]).toContain(`module.direct.history.${phase}`);
        expect(writes[0]).not.toContain('private-value');
    });
    it('reports only valid fixed page startup timestamps', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const marks = { head: 10.2, neutralino: 20.8, stream: 42.4, privateValue: 'secret' };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = summarizePageStartup(marks, 54.4, 73.8);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual({ head: 10, neutralino: 21, stream: 42, client: 54, ready: 74 });
        expect(summarizePageStartup({ head: -1, neutralino: Infinity }, NaN, 2)).toEqual({ ready: 2 });
        expect(JSON.stringify(result)).not.toContain('secret');
    });
    it('batches bounded opening operations while preserving timestamps before and at publication', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        jest.useFakeTimers();
        const batches: unknown[] = [];
        const trace = new OpeningOperationBatch(batch => batches.push(batch));
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            trace.add('builder', 'start', 0, 10);
            trace.add('builder', 'complete', 0, 15);
            trace.add('private-value', 'start', 0, 16);
            jest.advanceTimersByTime(1000);
            for (let i = 0; i < 100; i++) trace.add('module', 'start', i, 20 + i);
            trace.close();
            jest.advanceTimersByTime(1000);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(batches).toHaveLength(2);
            expect(batches[0]).toEqual([{ stage: 'builder', event: 'start', index: 0, elapsedMs: 10 }, { stage: 'builder', event: 'complete', index: 0, elapsedMs: 15 }]);
            expect((batches[1] as unknown[])).toHaveLength(62);
        } finally { jest.useRealTimers(); }
    });
    it('records bounded document visibility when a matching frame waits', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        jest.useFakeTimers();
        const messages: string[] = [];
        let state: { visibility: 'visible' | 'hidden'; focused: boolean } = { visibility: 'visible', focused: true };
        const timing = new LayoutOpeningTiming(async message => { messages.push(message); }, () => 0, 'window', () => state);
        try {
            timing.begin('layout', 'render');
            // ============================================================================
            // ACT
            // ============================================================================
            timing.mark('frame-scheduled');
            state = { visibility: 'hidden', focused: false };
            jest.advanceTimersByTime(10000);
            // ============================================================================
            // ASSERT
            // ============================================================================
            const report = JSON.parse(messages[0].replace('Layout opening timing: ', ''));
            expect(report.visibility).toEqual({ scheduled: { visibility: 'visible', focused: true }, reported: { visibility: 'hidden', focused: false } });
        } finally { jest.useRealTimers(); }
    });
    it('retains first-render milestones in a pending report', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        jest.useFakeTimers();
        let now = 0;
        const messages: string[] = [];
        const timing = new LayoutOpeningTiming(async message => { messages.push(message); }, () => now);
        try {
            timing.begin('layout', 'render');
            // ============================================================================
            // ACT
            // ============================================================================
            now = 10; timing.mark('title-update-start');
            now = 20; timing.mark('title-update-complete');
            now = 30; timing.mark('template-render-start');
            now = 40; timing.mark('template-render-complete');
            now = 50; timing.mark('native-size-start');
            now = 10000; jest.advanceTimersByTime(10000);
            // ============================================================================
            // ASSERT
            // ============================================================================
            const details = JSON.parse(messages[0].replace('Layout opening timing: ', '')).details;
            expect(details).toEqual({ 'title-update-start': 10, 'title-update-complete': 20, 'template-render-start': 30, 'template-render-complete': 40, 'native-size-start': 50 });
        } finally { jest.useRealTimers(); }
    });
    it('records completion even when the pending diagnostic write has not finished', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        jest.useFakeTimers();
        const messages: string[] = [];
        const timing = new LayoutOpeningTiming(message => { messages.push(message); return new Promise<void>(() => {}); });
        try {
            timing.begin('layout', 'data');
            // ============================================================================
            // ACT
            // ============================================================================
            jest.advanceTimersByTime(10000);
            timing.finish('complete');
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(messages.map(message => JSON.parse(message.replace('Layout opening timing: ', '')).status)).toEqual(['pending', 'complete']);
        } finally { jest.useRealTimers(); }
    });
    it('records first matching receipt and render queue delays without exposing the layout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let now = 0;
        const messages: string[] = [];
        const timing = new LayoutOpeningTiming(async message => { messages.push(message); }, () => now, 'anonymous-window');
        timing.begin('private layout', 'data');
        const traceId = timing.traceId();
        // ============================================================================
        // ACT
        // ============================================================================
        now = 100; timing.mark('matching-data-received', 'direct');
        now = 200; timing.mark('matching-data-received', 'storage');
        timing.mark('render-queued');
        now = 350; timing.mark('render-started');
        timing.finish('complete');
        // ============================================================================
        // ASSERT
        // ============================================================================
        const report = JSON.parse(messages[0].replace('Layout opening timing: ', ''));
        expect(report.traceId).toBe(traceId);
        expect(report.windowId).toBe('anonymous-window');
        expect(report.details).toEqual({ 'matching-data-received': 100, 'matching-data-received-source': 'direct', 'render-queued': 200, 'render-started': 350 });
        expect(messages[0]).not.toContain('private layout');
    });
    it('keeps an opening pending after the shell until matching calculated data arrives', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let now = 0;
        const messages: string[] = [];
        const timing = new LayoutOpeningTiming(async message => { messages.push(message); }, () => now);
        timing.begin('chooser', 'data');
        now = 30; timing.shell();

        // ============================================================================
        // ACT
        // ============================================================================
        const before = openingContentStatus(undefined, 'chooser');
        const wrong = openingContentStatus({ __definitionId: 'other' }, 'chooser');
        now = 60000;
        const ready = openingContentStatus({ __definitionId: 'chooser', layouts: [] }, 'chooser');
        if (ready === 'ready') timing.finish('complete');

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(before).toBe('waiting');
        expect(wrong).toBe('waiting');
        expect(ready).toBe('ready');
        expect(openingContentStatus({ __definitionId: 'chooser', '!error': 'failure' }, 'chooser')).toBe('failed');
        expect(messages[0]).toContain('"shellMs":30');
        expect(messages[0]).toContain('"elapsedMs":60000');
    });
    it('correlates opening stages and records failures without exposing the target', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const messages: string[] = [];
        let now = 100;
        const timing = new LayoutOpeningTiming(async message => { messages.push(message); }, () => now);
        timing.begin('private layout', 'settings');
        now = 110; timing.stage('geometry');
        now = 150; timing.stage('state');

        // ============================================================================
        // ACT
        // ============================================================================
        now = 170; timing.finish('failed');
        await Promise.resolve();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(messages).toHaveLength(1);
        expect(messages[0]).toContain('"status":"failed"');
        expect(messages[0]).toContain('"stage":"state"');
        expect(messages[0]).toContain('"elapsedMs":70');
        expect(messages[0]).toContain('"settings":10,"geometry":50');
        expect(messages[0]).not.toContain('private layout');
    });
    it('correlates only events processed before a calculation and does not repeat them', () => {
        // ARRANGE
        const timing = new LogEventTiming();
        const first = timing.received(1000);
        const later = timing.received(1100);
        timing.processed(first);
        // ACT
        const calculation = timing.beginCalculation();
        timing.processed(later);
        const published = timing.published(calculation);
        const next = timing.published(timing.beginCalculation());
        // ASSERT
        expect(published).toEqual([{ id: first, receivedAt: 1000 }]);
        expect(next).toEqual([{ id: later, receivedAt: 1100 }]);
        expect(timing.published(timing.beginCalculation())).toEqual([]);
    });
    it('keeps a bounded trace of sanitized operation starts and completions', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const messages: string[] = [];
        const timing = new LayoutTiming(async message => { messages.push(message); }, 'main');
        for (let i = 0; i < 40; i++) timing.operation('builder', 'start', i);
        timing.operation('module', 'complete', 2);
        timing.operation('private content', 'start', 0);

        // ============================================================================
        // ACT
        // ============================================================================
        await timing.flushOperations();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(messages).toHaveLength(1);
        expect(messages[0]).toContain('module:complete:2');
        expect(messages[0]).not.toContain('private content');
        expect(messages[0]).not.toContain('builder:start:0');
    });
    it('aggregates allowed durations without recording arbitrary data', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const messages: string[] = [];
        const timing = new LayoutTiming(async message => { messages.push(message); }, 'main');
        timing.record('log.parse', 2); timing.record('log.parse', 8); timing.record('module.execute', 12);
        timing.record('layout.2.function.4', 3); timing.record('builder.0', 5); timing.record('layout.2.copy', 7); timing.record('layout.2.native', 9); timing.record('layout.2.fallback', 2); timing.record('module.cache.context-check', 4);
        timing.record('module.trader.validate', 11); timing.record('module.trader.inputs', 4); timing.record('module.trader.native', 12); timing.record('module.trader.cache.hit', 0); timing.record('module.native.execute', 3);
        timing.record('module.direct.cache.hit', 0); timing.record('module.direct.cache.validate', 6); timing.record('module.inventory.function.getDifference', 5); timing.record('module.trader.function.join', 2);
        timing.record('module.direct.inventory.history-fingerprint', 14); timing.record('module.direct.trader.history-fingerprint', 15);
        timing.record('private game content', 123); timing.record('log.parse', NaN);
        // ============================================================================
        // ACT
        // ============================================================================
        await timing.flush(); await timing.flush();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(messages).toHaveLength(1);
        expect(messages[0]).toContain('"log.parse":{"count":2,"meanMs":5,"maxMs":8}');
        expect(messages[0]).toContain('"module.execute":{"count":1,"meanMs":12,"maxMs":12}');
        expect(messages[0]).toContain('"layout.2.function.4":{"count":1,"meanMs":3,"maxMs":3}');
        expect(messages[0]).toContain('"builder.0":{"count":1,"meanMs":5,"maxMs":5}');
        expect(messages[0]).toContain('"layout.2.copy":{"count":1,"meanMs":7,"maxMs":7}');
        expect(messages[0]).toContain('"layout.2.native":{"count":1,"meanMs":9,"maxMs":9}');
        expect(messages[0]).toContain('"layout.2.fallback":{"count":1,"meanMs":2,"maxMs":2}');
        expect(messages[0]).toContain('"module.cache.context-check":{"count":1,"meanMs":4,"maxMs":4}');
        expect(messages[0]).toContain('"module.trader.validate":{"count":1,"meanMs":11,"maxMs":11}');
        expect(messages[0]).toContain('"module.trader.inputs":{"count":1,"meanMs":4,"maxMs":4}');
        expect(messages[0]).toContain('"module.trader.native":{"count":1,"meanMs":12,"maxMs":12}');
        expect(messages[0]).toContain('"module.trader.cache.hit":{"count":1,"meanMs":0,"maxMs":0}');
        expect(messages[0]).toContain('"module.native.execute":{"count":1,"meanMs":3,"maxMs":3}');
        expect(messages[0]).toContain('"module.direct.cache.hit":{"count":1,"meanMs":0,"maxMs":0}');
        expect(messages[0]).toContain('"module.direct.cache.validate":{"count":1,"meanMs":6,"maxMs":6}');
        expect(messages[0]).toContain('"module.direct.inventory.history-fingerprint":{"count":1,"meanMs":14,"maxMs":14}');
        expect(messages[0]).toContain('"module.direct.trader.history-fingerprint":{"count":1,"meanMs":15,"maxMs":15}');
        expect(messages[0]).toContain('"module.inventory.function.getDifference":{"count":1,"meanMs":5,"maxMs":5}');
        expect(messages[0]).toContain('"module.trader.function.join":{"count":1,"meanMs":2,"maxMs":2}');
        expect(messages[0]).not.toContain('private game content');
    });
    it('records layout phases and data sizes without names of custom layouts', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const messages: string[] = [];
        const timing = new LayoutTiming(async message => { messages.push(message); }, 'main');
        const allowed = ['layout.id.entropiaflow.hunt.script', 'layout.id.entropiaflow.received-damage.state', 'layout.id.custom.output', 'data.history-snapshots', 'data.game-log-events', 'data.game-log-entries'];
        const rejected = ['layout.id.my private layout.script', 'layout.id.entropiaflow.hunt.private', 'data.private-value'];
        // ============================================================================
        // ACT
        // ============================================================================
        for (const stage of [...allowed, ...rejected]) timing.record(stage, 5);
        await timing.flush();
        // ============================================================================
        // ASSERT
        // ============================================================================
        for (const stage of allowed) expect(messages[0]).toContain(`"${stage}"`);
        expect(messages[0]).not.toContain('private');
    });
    it('does not queue writes while the logger is blocked', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: () => void; let writes = 0;
        const timing = new LayoutTiming(() => { writes++; return new Promise<void>(resolve => { release = resolve; }); }, 'overlay');
        timing.record('overlay.render', 4);
        // ============================================================================
        // ACT
        // ============================================================================
        const first = timing.flush(); timing.record('overlay.render', 8); await timing.flush();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(writes).toBe(1); release(); await first;
        const second = timing.flush();
        expect(writes).toBe(2); release(); await second;
    });
    it('keeps working after the logging sink fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let writes = 0;
        const timing = new LayoutTiming(async () => { writes++; if (writes === 1) throw new Error('unavailable'); }, 'main');
        timing.record('stream.calculate', 5);
        // ============================================================================
        // ACT
        // ============================================================================
        await timing.flush(); timing.record('stream.calculate', 2); await timing.flush();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(writes).toBe(2);
    });
});
