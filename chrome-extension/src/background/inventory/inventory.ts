import { CLASS_INFO, STRING_NO_DATA } from '../../common/const'
import { Inventory, ItemData, makeLogInventory } from '../../common/state'
import InventoryStorage from './inventoryStorage'

// The exclusive path accepts only ordinary detached data. Unusual values keep
// the existing conservative history validation instead of revision-only reuse.
async function isPlainInventoryData(value: unknown): Promise<boolean> {
    const pending = [value], seen = new Set<object>()
    let processed = 0, sliceStarted = performance.now()
    while (pending.length) {
        if (++processed % 256 === 0 && performance.now() - sliceStarted >= 8) {
            await new Promise<void>(resolve => {
                if (typeof MessageChannel === 'undefined') { setTimeout(resolve, 0); return }
                const channel = new MessageChannel()
                channel.port1.onmessage = () => { channel.port1.close(); channel.port2.close(); resolve() }
                channel.port2.postMessage(null)
            })
            sliceStarted = performance.now()
        }
        const item = pending.pop()
        if (item === null || item === undefined || typeof item === 'string' || typeof item === 'boolean') continue
        if (typeof item === 'number') { if (!Number.isFinite(item) || Object.is(item, -0)) return false; continue }
        if (typeof item !== 'object' || seen.has(item)) return false
        seen.add(item)
        const array = Array.isArray(item), proto = Object.getPrototypeOf(item)
        if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) return false
        if (Object.getOwnPropertySymbols(item).length) return false
        for (const name in item) if (!Object.prototype.hasOwnProperty.call(item, name)) return false
        const descriptors = Object.getOwnPropertyDescriptors(item)
        const names = Object.keys(descriptors)
        if (array && (names.length !== item.length + 1 || !names.includes('length'))) return false
        for (const name of names) {
            if (array && name === 'length') continue
            if (array && (!/^(0|[1-9]\d*)$/.test(name) || Number(name) >= item.length)) return false
            const descriptor = descriptors[name]
            if (!descriptor.enumerable || !('value' in descriptor)) return false
            pending.push(descriptor.value)
        }
    }
    return true
}

// Layouts may project these fields into their output; mutable values would
// let an inventory reference escape even when the layout itself is read-only.
function hasSafeProjectedValues(snapshot: Inventory): boolean {
    return !Array.isArray(snapshot.itemlist) || snapshot.itemlist.every(item =>
        item && (item.q === null || typeof item.q !== 'object') && (item.v === null || typeof item.v !== 'object'))
}

//// INVENTORY ////

class InventoryManager {
    private storage: InventoryStorage
    private listeners: Array<(list: Array<Inventory>) => Promise<void>> = []
    private internalListeners: Array<() => Promise<void>> = []
    private exclusiveHistory: boolean
    private verifiedRevision?: number
    private pendingVerifiedRevision?: { previous: number }
    private readonly verifiedSnapshots = new WeakMap<object, boolean>()
    private readonly emptyStreamHistories = new WeakSet<Array<Inventory>>()

    constructor(storage: InventoryStorage, exclusiveHistory = false) {
        this.storage = storage
        this.exclusiveHistory = exclusiveHistory
    }

    public getRevision(): number { return this.storage.getRevision() }
    /** A mutable reference leaving the owned pipeline invalidates revision-only reuse. */
    public hasExclusiveHistory(): boolean { return this.exclusiveHistory }
    public markHistoryExposed(): void { this.exclusiveHistory = false; this.verifiedRevision = undefined; this.pendingVerifiedRevision = undefined }
    public hasVerifiedHistory(): boolean {
        if (!this.exclusiveHistory) return false
        const revision = this.storage.getRevision()
        return this.verifiedRevision === revision || (!!this.pendingVerifiedRevision && this.verifiedRevision === this.pendingVerifiedRevision.previous && revision === this.pendingVerifiedRevision.previous + 1)
    }

    public subscribeOnChanged(callback: (list: Array<Inventory>) => Promise<void>): void {
        this.markHistoryExposed()
        this.listeners.push(callback);
    }

    /** Internal notification deliberately does not expose inventory references. */
    public subscribeInternal(callback: () => Promise<void>): void { this.internalListeners.push(callback) }

    public unsubscribeOnChanged(callback: (list: Array<Inventory>) => Promise<void>): void {
        this.listeners = this.listeners.filter(fn => fn !== callback);
    }

    private async notifyInternalChanged(): Promise<void> {
        for (const listener of this.internalListeners) await listener()
    }

    private async notifyChanged(list: Array<Inventory>): Promise<void> {
        for (const listener of this.listeners) {
            await listener(list);
        }
    }

    public async getList(): Promise<Array<Inventory>> {
        this.markHistoryExposed()
        return this.getListForStream()
    }

    /** Internal stream path; callers must not let these mutable references escape. */
    public async getListForStream(): Promise<Array<Inventory>> {
        const list = await this.storage.get()
        if (this.exclusiveHistory && !this.hasVerifiedHistory()) {
            try { await this.verifyHistory(list) } catch { this.verifiedRevision = undefined }
        }
        if (list.length === 0) {
            const empty = [makeLogInventory(CLASS_INFO, STRING_NO_DATA)]
            this.emptyStreamHistories.add(empty)
            return empty
        } else {
            return list;
        }
    }

    /** Check that a prepared history still represents the loaded inventory. */
    public isPreparedHistoryCurrent(list: Array<Inventory>): boolean {
        return this.storage.isCached(list) || (this.emptyStreamHistories.has(list) && this.storage.isCachedEmpty())
    }

    /** Revalidate an already prepared owned history without loading storage. */
    public async verifyPreparedHistory(list: Array<Inventory>): Promise<void> {
        if (this.exclusiveHistory && !this.hasVerifiedHistory() && this.storage.isCached(list)) {
            try { await this.verifyHistory(list) } catch { this.verifiedRevision = undefined }
        }
    }

    private async verifyHistory(list: Array<Inventory>): Promise<void> {
        const revision = this.storage.getRevision()
        this.verifiedRevision = undefined
        if (!Array.isArray(list) || Object.getPrototypeOf(list) !== Array.prototype || Object.getOwnPropertySymbols(list).length) return
        const properties = Object.getOwnPropertyDescriptors(list)
        if (Object.keys(properties).length !== list.length + 1) return
        for (let index = 0; index < list.length; index++) {
            const descriptor = properties[String(index)]
            if (!descriptor || !descriptor.enumerable || !('value' in descriptor) || !descriptor.value || typeof descriptor.value !== 'object') return
            const item = descriptor.value as Inventory
            if (!item.meta || typeof item.meta.date !== 'number' || !Number.isFinite(item.meta.date)) return
            let valid = this.verifiedSnapshots.get(item)
            if (valid === undefined) {
                valid = await isPlainInventoryData(item)
                if (!this.exclusiveHistory || this.storage.getRevision() !== revision) return
                if (valid && !hasSafeProjectedValues(item)) { this.markHistoryExposed(); return }
                this.verifiedSnapshots.set(item, valid)
            }
            if (!valid) return
        }
        if (this.exclusiveHistory && this.storage.getRevision() === revision) this.verifiedRevision = revision
    }

    public async getLatestInventoryDate(validOnly = false): Promise<number | undefined> {
        const list = await this.storage.get()
        return [...list].reverse().find(entry => entry.log === undefined && Array.isArray(entry.itemlist) && (!validOnly || (Number.isFinite(entry.meta?.date) && entry.meta.date > 0)))?.meta.date
    }

    public async onNew(inventory: Inventory, keepDate: number): Promise<Array<Inventory>> {
        this.markHistoryExposed()
        return this.addInventory(inventory, keepDate)
    }

    /** Transfer a newly fetched snapshot to the owned pipeline without exposing it. */
    public async onNewOwned(inventory: Inventory, keepDate: number): Promise<number> {
        const owned = structuredClone(inventory)
        const valid = await isPlainInventoryData(owned) && hasSafeProjectedValues(owned)
        if (!valid) this.markHistoryExposed()
        // A validated owned snapshot stays safe while its storage write is in
        // flight. Concurrent additions fall back to a fresh verification.
        if (this.pendingVerifiedRevision) { this.pendingVerifiedRevision = undefined; this.verifiedRevision = undefined }
        const pending = valid && this.hasVerifiedHistory() ? { previous: this.storage.getRevision() } : undefined
        this.pendingVerifiedRevision = pending
        try {
            await this.addInventory(owned, keepDate)
            if (valid && this.exclusiveHistory) this.verifiedSnapshots.set(owned, true)
            if (pending && this.pendingVerifiedRevision === pending && this.exclusiveHistory && this.storage.getRevision() === pending.previous + 1) this.verifiedRevision = this.storage.getRevision()
            return owned.meta.date
        } finally { if (this.pendingVerifiedRevision === pending) this.pendingVerifiedRevision = undefined }
    }

    private async addInventory(inventory: Inventory, keepDate: number): Promise<Array<Inventory>> {
        if (inventory.log === undefined)
            this._adjust(inventory)
        const list = await this.storage.add(inventory, keepDate)
        await this.notifyInternalChanged()
        void this.notifyChanged(list)
        return list
    }

    private _adjust(inventory: Inventory) {
        let total = 0;
        inventory.itemlist?.forEach(item => {
            total += Number(item.v)

            item.n = item.n.replace(/&amp;/g, "&"); // Some names have '&amp;' in json but a & when read from html, like 'A&amp;P Series Mayhem LP-100, Modified (L)'
            item.n = item.n.replace(/&apos;/g, "'"); // Some names have '&apos;' in json but a ' when read from html
            item.n = item.n.replace(/\s{2,}/g, ' '); // Some blueprints from Rocktropia have extra spaces
            item.n = item.n.trim(); // Remove extra space at the end of 'Mission Galactica Coin (Green) '

            item.c = item.c.replace(/\n/g, " "); // The Hub container has '\n' in json but a space when read from html
            item.c = item.c.replace(/&apos;/g, "'"); // Bukin has '&apos;' in json

            item.v = item.v.replace(/,/g, ""); // remove thousand separator
            item.v = parseFloat(item.v).toFixed(2);

            const c_index = item.c.lastIndexOf('(');
            const res = item.c.match(/.*\(([\d)]+)\)/);
            if (res !== null) {
                item.c = item.c.substring(0, c_index).trim();
                item.r = res[1];
            } else {
                item.r = '0';
            }
        })
        inventory.itemlist?.sort((a: ItemData, b: ItemData) => Number(a.id) - Number(b.id)) // sort them because they come in a different order from html or ajax
        inventory.meta = {
            date: (new Date()).getTime(),
            total: total.toFixed(2)
        }
    }
}

export default InventoryManager
