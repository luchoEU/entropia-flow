import MemoryStorageArea from "../../chrome/memoryStorageArea"
import { Inventory, ItemData } from "../../common/state"
import { getDifference } from "../../view/application/helpers/diff"
import InventoryManager from "./inventory"
import InventoryStorage from "./inventoryStorage"
import { INVENTORY_DAYS_LIMIT, INVENTORY_LIMIT } from "../../common/const"

if (typeof structuredClone === 'undefined') {
    const clone = (value: any): any => Array.isArray(value) ? value.map(clone) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)])) : value
    Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: clone })
}

const _adjust = async (itemlist: Array<ItemData>): Promise<Inventory> => {
    // pass through InventoryManager to clean data
    const inv = new InventoryManager(new InventoryStorage(new MemoryStorageArea()));
    const date = 0;
    await inv.onNew({ meta: { date }, itemlist}, date);
    const list = await inv.getList()
    return list[0];
}

test('exclusive inventory tracking falls back when a consumer receives a mutable reference', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const manager = new InventoryManager(new InventoryStorage(new MemoryStorageArea()), true)
    const item = { meta: { date: 0 }, itemlist: [{ id: '1', n: 'Synthetic', q: '1', v: '1.00', c: 'CARRIED' }] }
    await manager.onNewOwned(item, 0)
    const trackedBefore = manager.hasExclusiveHistory()
    // ============================================================================
    // ACT
    // ============================================================================
    const exposed = await manager.getList()
    exposed[0].itemlist![0].q = '2'
    const current = await manager.getList()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(trackedBefore).toBe(true)
    expect(manager.hasExclusiveHistory()).toBe(false)
    expect(current[0].itemlist![0].q).toBe('2')
})

test('owned additions isolate caller references and reject unusual values from fast tracking', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const manager = new InventoryManager(new InventoryStorage(new MemoryStorageArea()), true)
    const item = { meta: { date: 0 }, itemlist: [{ id: '1', n: 'Synthetic', q: '1', v: '1.00', c: 'CARRIED' }] }
    // ============================================================================
    // ACT
    // ============================================================================
    await manager.onNewOwned(item, 0)
    item.itemlist[0].q = '9'
    const isolated = (await manager.getListForStream())[0].itemlist![0].q
    await manager.onNewOwned({ ...item, tag: { unusual: NaN } } as any, 0)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(isolated).toBe('1')
    expect(manager.hasExclusiveHistory()).toBe(false)
})

test('does not track inventory whose projected quantity or value can expose a mutable object', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const history = [{ meta: { date: 1 }, itemlist: [{ id: '1', n: 'Ore', q: { nested: '1' }, v: '2', c: 'CARRIED' }] }]
    const storage = { get: async () => history, getRevision: () => 0 } as unknown as InventoryStorage
    const manager = new InventoryManager(storage, true)
    // ============================================================================
    // ACT
    // ============================================================================
    await manager.getListForStream()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(manager.hasVerifiedHistory()).toBe(false)
    expect(manager.hasExclusiveHistory()).toBe(false)
})

test('verifies owned history for each revision and revokes verification when it is exposed', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const manager = new InventoryManager(new InventoryStorage(new MemoryStorageArea()), true)
    await manager.onNewOwned({ meta: { date: 1 }, itemlist: [{ id: '1', n: 'Synthetic', q: '1', v: '1', c: 'CARRIED' }] }, 0)
    // ============================================================================
    // ACT
    // ============================================================================
    await manager.getListForStream()
    const verified = manager.hasVerifiedHistory()
    await manager.onNewOwned({ meta: { date: 86400000 }, itemlist: [{ id: '2', n: 'Other', q: '2', v: '2', c: 'CARRIED' }] }, 0)
    const afterRevision = manager.hasVerifiedHistory()
    await manager.getListForStream()
    const reverified = manager.hasVerifiedHistory()
    await manager.getList()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(verified).toBe(true)
    expect(afterRevision).toBe(true)
    expect(reverified).toBe(true)
    expect(manager.hasVerifiedHistory()).toBe(false)
})

test('keeps verified ownership while a validated inventory revision is being persisted', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let block = false, release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    const area = new MemoryStorageArea()
    const originalSet = area.set.bind(area)
    area.set = async (key, value) => { if (block) await held; await originalSet(key, value) }
    const storage = new InventoryStorage(area)
    const manager = new InventoryManager(storage, true)
    await manager.getListForStream()
    block = true
    // ============================================================================
    // ACT
    // ============================================================================
    const pending = manager.onNewOwned({ meta: { date: 1 }, itemlist: [{ id: '1', n: 'Ore', q: '1', v: '2', c: 'CARRIED' }] }, 0)
    while (storage.getRevision() === 0) await Promise.resolve()
    const duringSave = manager.hasVerifiedHistory()
    release()
    await pending
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(duringSave).toBe(true)
    expect(manager.hasVerifiedHistory()).toBe(true)
})

test('falls back to verification for overlapping owned inventory saves', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let block = false, release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    const area = new MemoryStorageArea()
    const originalSet = area.set.bind(area)
    area.set = async (key, value) => { if (block) await held; await originalSet(key, value) }
    const storage = new InventoryStorage(area)
    const manager = new InventoryManager(storage, true)
    await manager.getListForStream()
    const item = (id: string) => ({ meta: { date: 1 }, itemlist: [{ id, n: id, q: '1', v: '2', c: 'CARRIED' }] })
    block = true
    const first = manager.onNewOwned(item('1'), 0)
    while (storage.getRevision() === 0) await Promise.resolve()
    // ============================================================================
    // ACT
    // ============================================================================
    const second = manager.onNewOwned(item('2'), 0)
    while (storage.getRevision() < 2) await Promise.resolve()
    const during = manager.hasVerifiedHistory()
    release()
    await Promise.allSettled([first, second])
    const after = manager.hasVerifiedHistory()
    await manager.getListForStream()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(during).toBe(false)
    expect(after).toBe(false)
    expect(manager.hasVerifiedHistory()).toBe(true)
})

test('does not certify unusual owned inventory history', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const storage = new InventoryStorage(new MemoryStorageArea())
    ;(storage as any).list = [{ meta: { date: 1 }, itemlist: [{ n: 'Synthetic', q: '1', v: '1', c: 'CARRIED' }], tag: { unusual: NaN } }]
    const manager = new InventoryManager(storage, true)
    // ============================================================================
    // ACT
    // ============================================================================
    await manager.getListForStream()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(manager.hasVerifiedHistory()).toBe(false)
})

test('ordinary inventory additions retain caller mutation semantics and disable exclusive tracking', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const manager = new InventoryManager(new InventoryStorage(new MemoryStorageArea()), true)
    const item = { meta: { date: 0 }, itemlist: [{ id: '1', n: 'Synthetic', q: '1', v: '1.00', c: 'CARRIED' }] }
    // ============================================================================
    // ACT
    // ============================================================================
    await manager.onNew(item, 0)
    item.itemlist[0].q = '2'
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(manager.hasExclusiveHistory()).toBe(false)
    expect((await manager.getList())[0].itemlist![0].q).toBe('2')
})

test('completes source preparation without waiting for external inventory listeners', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const manager = new InventoryManager(new InventoryStorage(new MemoryStorageArea()))
    let release!: () => void, internal = false, external = false
    const gate = new Promise<void>(resolve => { release = resolve })
    manager.subscribeInternal(async () => { internal = true })
    manager.subscribeOnChanged(async () => { await gate; external = true })
    // ============================================================================
    // ACT
    // ============================================================================
    const added = manager.onNew({ meta: { date: 1 }, itemlist: [{ id: '1', n: 'Synthetic', q: '1', v: '1.00', c: 'CARRIED' }] }, 0)
    let timer!: ReturnType<typeof setTimeout>
    const completed = await Promise.race([added.then(() => true), new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), 1000) })])
    clearTimeout(timer)
    const externalBeforeRelease = external
    release()
    await added
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(completed).toBe(true)
    expect(internal).toBe(true)
    expect(externalBeforeRelease).toBe(false)
})

test('only notifications that expose inventory disable exclusive tracking', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const manager = new InventoryManager(new InventoryStorage(new MemoryStorageArea()), true)
    let notifications = 0
    manager.subscribeInternal(async () => { notifications++ })
    // ============================================================================
    // ACT
    // ============================================================================
    await manager.onNewOwned({ meta: { date: 0 }, itemlist: [{ id: '1', n: 'Synthetic', q: '1', v: '1', c: 'CARRIED' }] }, 0)
    const beforeExternalListener = manager.hasExclusiveHistory()
    manager.subscribeOnChanged(async () => {})
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(notifications).toBe(1)
    expect(beforeExternalListener).toBe(true)
    expect(manager.hasExclusiveHistory()).toBe(false)
})

describe('read items', () => {
    test('double space', async () => {
        const listJson = await _adjust([{
            id: "2566",
            n: "Zombies Trucker Cap  Blueprint",
            q: "1",
            v: "0.01",
            c: "Rocktropia Blueprint Book Tailoring Vol I (1891)"
        }])
        const listHtml = await _adjust([{
            id: "2566",
            n: "Zombies Trucker Cap Blueprint",
            q: "1",
            v: "0.01",
            c: "Rocktropia Blueprint Book Tailoring Vol I (1891)"
        }]);
        const diff = getDifference(listJson, listHtml);
        expect(diff).toEqual(null);
    })
})
