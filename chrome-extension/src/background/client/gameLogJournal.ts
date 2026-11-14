import type IStorageArea from '../../chrome/IStorageArea'
import type { GameLogData, GameLogLine } from './gameLogData'

/** Persist immutable event pages before publishing their head. One writer owns each journal. */
type GroupingClocks = { lastLootTime: number; lastKillLootTime: number }
type JournalHead = { version: 1; checkpoint: GameLogData; current?: GameLogData; pages: string[]; resetPositions?: number[]; initialClocks?: GroupingClocks }
type JournalSnapshot = { checkpoint: GameLogData; current: GameLogData; events: GameLogLine[]; resetPositions: number[]; initialClocks: GroupingClocks }
const HEAD_KEY = 'game-log-source-head-v1'
const PAGE_SIZE = 256
const VALUE_TAG = '__entropia_journal_value__'

/** Encode values JSON storage would otherwise alter, escaping user-owned tags. */
function encodeValue(value: any, active = new WeakSet<object>()): any {
    if (value === undefined) return { [VALUE_TAG]: 'undefined' }
    if (typeof value === 'number' && (!Number.isFinite(value) || Object.is(value, -0))) return { [VALUE_TAG]: 'number', value: Number.isNaN(value) ? 'NaN' : Object.is(value, -0) ? '-0' : value > 0 ? 'Infinity' : '-Infinity' }
    if (typeof value === 'bigint') return { [VALUE_TAG]: 'bigint', value: String(value) }
    if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
    if (typeof value !== 'object' || active.has(value)) throw new Error('Game-log journal contains a value that cannot be saved.')
    if (Object.prototype.toString.call(value) === '[object Date]') return { [VALUE_TAG]: 'date', value: Number.isNaN(value.getTime()) ? null : value.toISOString() }
    const array = Array.isArray(value), proto = Object.getPrototypeOf(value)
    if (array ? !Array.isArray(proto) : proto !== null && Object.getPrototypeOf(proto) !== null) throw new Error('Game-log journal contains a value that cannot be saved.')
    if (Object.getOwnPropertySymbols(value).length) throw new Error('Game-log journal contains a value that cannot be saved.')
    active.add(value)
    try {
        const descriptors = Object.getOwnPropertyDescriptors(value), keys = Object.keys(descriptors)
        if (array) {
            if (keys.some(key => key !== 'length' && (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length))) throw new Error('Game-log journal contains an invalid array.')
            return Array.from({ length: value.length }, (_, index) => {
                const descriptor = descriptors[String(index)]
                if (!descriptor) return { [VALUE_TAG]: 'hole' }
                if (!descriptor.enumerable || !('value' in descriptor)) throw new Error('Game-log journal contains an invalid array.')
                return encodeValue(descriptor.value, active)
            })
        }
        const entries = keys.map(key => {
            const descriptor = descriptors[key]
            if (!descriptor.enumerable || !('value' in descriptor)) throw new Error('Game-log journal contains an invalid object.')
            return [key, encodeValue(descriptor.value, active)]
        })
        if (Object.prototype.hasOwnProperty.call(value, VALUE_TAG)) return { [VALUE_TAG]: 'object', value: entries }
        return Object.fromEntries(entries)
    } finally { active.delete(value) }
}

function decodeValue(value: any): any {
    if (!value || typeof value !== 'object') return value
    if (Array.isArray(value)) {
        const result: any[] = []
        result.length = value.length
        value.forEach((item, index) => { if (!(item && typeof item === 'object' && item[VALUE_TAG] === 'hole' && Object.keys(item).length === 1)) result[index] = decodeValue(item) })
        return result
    }
    if (Object.prototype.hasOwnProperty.call(value, VALUE_TAG)) {
        const tag = value[VALUE_TAG], keys = Object.keys(value)
        if (tag === 'undefined' && keys.length === 1) return undefined
        if (tag === 'number' && keys.length === 2 && ['NaN', '-0', 'Infinity', '-Infinity'].includes(value.value)) return value.value === 'NaN' ? NaN : value.value === '-0' ? -0 : value.value === 'Infinity' ? Infinity : -Infinity
        if (tag === 'bigint' && keys.length === 2 && typeof value.value === 'string' && /^-?\d+$/.test(value.value)) return BigInt(value.value)
        if (tag === 'date' && keys.length === 2 && (value.value === null || typeof value.value === 'string' && Number.isFinite(Date.parse(value.value)))) return new Date(value.value === null ? NaN : value.value)
        if (tag === 'object' && keys.length === 2 && Array.isArray(value.value)) {
            const entries = value.value
            if (entries.some((entry: any) => !Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string') || new Set(entries.map((entry: any) => entry[0])).size !== entries.length) throw new Error('Game-log journal encoding is invalid.')
            return Object.fromEntries(entries.map(([key, item]: [string, any]) => [key, decodeValue(item)]))
        }
        throw new Error('Game-log journal encoding is invalid.')
    }
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decodeValue(item)]))
}

const wrap = (value: unknown) => ({ version: 2, encoded: encodeValue(value) })
function unwrap(value: any): any {
    return value && !Array.isArray(value) && value.version === 2 && Object.prototype.hasOwnProperty.call(value, 'encoded') ? decodeValue(value.encoded) : value
}
function cloneJournalValue<T>(value: T): T { return typeof structuredClone === 'function' ? structuredClone(value) : decodeValue(encodeValue(value)) }
const copy = cloneJournalValue
function journalValuesEqual(left: unknown, right: unknown): boolean { return JSON.stringify(encodeValue(left)) === JSON.stringify(encodeValue(right)) }
class JournalCommitUnknown extends Error {
    constructor() { super('Game-log journal commit outcome is unknown. Check storage access before retrying.'); this.name = 'JournalCommitUnknown' }
}

class GameLogJournal {
    private head?: JournalHead
    private tail: GameLogLine[] = []
    private queue: Promise<void> = Promise.resolve()
    private loaded = false

    constructor(private readonly area: IStorageArea, private readonly newId: () => string = () => {
        if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
        return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
    }, private readonly timing?: (stage: string, duration: number) => void) {}

    private wrap(value: unknown, stage: string): ReturnType<typeof wrap> {
        const started = performance.now()
        try { return wrap(value) }
        finally { try { this.timing?.(stage, performance.now() - started) } catch { /* Diagnostics are optional. */ } }
    }

    private serial<T>(action: () => Promise<T>): Promise<T> {
        const work = this.queue.then(action)
        this.queue = work.then(() => undefined, () => undefined)
        return work
    }

    private async readHead(): Promise<JournalHead | undefined> {
        const head = unwrap(await this.area.get(HEAD_KEY)) as JournalHead | undefined
        if (!head) return undefined
        if (head.version !== 1 || !head.checkpoint || !Array.isArray(head.pages) || head.pages.some(key => typeof key !== 'string' || !key.startsWith('game-log-source-page-')) || new Set(head.pages).size !== head.pages.length || (head.resetPositions !== undefined && (!Array.isArray(head.resetPositions) || head.resetPositions.some((position, index, values) => !Number.isSafeInteger(position) || position < 0 || (index > 0 && position <= values[index - 1]))))) throw new Error('Game-log source journal is invalid.')
        if (head.initialClocks && (!Number.isFinite(head.initialClocks.lastLootTime) || !Number.isFinite(head.initialClocks.lastKillLootTime))) throw new Error('Game-log source grouping clocks are invalid.')
        return head
    }

    private async publishHead(next: JournalHead, previous?: JournalHead): Promise<void> {
        try { await this.area.set(HEAD_KEY, this.wrap(next, 'log.journal.encode-head')) }
        catch (error) {
            let actual: JournalHead | undefined
            try { actual = await this.readHead() } catch { throw new JournalCommitUnknown() }
            if (journalValuesEqual(actual, next)) return
            if (journalValuesEqual(actual ?? null, previous ?? null)) throw error
            throw new JournalCommitUnknown()
        }
    }

    async load(): Promise<JournalSnapshot | undefined> {
        return this.serial(async () => {
            const head = await this.readHead()
            if (!head) { this.head = undefined; this.tail = []; this.loaded = true; return undefined }
            const pages: GameLogLine[][] = []
            for (const [index, key] of head.pages.entries()) {
                const page = unwrap(await this.area.get(key))
                if (!Array.isArray(page) || !page.length || page.length > PAGE_SIZE || (index < head.pages.length - 1 && page.length !== PAGE_SIZE)) throw new Error('Game-log source page is missing or invalid.')
                pages.push(page)
            }
            const events = pages.flat()
            const resetPositions = head.resetPositions ?? []
            if (resetPositions.some(position => position > events.length)) throw new Error('Game-log source journal has an invalid restart boundary.')
            this.head = head
            this.tail = pages.length ? pages[pages.length - 1] : []
            this.loaded = true
            return copy({ checkpoint: head.checkpoint, current: head.current ?? head.checkpoint, events, resetPositions, initialClocks: head.initialClocks ?? { lastLootTime: 0, lastKillLootTime: 0 } })
        })
    }

    async start(checkpoint: GameLogData, initialClocks: GroupingClocks = { lastLootTime: 0, lastKillLootTime: 0 }): Promise<void> {
        const savedCheckpoint = copy(checkpoint)
        const clocks = copy(initialClocks)
        return this.serial(async () => {
            if (!Number.isFinite(clocks.lastLootTime) || !Number.isFinite(clocks.lastKillLootTime)) throw new Error('Game-log source grouping clocks are invalid.')
            const previous = this.loaded ? this.head : await this.readHead()
            const next: JournalHead = { version: 1, checkpoint: savedCheckpoint, current: savedCheckpoint, pages: [], resetPositions: [], initialClocks: clocks }
            await this.publishHead(next, previous)
            this.head = next
            this.tail = []
            this.loaded = true
            if (previous) await Promise.all(previous.pages.map(key => this.area.remove(key).catch(() => {})))
        })
    }

    /** Record that the live accumulator's grouping clocks were reset at startup. */
    async markRestart(): Promise<number[]> {
        return this.serial(async () => {
            if (!this.loaded || !this.head) throw new Error('Game-log source journal is not initialized.')
            const count = this.head.pages.length ? (this.head.pages.length - 1) * PAGE_SIZE + this.tail.length : 0
            const positions = this.head.resetPositions ?? []
            if ((!count && !this.head.initialClocks?.lastLootTime && !this.head.initialClocks?.lastKillLootTime) || positions[positions.length - 1] === count) return [...positions]
            const next = { ...this.head, resetPositions: [...positions, count] }
            await this.publishHead(next, this.head)
            this.head = next
            return [...next.resetPositions]
        })
    }

    async append(events: GameLogLine[], current: GameLogData): Promise<void> {
        const savedEvents = copy(events)
        const savedCurrent = copy(current)
        return this.serial(async () => {
            if (!this.loaded || !this.head) throw new Error('Game-log source journal is not initialized.')
            if (!savedEvents.length) {
                const next = { ...this.head, current: savedCurrent }
                await this.publishHead(next, this.head)
                this.head = next
                return
            }
            const hasTail = this.tail.length > 0 && this.tail.length < PAGE_SIZE
            const pending = (hasTail ? this.tail : []).concat(savedEvents)
            const pages = hasTail ? this.head.pages.slice(0, -1) : [...this.head.pages]
            const oldPage = hasTail ? this.head.pages[this.head.pages.length - 1] : undefined
            const written: string[] = []
            let tail: GameLogLine[] = []
            try {
                for (let offset = 0; offset < pending.length; offset += PAGE_SIZE) {
                    tail = pending.slice(offset, offset + PAGE_SIZE)
                    const key = `game-log-source-page-${this.newId()}`
                    await this.area.set(key, this.wrap(tail, 'log.journal.encode-page'))
                    written.push(key)
                    pages.push(key)
                }
                const next: JournalHead = { ...this.head, current: savedCurrent, pages }
                await this.publishHead(next, this.head)
                this.head = next
                this.tail = tail
            } catch (error) {
                if (!(error instanceof JournalCommitUnknown)) await Promise.all(written.map(key => this.area.remove(key).catch(() => {})))
                throw error
            }
            if (oldPage) await this.area.remove(oldPage).catch(() => {})
        })
    }

    /** Atomically replace a session while preserving the old head on any write failure. */
    async restore(checkpoint: GameLogData, events: GameLogLine[], current: GameLogData, resetPositions: number[] = [], initialClocks: GroupingClocks = { lastLootTime: 0, lastKillLootTime: 0 }): Promise<void> {
        const saved = copy({ checkpoint, events, current, resetPositions, initialClocks })
        return this.serial(async () => {
            if (!Number.isFinite(saved.initialClocks.lastLootTime) || !Number.isFinite(saved.initialClocks.lastKillLootTime)) throw new Error('Game-log source grouping clocks are invalid.')
            if (saved.resetPositions.some((position, index, values) => !Number.isSafeInteger(position) || position < 0 || position > saved.events.length || (index > 0 && position <= values[index - 1]))) throw new Error('Game-log source restart boundaries are invalid.')
            const previous = this.loaded ? this.head : await this.readHead()
            const written: string[] = []
            let tail: GameLogLine[] = []
            try {
                for (let offset = 0; offset < saved.events.length; offset += PAGE_SIZE) {
                    tail = saved.events.slice(offset, offset + PAGE_SIZE)
                    const key = `game-log-source-page-${this.newId()}`
                    await this.area.set(key, this.wrap(tail, 'log.journal.encode-page'))
                    written.push(key)
                }
                const next: JournalHead = { version: 1, checkpoint: saved.checkpoint, current: saved.current, pages: written, resetPositions: saved.resetPositions, initialClocks: saved.initialClocks }
                await this.publishHead(next, previous)
                this.head = next
                this.tail = tail
                this.loaded = true
            } catch (error) {
                if (!(error instanceof JournalCommitUnknown)) await Promise.all(written.map(key => this.area.remove(key).catch(() => {})))
                throw error
            }
            if (previous) await Promise.all(previous.pages.map(key => this.area.remove(key).catch(() => {})))
        })
    }
}

export { GameLogJournal, JournalCommitUnknown, PAGE_SIZE, cloneJournalValue, journalValuesEqual }
export type { JournalSnapshot }
