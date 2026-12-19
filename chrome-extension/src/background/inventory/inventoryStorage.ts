import {
    CLASS_NEW_DATE,
    INVENTORY_DAYS_LIMIT,
    INVENTORY_LIMIT,
    STORAGE_INVENTORY_,
    STORAGE_INVENTORY_STRINGS_,
    STORAGE_QUOTA_BYTES_PER_ITEM
} from '../../common/const'
import { areEqualInventoryList, Inventory, makeLogInventory } from '../../common/state'
import { Component, traceError } from '../../common/trace'
import StringTable from './stringTable'
import IStorageArea from '../../chrome/IStorageArea'
import LZUTF8 from 'lzutf8'
import { serializeInventory, deserializeInventory, serializeStrings } from './inventorySerialization'
import { matchDate } from '../../common/date'

class InventoryStorage {
    private list: Array<Inventory> | undefined // sorted by date, oldest first (smallest date first)
    private revision = 0

    constructor(private area: IStorageArea, private limit: number = INVENTORY_LIMIT, private daysLimit: number = INVENTORY_DAYS_LIMIT) { }

    public getRevision(): number { return this.revision }
    /** Check ownership without exposing the cached list or accessing storage. */
    public isCached(list: Array<Inventory>): boolean { return this.list === list }
    public isCachedEmpty(): boolean { return this.list !== undefined && this.list.length === 0 }

    public async get(): Promise<Array<Inventory>> {
        if (!this.list) {
            this.list = await this._readFromStorage()
        }
        return this.list
    }

    private async _set(list: Array<Inventory>) {
        this.revision++
        this.list = list
        await this._writeToStorage(list)
    }

    public async tag(date: number, tag: any): Promise<void> {
        const list = await this.get()
        const item = list.find(v => v.meta.date == date)
        if (item !== undefined) {
            item.tag = {
                ...item.tag,
                ...tag
            }
            await this._set(list)
        }
    }

    public async add(inventory: Inventory, keepDate?: number): Promise<Array<Inventory>> {
        let pushNew = true
        const list = await this.get()
        if (list.length > 0) {
            const last = list[list.length - 1]
            if (this._toDateString(inventory.meta.date) === this._toDateString(last.meta.date)) {
                // same day
                if (areEqualInventoryList(inventory, last)) {
                    last.meta.lastDate = inventory.meta.date
                    if (inventory.tag !== undefined)
                        last.tag = { ...last.tag, ...inventory.tag }
                    pushNew = false
                }
            }
        }

        if (pushNew) {
            list.push(inventory)
            this._pruneInventory(list, keepDate)
        }

        await this._set(list)
        return list;
    }

    private _pruneInventory(list: Array<Inventory>, keepDate?: number) {
        if (list.length < 2) {
            return;
        }
        
        const keepItems = this.limit - this.daysLimit;
        const pruned: Inventory[] = [];
        list.sort((a, b) => b.meta.date - a.meta.date); // Sort most recent first
        const saleBounds = this._saleBounds(list, keepDate);
        let extra = 0; // sale snapshots kept on top of the limits

        let lastDay: string = this._toDateString(list[0].meta.date);
 
        for (let i = 0; i < list.length; i++) {
            const item = list[i];

            if (item.log?.class === CLASS_NEW_DATE) {
                // Skip date marker
                continue;
            }
           
            const currentDay = this._toDateString(item.meta.date);
            
            if (pruned.length - extra < keepItems) {
                if (currentDay !== lastDay) {
                    const invNewDate = makeLogInventory(CLASS_NEW_DATE, currentDay)
                    invNewDate.meta.date = item.meta.date + 1 // change it else it may be equal to inventor.meta.date
                    pruned.push(invNewDate)
                    lastDay = currentDay;
                }

                // Always keep the newest items
                pruned.push(item);
                item.meta.byDays = false;
                continue;
            }
            else if (saleBounds.has(item)) {
                extra++;
                pruned.push(item);
                item.meta.byDays = currentDay !== lastDay;
                lastDay = currentDay;
                continue;
            }
            else if (pruned.length - extra >= this.limit) {
                if (matchDate(item, keepDate)) {
                    if (!saleBounds.has(pruned[pruned.length - 1]))
                        pruned.pop();
                    pruned.push(item);
                    item.meta.byDays = true;
                }
                continue;
            }

            // Keep only the newest item of a new day or the item to keep
            if (currentDay !== lastDay || matchDate(item, keepDate)) {
                pruned.push(item);
                item.meta.byDays = currentDay !== lastDay;
                lastDay = currentDay;
            }
        }
        pruned.reverse();

        // Mutate original array to keep references
        list.length = 0;
        list.push(...pruned);
    }

    /**
     * Snapshots on both sides of each update since the session start that lowers
     * AUCTION stock. Keeping them stops pruning from merging a sale with other
     * updates, which would assign their PED changes (such as repairs) to the sale.
     */
    private _saleBounds(list: Array<Inventory>, sessionStart?: number): Set<Inventory> {
        const bounds = new Set<Inventory>();
        if (!sessionStart) return bounds;

        let newer: Inventory | undefined, newerStock: Map<string, number> | undefined;
        for (const item of list) { // most recent first
            if (item.log || !item.itemlist) continue;
            if ((item.meta.lastDate ?? item.meta.date) < sessionStart) break;

            const stock = new Map<string, number>();
            for (const row of item.itemlist) {
                if (row.c !== 'AUCTION') continue;
                const key = JSON.stringify([row.n, row.q, row.v]);
                stock.set(key, (stock.get(key) ?? 0) + 1);
            }
            if (newer && [...stock].some(([key, count]) => (newerStock!.get(key) ?? 0) < count)) {
                bounds.add(item);
                bounds.add(newer);
            }
            newer = item;
            newerStock = stock;
        }
        return bounds;
    }

    private _toDateString(date: number): string {
        const oldDate = new Date();
        oldDate.setTime(date);
        return oldDate.toDateString();
    }

    private async _readFromStorage(): Promise<Array<Inventory>> {
        let list: Array<Inventory> = []

        try {
            const sSplits = await this.area.get(`${STORAGE_INVENTORY_STRINGS_}N`)
            if (sSplits !== undefined) {
                let stringBest = ""
                for (let n = 1; n <= sSplits; n++) {
                    const s = await this.area.get(`${STORAGE_INVENTORY_STRINGS_}${n}`)
                    stringBest = stringBest + s
                }
                let stringJson: Array<string>
                if (stringBest[0] === '[') {
                    stringJson = JSON.parse(stringBest)
                } else {
                    stringJson = JSON.parse(LZUTF8.decompress(stringBest, { inputEncoding: 'Base64' }))
                }
                const strings = new StringTable(stringJson)

                const iSplits = await this.area.get(`${STORAGE_INVENTORY_}N`)
                let invStored = ""
                for (let m = 1; m <= iSplits; m++) {
                    const s = await this.area.get(`${STORAGE_INVENTORY_}${m}`)
                    invStored = invStored + s
                }
                let invData = LZUTF8.decompress(invStored, { inputEncoding: 'Base64', outputEncoding: 'ByteArray' })
                list = deserializeInventory(strings, Array.from(invData))
            }
        } catch (e) {
            traceError(Component.InventoryStorage, 'readFromStorage exception:', e)
            throw e
        }

        return list
    }

    private async _writeToStorage(list: Array<Inventory>) {
        const strings = serializeStrings(list)
        const stringStorage = strings.getToStore()
        const stringJson = JSON.stringify(stringStorage)
        const stringBase64 = LZUTF8.encodeBase64(LZUTF8.compress(stringJson))
        const stringBest = stringBase64.length < stringJson.length ? stringBase64 : stringJson
        const sSplits = Math.ceil(stringBest.length / STORAGE_QUOTA_BYTES_PER_ITEM)
        await this.area.set(`${STORAGE_INVENTORY_STRINGS_}N`, sSplits)
        for (let n = 1; n <= sSplits; n++) {
            const s = stringBest.slice((n - 1) * STORAGE_QUOTA_BYTES_PER_ITEM, n * STORAGE_QUOTA_BYTES_PER_ITEM)
            await this.area.set(`${STORAGE_INVENTORY_STRINGS_}${n}`, s)
        }

        const invData = Uint8Array.from(serializeInventory(strings, list))
        const invStored = LZUTF8.compress(invData, { outputEncoding: 'Base64' })
        const iSplits = Math.ceil(invStored.length / STORAGE_QUOTA_BYTES_PER_ITEM)
        await this.area.set(`${STORAGE_INVENTORY_}N`, iSplits)
        for (let m = 1; m <= iSplits; m++) {
            const s = invStored.slice((m - 1) * STORAGE_QUOTA_BYTES_PER_ITEM, m * STORAGE_QUOTA_BYTES_PER_ITEM)
            await this.area.set(`${STORAGE_INVENTORY_}${m}`, s)
        }
    }
}

export default InventoryStorage
