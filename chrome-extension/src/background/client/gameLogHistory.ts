//// GAME LOG HISTORY ////
// Keep the log history and summary from game log

import { emptyTemporalValue } from "../../common/state"
import { emptyGameLogData, GameLogData, GameLogKill, GameLogLine } from "./gameLogData"
import { GameLogJournal, JournalCommitUnknown, cloneJournalValue, journalValuesEqual, type JournalSnapshot } from './gameLogJournal'

const clone = cloneJournalValue
type SourceSnapshot = JournalSnapshot
type StreamSourceSnapshot = Omit<SourceSnapshot, 'current'>

const MAX_LOG_LINES = 1000

/** Verify detached journal data before allowing its reuse by native projections. */
function ordinaryJournalData(value: unknown): boolean {
    try {
        const pending = [value], seen = new Set<object>()
        while (pending.length) {
            const item = pending.pop()
            if (item === undefined || item === null || typeof item === 'string' || typeof item === 'boolean') continue
            if (typeof item === 'number') { if (!Number.isFinite(item) || Object.is(item, -0)) return false; continue }
            if (typeof item !== 'object') return false
            if (seen.has(item)) continue
            seen.add(item)
            const array = Array.isArray(item), proto = Object.getPrototypeOf(item)
            if (array ? !Array.isArray(proto) : proto !== null && Object.getPrototypeOf(proto) !== null) return false
            if (Object.getOwnPropertySymbols(item).length) return false
            for (const name in item) if (!Object.prototype.hasOwnProperty.call(item, name)) return false
            const descriptors = Object.getOwnPropertyDescriptors(item), names = Object.keys(descriptors)
            if (array && (names.length !== (item as any[]).length + 1 || !names.includes('length'))) return false
            for (const name of names) {
                if (array && name === 'length') continue
                if (array && (!/^(0|[1-9]\d*)$/.test(name) || Number(name) >= (item as any[]).length)) return false
                const descriptor = descriptors[name]
                if (!descriptor.enumerable || !('value' in descriptor)) return false
                pending.push(descriptor.value)
            }
        }
        JSON.stringify(value)
        return true
    } catch { return false }
}

function yieldJournalProjection(): Promise<void> {
    return new Promise(resolve => {
        if (typeof MessageChannel === 'undefined') { setTimeout(resolve, 0); return }
        const channel = new MessageChannel()
        channel.port1.onmessage = () => { channel.port1.close(); channel.port2.close(); resolve() }
        channel.port2.postMessage(null)
    })
}

/** Clone ordinary detached records while preserving references across batches. */
function cloneJournalRecord(value: any, seen: WeakMap<object, any>, forbidden: object): any {
    if (value === null || value === undefined || ['string', 'number', 'boolean'].includes(typeof value)) return value
    if (typeof value !== 'object' || value === forbidden) throw new Error('Journal record requires full cloning')
    if (seen.has(value)) return seen.get(value)
    const array = Array.isArray(value), proto = Object.getPrototypeOf(value)
    if (array ? !Array.isArray(proto) : proto !== null && Object.getPrototypeOf(proto) !== null) throw new Error('Journal record requires full cloning')
    if (Object.getOwnPropertySymbols(value).length) throw new Error('Journal record requires full cloning')
    for (const name in value) if (!Object.prototype.hasOwnProperty.call(value, name)) throw new Error('Journal record requires full cloning')
    const descriptors = Object.getOwnPropertyDescriptors(value), names = Object.keys(descriptors)
    if (array && (names.length !== value.length + 1 || !names.includes('length'))) throw new Error('Journal record requires full cloning')
    const result: any = array ? [] : {}
    seen.set(value, result)
    for (const name of names) {
        if (array && name === 'length') continue
        if (array && (!/^(0|[1-9]\d*)$/.test(name) || Number(name) >= value.length)) throw new Error('Journal record requires full cloning')
        const descriptor = descriptors[name]
        if (!descriptor.enumerable || !('value' in descriptor)) throw new Error('Journal record requires full cloning')
        Object.defineProperty(result, name, { value: cloneJournalRecord(descriptor.value, seen, forbidden), enumerable: true, configurable: true, writable: true })
    }
    return result
}

interface IGameLogHistory {
    onLines(lines: GameLogLine[]): Promise<void>;
    clearSession(): Promise<void>;
    getGameLog(): GameLogData;
    subscribeOnChanged(callback: (gameLog: GameLogData) => Promise<void>): void;
    unsubscribeOnChanged(callback: (gameLog: GameLogData) => Promise<void>): void;
    getSourceError?(): string;
    getSourceSnapshot?(): SourceSnapshot | undefined;
    getSourceSnapshotAsync?(signal?: AbortSignal): Promise<SourceSnapshot | undefined>;
    getStreamSourceSnapshotAsync?(signal?: AbortSignal): Promise<StreamSourceSnapshot | undefined>;
}

const ignoreLootForKill = [
    'Brukite', 'Kaldon', 'Nissit', 'Rutol', 'Sopur', 'Trutun',
    'Bombardo', 'Caroot', 'Haimoros', 'Papplon',
    'Common Dung',
]

function _unshiftWithMax<T>(list: T[], item: T) {
    list.unshift(item)
    if (list.length > MAX_LOG_LINES)
        list.splice(MAX_LOG_LINES)
}

class GameLogHistory implements IGameLogHistory {
    private gameLog: GameLogData = emptyGameLogData()
    private lastLootDateTime: number
    private lastKillLootTime: number
    private timeout: NodeJS.Timeout
    private timingPendingSince?: number
    private listeners: ((gameLog: GameLogData) => Promise<void>)[] = []
    private journal?: GameLogJournal
    private source?: SourceSnapshot
    private previousSource?: SourceSnapshot
    private previousClocks?: { lastLootTime: number; lastKillLootTime: number }
    private pendingSourceEvents: GameLogLine[] = []
    private sourceError = ''
    private journalUncertain = false
    private journalQueue: Promise<void> = Promise.resolve()
    private openJournalBatch?: { lines: GameLogLine[]; promise: Promise<void>; close(): void }
    private journalRetryTimer?: ReturnType<typeof setTimeout>
    private journalRetryDelay: number
    private trustedSnapshots = new WeakSet<object>()
    private streamProjectionCache?: { source: SourceSnapshot; events: object; length: number; checkpoint: object; resets: object; clocks: object; snapshot: StreamSourceSnapshot; trusted: boolean; seen: WeakMap<object, any> }
    constructor(private readonly timing?: (stage: string, duration: number) => void, private readonly initialRetryDelay = 1000, private readonly exclusiveSource = false) { this.journalRetryDelay = initialRetryDelay }

    private record(stage: string, started: number): void {
        try { this.timing?.(stage, performance.now() - started) } catch { /* Diagnostics are optional. */ }
    }

    public getGameLog(): GameLogData { return this.gameLog }
    public getSourceError(): string { return this.sourceError }
    public getSourceSnapshot(): SourceSnapshot | undefined { return this.source ? clone(this.source) : undefined }
    public isTrustedSourceSnapshot(snapshot: SourceSnapshot | StreamSourceSnapshot): boolean { return this.trustedSnapshots.has(snapshot) }
    public async getSourceSnapshotAsync(signal?: AbortSignal): Promise<SourceSnapshot | undefined> {
        return this.copySourceSnapshot(true, signal) as Promise<SourceSnapshot | undefined>
    }
    public async getStreamSourceSnapshotAsync(signal?: AbortSignal): Promise<StreamSourceSnapshot | undefined> {
        return this.copySourceSnapshot(false, signal)
    }
    private async copySourceSnapshot(includeCurrent: boolean, signal?: AbortSignal): Promise<SourceSnapshot | StreamSourceSnapshot | undefined> {
        const source = this.source
        if (signal?.aborted) throw new DOMException('Stream calculation cancelled', 'AbortError')
        if (!source) return undefined
        const cached = this.streamProjectionCache
        if (!includeCurrent && this.exclusiveSource && cached && cached.source === source && cached.events === source.events && cached.length <= source.events.length && cached.checkpoint === source.checkpoint && cached.resets === source.resetPositions && cached.clocks === source.initialClocks) {
            try {
                const started = performance.now()
                const length = source.events.length
                const incremental = cached.length < length
                let snapshot = cached.snapshot
                let trusted = cached.trusted
                if (incremental) {
                    const additions = source.events.slice(cached.length, length)
                    snapshot = { ...cached.snapshot, events: cached.snapshot.events.slice() }
                    for (let offset = 0; offset < additions.length; offset += 256) {
                        if (signal?.aborted) throw new DOMException('Stream calculation cancelled', 'AbortError')
                        const batch = additions.slice(offset, Math.min(offset + 256, additions.length)).map(event => cloneJournalRecord(event, cached.seen, source.events))
                        if (trusted && !ordinaryJournalData(batch)) trusted = false
                        snapshot.events.push(...batch)
                        if (offset + 256 < additions.length) await yieldJournalProjection()
                    }
                }
                if (signal?.aborted) throw new DOMException('Stream calculation cancelled', 'AbortError')
                const result = structuredClone(snapshot)
                if (trusted) this.trustedSnapshots.add(result)
                if (incremental && this.source === source && source.events === cached.events && source.events.length === length && source.checkpoint === cached.checkpoint && source.resetPositions === cached.resets && source.initialClocks === cached.clocks) {
                    this.streamProjectionCache = { ...cached, length, snapshot, trusted }
                }
                this.record(incremental ? 'log.stream-source.incremental' : 'log.stream-source.cache-hit', started)
                return result
            } catch (error) {
                if (signal?.aborted) throw new DOMException('Stream calculation cancelled', 'AbortError')
                this.streamProjectionCache = undefined
            }
        }
        // Appends only add immutable records to this array. Capture its length
        // and the session metadata together so a reset or append during a yield
        // cannot mix two versions of the source.
        const events = source.events.slice(), length = events.length, seen = new WeakMap<object, any>()
        const checkpoint = source.checkpoint, current = includeCurrent ? source.current : undefined, resetPositions = source.resetPositions, initialClocks = source.initialClocks
        try {
            const snapshot: StreamSourceSnapshot & Partial<Pick<SourceSnapshot, 'current'>> = { checkpoint: cloneJournalRecord(checkpoint, seen, source.events), ...(includeCurrent ? { current: cloneJournalRecord(current, seen, source.events) } : {}), events: [], resetPositions: cloneJournalRecord(resetPositions, seen, source.events), initialClocks: cloneJournalRecord(initialClocks, seen, source.events) }
            let trusted = typeof structuredClone === 'function' && ordinaryJournalData(snapshot)
            for (let offset = 0; offset < length; offset += 256) {
                if (signal?.aborted) throw new DOMException('Stream calculation cancelled', 'AbortError')
                const batch = events.slice(offset, Math.min(offset + 256, length)).map(event => cloneJournalRecord(event, seen, source.events))
                if (trusted && !ordinaryJournalData(batch)) trusted = false
                snapshot.events.push(...batch)
                if (offset + 256 < length) await yieldJournalProjection()
            }
            if (signal?.aborted) throw new DOMException('Stream calculation cancelled', 'AbortError')
            if (!includeCurrent && this.exclusiveSource && this.source === source && source.events.length === length && source.checkpoint === checkpoint && source.resetPositions === resetPositions && source.initialClocks === initialClocks) {
                try {
                    const result = structuredClone(snapshot)
                    this.streamProjectionCache = { source, events: source.events, length, checkpoint, resets: resetPositions, clocks: initialClocks, snapshot, trusted, seen }
                    if (trusted) this.trustedSnapshots.add(result)
                    return result
                } catch { this.streamProjectionCache = undefined }
            }
            if (trusted) this.trustedSnapshots.add(snapshot)
            return snapshot
        } catch (error) {
            if (signal?.aborted) throw new DOMException('Stream calculation cancelled', 'AbortError')
            // Unusual persisted values retain structured-clone semantics and do
            // not receive the first-party fast-path marker.
            return clone({ checkpoint, ...(includeCurrent ? { current } : {}), events, resetPositions, initialClocks })
        }
    }
    private serializeJournal<T>(action: () => Promise<T>): Promise<T> {
        const result = this.journalQueue.then(action)
        this.journalQueue = result.then(() => undefined, () => undefined)
        return result
    }
    public async attachJournal(journal: GameLogJournal, legacy?: GameLogData): Promise<void> {
        await this.serializeJournal(async () => {
            const initial = legacy ?? this.gameLog
            this.gameLog = clone(initial)
            this.journal = journal
            try {
                const saved = await journal.load()
                if (saved) {
                    saved.resetPositions = await journal.markRestart()
                    this.gameLog = clone(saved.current)
                    this.source = saved
                } else {
                    await journal.start(initial)
                    this.source = { checkpoint: clone(initial), current: clone(initial), events: [], resetPositions: [], initialClocks: { lastLootTime: 0, lastKillLootTime: 0 } }
                }
                this.sourceError = ''
            } catch {
                this.source = undefined
                this.sourceError = 'Game-log source could not be loaded or saved. Check storage access and retry.'
            }
            try { await this.notifyChanged() } catch { /* Source availability remains visible to other listeners. */ }
        })
    }
    public async setGameLog(gameLog: GameLogData): Promise<void> {
        if (this.journal) {
            this.sealJournalBatch()
            await this.serializeJournal(async () => {
                if (!this.source || this.pendingSourceEvents.length) throw new Error('Game-log source is unavailable or has unsaved events. Retry before restoring the session.')
                const restored = [this.previousSource, this.source].find(snapshot => snapshot && JSON.stringify(snapshot.current) === JSON.stringify(gameLog))
                if (restored) {
                    await this.journal!.restore(restored.checkpoint, restored.events, restored.current, restored.resetPositions, restored.initialClocks)
                    this.source = clone(restored)
                    if (restored === this.previousSource && this.previousClocks) {
                        this.lastLootDateTime = this.previousClocks.lastLootTime
                        this.lastKillLootTime = this.previousClocks.lastKillLootTime
                    }
                } else {
                    const initialClocks = { lastLootTime: this.lastLootDateTime || 0, lastKillLootTime: this.lastKillLootTime || 0 }
                    await this.journal!.start(gameLog, initialClocks)
                    this.source = { checkpoint: clone(gameLog), current: clone(gameLog), events: [], resetPositions: [], initialClocks }
                }
                this.gameLog = clone(gameLog)
                await this.notifyChanged()
            })
            return
        }
        this.gameLog = gameLog
        await this.notifyChanged()
    }

    public subscribeOnChanged(callback: (gameLog: GameLogData) => Promise<void>): void {
        this.listeners.push(callback);
    }

    public unsubscribeOnChanged(callback: (gameLog: GameLogData) => Promise<void>): void {
        this.listeners = this.listeners.filter(fn => fn !== callback);
    }

    private async notifyChanged(): Promise<void> {
        const started = performance.now()
        try {
            let failure: unknown
            for (const listener of this.listeners) {
                try { await listener(this.gameLog) } catch (error) { failure ??= error }
            }
            if (failure !== undefined) throw failure
        }
        finally { this.record('log.notify', started) }
    }

    public async clearSession(): Promise<void> {
        if (this.journal) {
            this.sealJournalBatch()
            await this.serializeJournal(async () => {
                if (!this.source || this.pendingSourceEvents.length) throw new Error('Game-log source is unavailable or has unsaved events. Retry before starting a new session.')
                const next = { ...emptyGameLogData(), trade: this.gameLog.trade || [] }
                const previous = this.source ? clone(this.source) : undefined
                this.previousSource = previous
                this.previousClocks = { lastLootTime: this.lastLootDateTime || 0, lastKillLootTime: this.lastKillLootTime || 0 }
                await this.journal!.start(next)
                this.gameLog = next
                this.source = { checkpoint: clone(next), current: clone(next), events: [], resetPositions: [], initialClocks: { lastLootTime: 0, lastKillLootTime: 0 } }
                this.lastLootDateTime = 0
                this.lastKillLootTime = 0
                await this.notifyChanged()
            })
            return
        }
        await this.setGameLog({ ...emptyGameLogData(), trade: this.gameLog.trade || [] });
        this.lastLootDateTime = 0
        this.lastKillLootTime = 0
    }

    private sealJournalBatch(): void {
        this.openJournalBatch?.close()
    }

    private scheduleJournalRetry(): void {
        if (this.journalRetryTimer !== undefined || !this.pendingSourceEvents.length) return
        const delay = this.journalRetryDelay
        this.journalRetryDelay = Math.min(Math.max(delay * 2, this.initialRetryDelay), 30000)
        this.journalRetryTimer = setTimeout(() => {
            this.journalRetryTimer = undefined
            if (this.pendingSourceEvents.length) void this.queueJournalLines([]).catch(() => { /* The next retry is scheduled by the failed batch. */ })
        }, delay)
        ;(this.journalRetryTimer as any).unref?.()
    }

    private clearJournalRetry(): void {
        if (this.journalRetryTimer !== undefined) clearTimeout(this.journalRetryTimer)
        this.journalRetryTimer = undefined
        this.journalRetryDelay = this.initialRetryDelay
    }

    private queueJournalLines(lines: GameLogLine[]): Promise<void> {
        const incoming = clone(lines)
        if (this.openJournalBatch) {
            this.openJournalBatch.lines.push(...incoming)
            return this.openJournalBatch.promise
        }
        const started = performance.now()
        let release!: () => void
        const gate = new Promise<void>(resolve => { release = resolve })
        let cancelSchedule = () => {}
        const batch: { lines: GameLogLine[]; promise: Promise<void>; close(): void } = {
            lines: incoming, promise: undefined!, close: () => {
                if (this.openJournalBatch === batch) this.openJournalBatch = undefined
                cancelSchedule()
                release()
            },
        }
        this.openJournalBatch = batch
        batch.promise = this.serializeJournal(async () => {
            await gate
            await this.processJournalBatch(batch.lines, started)
        })
        if (typeof MessageChannel === 'function') {
            const channel = new MessageChannel()
            cancelSchedule = () => { channel.port1.close(); channel.port2.close() }
            channel.port1.onmessage = () => batch.close()
            channel.port2.postMessage(null)
        } else {
            const timer = setTimeout(() => batch.close(), 0)
            cancelSchedule = () => clearTimeout(timer)
        }
        return batch.promise
    }

    private async processJournalBatch(incoming: GameLogLine[], started: number): Promise<void> {
        try {
            if (!this.source) {
                const saved = await this.journal!.load()
                if (saved) { saved.resetPositions = await this.journal!.markRestart(); this.source = saved; this.gameLog = clone(saved.current) }
                else {
                    const initialClocks = { lastLootTime: this.lastLootDateTime || 0, lastKillLootTime: this.lastKillLootTime || 0 }
                    await this.journal!.start(this.gameLog, initialClocks)
                    this.source = { checkpoint: clone(this.gameLog), current: clone(this.gameLog), events: [], resetPositions: [], initialClocks }
                }
            }
            if (this.journalUncertain) {
                const saved = await this.journal!.load()
                if (!saved) throw new JournalCommitUnknown()
                const previous = this.source
                const pending = this.pendingSourceEvents
                const same = journalValuesEqual
                if (!same(saved.checkpoint, previous.checkpoint) || !same(saved.initialClocks, previous.initialClocks) || !same(saved.resetPositions, previous.resetPositions) || !same(saved.events.slice(0, previous.events.length), previous.events)) throw new JournalCommitUnknown()
                if (saved.events.length === previous.events.length + pending.length && same(saved.events.slice(previous.events.length), pending)) {
                    const committed = new GameLogHistory()
                    committed.gameLog = clone(this.gameLog)
                    committed.lastLootDateTime = this.lastLootDateTime
                    committed.lastKillLootTime = this.lastKillLootTime
                    for (const line of clone(pending)) await committed.processLine(line)
                    if (!same(saved.current, committed.gameLog)) throw new JournalCommitUnknown()
                    this.gameLog = committed.gameLog
                    this.lastLootDateTime = committed.lastLootDateTime
                    this.lastKillLootTime = committed.lastKillLootTime
                    this.source = saved
                    this.pendingSourceEvents = []
                } else if (saved.events.length !== previous.events.length || !same(saved.current, previous.current)) throw new JournalCommitUnknown()
                this.journalUncertain = false
            }
            const events = [...this.pendingSourceEvents, ...incoming]
            if (!events.length) { this.clearJournalRetry(); this.sourceError = ''; this.scheduleChanged(started); return }
            const working = new GameLogHistory()
            const cloneStarted = performance.now()
            working.gameLog = clone(this.gameLog)
            this.record('log.clone-working', cloneStarted)
            working.lastLootDateTime = this.lastLootDateTime
            working.lastKillLootTime = this.lastKillLootTime
            for (const line of clone(events)) await working.processLine(line)
            const ownedEvents = this.exclusiveSource ? clone(events) : events
            const journalStarted = performance.now()
            await this.journal!.append(events, working.gameLog)
            this.record('log.journal.append', journalStarted)
            this.gameLog = working.gameLog
            this.lastLootDateTime = working.lastLootDateTime
            this.lastKillLootTime = working.lastKillLootTime
            this.source!.events.push(...ownedEvents)
        } catch (error) {
            this.pendingSourceEvents = [...this.pendingSourceEvents, ...incoming]
            if (error instanceof JournalCommitUnknown) this.journalUncertain = true
            this.sourceError = 'Game-log events could not be saved. Check storage access and retry.'
            this.scheduleJournalRetry()
            try { await this.notifyChanged() } catch { /* Keep the source failure as the primary error. */ }
            throw error
        }
        this.pendingSourceEvents = []
        this.clearJournalRetry()
        this.sourceError = ''
        const currentStarted = performance.now()
        this.source!.current = clone(this.gameLog)
        this.record('log.clone-current', currentStarted)
        this.record('log.process', started)
        this.scheduleChanged(started)
    }

    public async onLines(lines: GameLogLine[]): Promise<void> {
        if (this.journal) {
            if (lines.length || this.pendingSourceEvents.length) await this.queueJournalLines(lines)
            return
        }
        const started = performance.now()
        if (this.timingPendingSince === undefined) this.timingPendingSince = started
        if (this.timeout) {
            try { this.timing?.('log.debounce-reset', 0) } catch { /* Diagnostics are optional. */ }
            clearTimeout(this.timeout)
        }

        for (const line of lines)
            await this.processLine(line)

        this.record('log.process', started)
        this.timeout = setTimeout(async () => { // use timeout to process all lines in websocket queue before sending to view
            this.timeout = undefined
            if (this.timingPendingSince !== undefined) this.record('log.debounce', this.timingPendingSince)
            this.timingPendingSince = undefined
            await this.notifyChanged()
        }, 100)
    }

    private scheduleChanged(started: number): void {
        if (this.timingPendingSince === undefined) this.timingPendingSince = started
        if (this.timeout) {
            try { this.timing?.('log.debounce-reset', 0) } catch { /* Optional diagnostics. */ }
            clearTimeout(this.timeout)
        }
        this.timeout = setTimeout(async () => {
            this.timeout = undefined
            if (this.timingPendingSince !== undefined) this.record('log.debounce', this.timingPendingSince)
            this.timingPendingSince = undefined
            await this.notifyChanged()
        }, 100)
    }

    private async processLine(line: GameLogLine) {
        _unshiftWithMax(this.gameLog.raw, line)

        if (line.data.loot) {
            const existing = this.gameLog.loot.find(l => l.name === line.data.loot!.name);
            if (existing) {
                existing.value += line.data.loot.value;
                existing.quantity += line.data.loot.quantity;
            } else {
                this.gameLog.loot.unshift(line.data.loot);
            }

            // Group all loot into per-kill buckets (1-second proximity)
            if (!this.lastKillLootTime || line.time - this.lastKillLootTime > 1000) {
                const kill: GameLogKill = { time: line.time, items: [{ ...line.data.loot }], total: line.data.loot.value }
                _unshiftWithMax(this.gameLog.kills, kill)
            } else {
                const currentKill = this.gameLog.kills[0]
                currentKill.items.push({ ...line.data.loot })
                currentKill.total += line.data.loot.value
            }
            this.lastKillLootTime = line.time

            if (!ignoreLootForKill.includes(line.data.loot.name)) {
                if (!this.lastLootDateTime || line.time - this.lastLootDateTime > 1000) {
                    if (!this.gameLog.stats.killsStats)
                        this.gameLog.stats.killsStats = emptyTemporalValue();
                    this.gameLog.stats.killsStats.count++;
                    this.gameLog.stats.killsStats.total = this.gameLog.stats.killsStats.count;
                    _unshiftWithMax(this.gameLog.stats.killsStats.history, { time: line.time, value: 1 });
                }
                this.lastLootDateTime = line.time;
            }
        }

        if (line.data.team) {
            const existing = this.gameLog.team.find(l => l.player === line.data.team!.player && l.name === line.data.team!.name)
            if (existing) {
                existing.quantity += line.data.team!.quantity
            } else {
                this.gameLog.team.unshift(line.data.team!)
            }
        }

        if (line.data.global) {
            _unshiftWithMax(this.gameLog.global, line.data.global)
        }

        if (line.data.event) {
            _unshiftWithMax(this.gameLog.event, line.data.event)
        }

        if (line.data.enhancerBroken) {
            this.removeFromKillCount(line.time)
            this.gameLog.enhancerBroken.unshift(line.data.enhancerBroken)
        }

        if (line.data.tier) {
            const existing = this.gameLog.tier.find(t => t.name === line.data.tier!.name)
            if (existing) {
                existing.tier = line.data.tier!.tier
            } else {
                this.gameLog.tier.unshift(line.data.tier!)
            }
        }

        if (line.data.skill) {
            const existing = this.gameLog.skill.find(s => s.name === line.data.skill!.name)
            if (existing) {
                existing.value += line.data.skill!.value
                existing.count = (existing.count || 0) + (line.data.skill!.count || 1)
            } else {
                this.gameLog.skill.unshift(line.data.skill!)
            }
        }

        if (line.data.stats) {
            Object.entries(line.data.stats).forEach(([key, value]) => {
                if (this.gameLog.stats[key] === undefined)
                    this.gameLog.stats[key] = emptyTemporalValue()
                this.gameLog.stats[key].count++
                this.gameLog.stats[key].total += value
                _unshiftWithMax(this.gameLog.stats[key].history, { time: line.time, value })
            })
        }

        if (line.data.trade) {
            this.gameLog.trade = this.gameLog.trade.filter(t => t.player !== line.data.trade!.player || t.message !== line.data.trade!.message);
            _unshiftWithMax(this.gameLog.trade, line.data.trade!)
        }
    }

    private removeFromKillCount(time: number) {
        if (!this.gameLog.stats.killsStats)
            return;

        if (!this.lastLootDateTime || time - this.lastLootDateTime <= 1000) { // 1 second
            if (this.gameLog.stats.killsStats.count == 1) {
                this.gameLog.stats.killsStats = undefined
            } else {
                this.gameLog.stats.killsStats.history.shift();
                this.gameLog.stats.killsStats.count--;
                this.gameLog.stats.killsStats.total = this.gameLog.stats.killsStats.count;
            }
            // Also remove the most recent kill group
            if (this.gameLog.kills.length > 0) {
                this.gameLog.kills.shift()
            }
        }
        this.lastLootDateTime = time
    }
}

export default GameLogHistory
export {
    IGameLogHistory
}
