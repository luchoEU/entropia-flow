import '@jest/globals'
import {
    STORAGE_INVENTORY_,
    STORAGE_INVENTORY_STRINGS_,
    STORAGE_QUOTA_BYTES,
    STORAGE_QUOTA_BYTES_PER_ITEM,
    INVENTORY_LIMIT
} from '../../common/const'
import { Inventory } from '../../common/state'
import { traceOff } from '../../common/trace'
import { EMPTY_INVENTORY, REAL_INVENTORY_1, SIMPLE_ITEM_DATA } from '../examples'
import InventoryStorage from './inventoryStorage'
import IStorageArea from '../../chrome/IStorageArea'
import { DEFAULT_INVENTORY_FORMULA } from '../../stream/defaultInventoryFormula'
//import { test, beforeEach, describe, expect } from '@jest/globals'

traceOff()

//// Mock ////

class TestStorageArea implements IStorageArea {
    storage: any = {}

    async get(name: string): Promise<any> {
        return this.storage[name]
    }

    async set(name: string, value: any): Promise<void> {
        this.storage[name] = value
    }

    async remove(name: string): Promise<void> {
        this.storage[name] = undefined
    }

    async clear(): Promise<void> {
        this.storage = {}
    }
}

//// Test data ////

const INV: Inventory = {
    itemlist: [{
        id: '1',
        n: 'hola',
        q: '5',
        v: '2.33',
        c: 'chau',
        r: '0'
    }],
    meta: {
        date: 35,
        total: '2.33'
    }
}

const INV_STORED = "EAIBAQXDqQDEASM="
//{
//  itemlist: [{ id: '1', n: 'hola', q: '5', v: '2.33', c: 'chau', r: '0' }],
//  meta: { date: 35, total: '2.33' }
//}

const INV_STRINGS = "[\"chau\",\"hola\"]"
const DAY = 24 * 60 * 60 * 1000
const MS = 1 / DAY

function makeInv(day: number, id: string): Inventory {
    return {
        itemlist: [{
            ...SIMPLE_ITEM_DATA,
            n: `item-${id}`
        }],
        meta: { date: day * DAY }
    };
}

//// Tests /////

describe('inventory storage default limit', () => {
    let area: TestStorageArea
    let inv: InventoryStorage

    beforeEach(() => {
        area = new TestStorageArea()
        inv = new InventoryStorage(area)
    })

    describe('basic', () => {
        test('empty', async () => {
            expect(await inv.get()).toEqual([])
        })

        test('add 1', async () => {
            await inv.add(EMPTY_INVENTORY)
            expect(await inv.get()).toEqual([EMPTY_INVENTORY])
        })
    })

    describe('store', () => {
        test('save real data', async () => {
            await inv.add(REAL_INVENTORY_1)

            expect(Object.keys(area.storage).length).toBe(5)
            expect(area.storage[`${STORAGE_INVENTORY_STRINGS_}N`]).toBe(2)
            expect(area.storage[`${STORAGE_INVENTORY_STRINGS_}1`].length).toBe(STORAGE_QUOTA_BYTES_PER_ITEM)
            expect(area.storage[`${STORAGE_INVENTORY_STRINGS_}2`].length).toBe(4392)
            expect(area.storage[`${STORAGE_INVENTORY_}N`]).toBe(1)
            expect(area.storage[`${STORAGE_INVENTORY_}1`].length).toBe(8012)
        })

        test('set to storage', async () => {
            await inv.add(INV)
            expect(area.storage[`${STORAGE_INVENTORY_STRINGS_}N`]).toBe(1)
            expect(area.storage[`${STORAGE_INVENTORY_STRINGS_}1`]).toEqual(INV_STRINGS)
            expect(area.storage[`${STORAGE_INVENTORY_}N`]).toBe(1)
            expect(area.storage[`${STORAGE_INVENTORY_}1`]).toEqual(INV_STORED)
        })

        test('get from storage', async () => {
            area.storage[`${STORAGE_INVENTORY_STRINGS_}N`] = 1
            area.storage[`${STORAGE_INVENTORY_STRINGS_}1`] = INV_STRINGS
            area.storage[`${STORAGE_INVENTORY_}N`] = 1
            area.storage[`${STORAGE_INVENTORY_}1`] = INV_STORED
            expect(await inv.get()).toEqual([INV])
        })

        test('total size', async () => {
            for (let n = 1; n <= INVENTORY_LIMIT; n++) {
                await inv.add({
                    itemlist: [
                        ...REAL_INVENTORY_1.itemlist!, {
                            ...SIMPLE_ITEM_DATA,
                            id: (REAL_INVENTORY_1.itemlist!.length + 1).toString(),
                            n: `name${n}`
                        }
                    ],
                    meta: {
                        date: n
                    }
                })
            }

            let total = 0
            Object.keys(area.storage).forEach(key => {
                const v = area.storage[key]
                const len = v.length ?? JSON.stringify(v).length
                expect(len).toBeLessThanOrEqual(STORAGE_QUOTA_BYTES_PER_ITEM)
                total += len
            })
            //console.log(total)
            expect(total).toBeLessThanOrEqual(STORAGE_QUOTA_BYTES)
        })
    })

    describe('add', () => {
        test('recover data', async () => {
            await inv.add(REAL_INVENTORY_1)
            const newInv = new InventoryStorage(area)
            expect(await newInv.get()).toEqual([REAL_INVENTORY_1])
        })

        test('same inventory', async () => {
            await inv.add(REAL_INVENTORY_1)
            await inv.add(JSON.parse(JSON.stringify(REAL_INVENTORY_1)))
            const list = await inv.get()
            expect(list.length).toBe(1)
            expect(list[0].meta.lastDate).toBe(list[0].meta.date)
        })

        test('limit', async () => {
            for (let i = 1; i <= INVENTORY_LIMIT * 2; i++) {
                await inv.add(makeInv(i, `n${i}`));
            }
            const list = await inv.get()
            expect(list.length).toBe(INVENTORY_LIMIT)
        })
    })

    describe('days section tests', () => {
        test('keeps multiple items for the newest day', async () => {
            // same day
            await inv.add(makeInv(10, 'a'));
            await inv.add(makeInv(10, 'b'));
            await inv.add(makeInv(10, 'c'));

            const list = await inv.get();
            expect(list.length).toBe(3);
            expect(list.every(i => i.meta.date === 10 * DAY)).toBe(true);
        });

        test('preserves order newest to oldest after prune', async () => {
            await inv.add(makeInv(.3, 'b'));
            await inv.add(makeInv(.2, 'c'));
            await inv.add(makeInv(.1, 'd'));

            const list = await inv.get();
            const dates = list.map(i => i.meta.date / DAY);
            expect(dates).toEqual([.1, .2, .3]);
        });
    })

    test('date separator', async () => {
        await inv.add(makeInv(1, 'a'));
        await inv.add(makeInv(1.1, 'b'));
        await inv.add(makeInv(2, 'c'));
        const list = await inv.get()
        const days = list.map(i => i.meta.date / DAY);
        expect(days).toEqual([1, 1.1, 1.1 + MS, 2]);
        expect(list[2].log?.message).toBe(new Date(1 * DAY).toDateString());
    })
})

describe('inventory storage custom limit', () => {
    let area: TestStorageArea

    beforeEach(() => {
        area = new TestStorageArea()
    })

    test('does not remove items when exactly at limit', async () => {
        const inv = new InventoryStorage(area, 3, 0);
        for (let i = 0; i < 3; i++) {
            await inv.add(makeInv(i / 10, i.toString()));
        }

        const list = await inv.get();
        const days = list.map(i => i.meta.date / DAY);

        expect(days).toEqual([0, .1, .2]);
    });

    test('keep date', async () => {
        const inv = new InventoryStorage(area, 5, 2)
        for (let i = 1; i <= 10; i++) {
            await inv.add(makeInv(i, i.toString()), 3 * DAY);
        }
        const list = await inv.get()
        const days = list.map(i => i.meta.date / DAY);

        expect(days).toEqual([3, 8, 9, 9+MS, 10]);
    })

    test('no date when keep is at border', async () => {
        const inv = new InventoryStorage(area, 5, 2)
        await inv.add(makeInv(1, 'a'))
        await inv.add(makeInv(2, 'b'))
        for (let i = 1; i <= 9; i++) {
            await inv.add(makeInv(2 + i * .1, i.toString()), 2.6 * DAY);
        }
        const list = await inv.get()
        const days = list.map(i => i.meta.date / DAY);
        const byDays = list.map(i => i.meta.byDays);

        expect(days).toEqual([1, 2.6, 2.7, 2.8, 2.9]);
        expect(byDays).toEqual([true, false, false, false, false]);
    })
})

describe('inventory storage read failures', () => {
    it('preserves stored data and reports a corrupt inventory', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = new TestStorageArea()
        area.storage[`${STORAGE_INVENTORY_STRINGS_}N`] = 1
        area.storage[`${STORAGE_INVENTORY_STRINGS_}1`] = '[invalid'
        area.storage.otherSettings = 'keep'
        const inventory = new InventoryStorage(area)

        // ============================================================================
        // ACT
        // ============================================================================
        const read = inventory.get()

        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(read).rejects.toThrow()
        expect(area.storage.otherSettings).toBe('keep')
        expect(area.storage[`${STORAGE_INVENTORY_STRINGS_}1`]).toBe('[invalid')
    })

    it('retries loading after a temporary storage read failure', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = new TestStorageArea()
        const existing = new InventoryStorage(area)
        await existing.add(makeInv(1, '1'))
        const get = area.get.bind(area)
        let fail = true
        area.get = async name => {
            if (fail) throw new Error('Storage temporarily unavailable')
            return get(name)
        }
        const inventory = new InventoryStorage(area)

        // ============================================================================
        // ACT
        // ============================================================================
        const first = inventory.get()
        await expect(first).rejects.toThrow('Storage temporarily unavailable')
        fail = false
        const history = await inventory.get()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(history).toHaveLength(1)
        expect(history[0].itemlist?.[0].n).toBe('item-1')
    })
})

describe('inventory storage auction sales', () => {
    const START = 10 * DAY
    const at = (step: number) => START + step * 60 * 1000
    const row = (id: string, n: string, q: string, v: string, c: string) => ({ id, n, q, v, c, r: '0' })

    // Step 1 is the session start. Listed items sit in AUCTION until they sell.
    function snapshot(step: number, ped: number, listed: string[], loot: number): Inventory {
        const itemlist = [
            row('1', 'PED Card', '1', ped.toFixed(2), 'CARRIED'),
            row('2', 'Animal Hide', String(loot), (loot / 100).toFixed(2), 'CARRIED'),
            ...listed.map((name, index) => row(String(10 + index), name, '1', '5.00', 'AUCTION'))
        ]
        const total = itemlist.reduce((sum, item) => sum + Number(item.v), 0)
        return { itemlist, meta: { date: at(step), total: total.toFixed(2) } }
    }

    // 100 PED at the start, a repair of 30 at step 3, a sale paying 8 at step 6.
    function session(steps: number, sales: Record<number, string> = { 6: 'Mittens' }, listed = ['Mittens']): Inventory[] {
        let ped = 100
        const unsold = [...listed]
        return Array.from({ length: steps }, (_, index) => {
            const step = index + 1
            if (step === 3) ped -= 30
            if (sales[step]) { ped += 8; unsold.splice(unsold.indexOf(sales[step]), 1) }
            return snapshot(step, ped, unsold, step * 100)
        })
    }

    function calculate(history: Inventory[]): any {
        const context = {
            inventoryHistory: JSON.parse(JSON.stringify(history)),
            inventorySessionBoundary: START + 60 * 1000,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] },
            inventorySettings: { markupSettings: {} }
        }
        return new Function(...Object.keys(context), DEFAULT_INVENTORY_FORMULA +
            '\nreturn { huntingDiff: huntingDiff, auctionChanges: auctionChanges }')(...Object.values(context))
    }

    const huntingPed = (result: any) => result.huntingDiff.find((item: any) => item.n === 'PED Card')?.v

    async function record(snapshots: Inventory[], limit = 6, daysLimit = 2): Promise<Inventory[]> {
        const storage = new InventoryStorage(new TestStorageArea(), limit, daysLimit)
        for (const item of snapshots) await storage.add(item, at(1))
        return storage.get()
    }

    it('assigns a repair to the sale when one comparison covers both', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const snapshots = session(10)

        // ============================================================================
        // ACT
        // ============================================================================
        const result = calculate([snapshots[0], snapshots[9]])

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(huntingPed(result)).toBeUndefined()
        expect(result.auctionChanges[0].pedChange).toBe(-22)
    })

    it('keeps a repair in hunting after the history limit prunes the session', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const snapshots = session(20)

        // ============================================================================
        // ACT
        // ============================================================================
        const result = calculate(await record(snapshots))

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(huntingPed(result)).toBe('-30.00')
        expect(result.auctionChanges.map((change: any) => change.pedChange)).toEqual([8])
    })

    it('keeps both sides of every sale, including beyond the storage limit', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const listed = ['A', 'B', 'C', 'D']
        const snapshots = session(30, { 6: 'A', 10: 'B', 14: 'C', 18: 'D' }, listed)

        // ============================================================================
        // ACT
        // ============================================================================
        const list = await record(snapshots)

        // ============================================================================
        // ASSERT
        // ============================================================================
        const dates = list.filter(item => !item.log).map(item => item.meta.date)
        expect(dates).toEqual(expect.arrayContaining([1, 5, 6, 9, 10, 13, 14, 17, 18, 30].map(at)))
        const result = calculate(list)
        expect(huntingPed(result)).toBe('-30.00')
        expect(result.auctionChanges.map((change: any) => change.pedChange)).toEqual([8, 8, 8, 8])
    })

    it('prunes updates without sales as before', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const snapshots = session(20, {})

        // ============================================================================
        // ACT
        // ============================================================================
        const list = await record(snapshots)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(list.map(item => item.meta.date)).toEqual([1, 17, 18, 19, 20].map(at))
    })

    it('does not protect sales made before the session start', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const snapshots = session(20)
        const storage = new InventoryStorage(new TestStorageArea(), 6, 2)

        // ============================================================================
        // ACT
        // ============================================================================
        for (const item of snapshots) await storage.add(item, at(8))

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((await storage.get()).map(item => item.meta.date)).not.toContain(at(5))
    })
})
