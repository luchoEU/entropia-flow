import { OwnedPending } from './ownedPending'
function snapshot(names: string[] = [], show = false) {
 const owned = [{ n:'Ore', c:'A', q:'1', v:'2.00' }, { n:'Ore', c:'AUCTION', q:'1', v:'3.00' }, { n:'Oil', c:'A', q:'1', v:'4.00' }].map(row => ({ ...row, hidden:{ name:names.includes(row.n), container:false, value:false, any:names.includes(row.n) } }))
 const rows = owned.map(item => ({ ...item, hidden:item.hidden.any }))
 return { layout:{ htmlTemplate:'<div class="header"></div>' }, data:{ traderSource:{ hidden:{ name:names, show } }, traderInventory:{ owned }, traderItemMetadata:{}, ownedView:{ rows, groups:[{ name:'A' },{ name:'AUCTION' }], count:3, total:'9.00', mu:false } } } as any
}
it('projects a pending hide for all matching rows, totals and groups without mutating input', () => {
 // ============================================================================
 // ARRANGE
 // ============================================================================
 const pending = new OwnedPending(), original = snapshot()
 // ============================================================================
 // ACT
 // ============================================================================
 pending.begin('Ore', true)
 const result: any = pending.project(original).single
 // ============================================================================
 // ASSERT
 // ============================================================================
 expect(result.data.ownedView).toMatchObject({ count:1, total:'4.00', rows:[{ n:'Oil' }], groups:[{ name:'A', count:1, total:'4.00' }] })
 expect(original.data.ownedView.rows).toHaveLength(3)
 expect(result.layout.htmlTemplate).toContain('Saving')
})
it('ignores stale action outcomes and waits for matching authoritative state', () => {
 // ============================================================================
 // ARRANGE
 // ============================================================================
 const pending = new OwnedPending(), before = snapshot([], true)
 const older = pending.begin('Ore', false), newer = pending.begin('Ore', true)
 // ============================================================================
 // ACT
 // ============================================================================
 pending.finish('Ore', older, false)
 pending.finish('Ore', newer, true)
 const stale: any = pending.project(before).single
 const fresh = snapshot(['Ore'], true)
 // ============================================================================
 // ASSERT
 // ============================================================================
 expect(stale.data.ownedView.rows[0].hidden).toBe(true)
 expect(pending.project(fresh).single).toBe(fresh)
})
it('rolls back failure and waits for a fresh snapshot on unknown outcome', () => {
 // ============================================================================
 // ARRANGE
 // ============================================================================
 const pending = new OwnedPending(), before = snapshot([], true)
 let sequence = pending.begin('Ore', true)
 // ============================================================================
 // ACT
 // ============================================================================
 pending.finish('Ore', sequence, false)
 const rolledBack = pending.project(before).single
 sequence = pending.begin('Ore', true)
 pending.project(before)
 pending.finish('Ore', sequence, false, true)
 const waiting = pending.project(before).single, fresh = snapshot([], true)
 pending.resolve('Ore', sequence, false)
 // ============================================================================
 // ASSERT
 // ============================================================================
 expect(rolledBack).toBe(before)
 expect(waiting).not.toBe(before)
 expect(pending.project(fresh).single).toBe(fresh)
})
it('keeps a favorite visible as an unowned placeholder after a pending hide', () => {
 // ============================================================================
 // ARRANGE
 // ============================================================================
 const pending = new OwnedPending(), before = snapshot()
 before.data.ownedView.favorites = true
 before.data.ownedView.filter = ''
 // ============================================================================
 // ACT
 // ============================================================================
 pending.begin('Ore', true)
 const result: any = pending.project(before).single
 // ============================================================================
 // ASSERT
 // ============================================================================
 expect(result.data.ownedView.rows.filter((row: any) => row.n === 'Ore')).toMatchObject([{ n:'Ore', c:'NOT OWNED', q:'0', v:'0.00', hidden:true }])
 expect(result.data.ownedView.count).toBe(1)
 expect(result.data.ownedView.groups).toContainEqual(expect.objectContaining({ name:'NOT OWNED', count:1 }))
})
it('retains an unhide when hidden rows are turned off before confirmation', () => {
 // ============================================================================
 // ARRANGE
 // ============================================================================
 const pending = new OwnedPending(), shown = snapshot(['Ore'], true)
 pending.project(shown)
 pending.begin('Ore', false)
 const filtered = snapshot(['Ore'], false)
 filtered.data.traderInventory.owned = filtered.data.traderInventory.owned.filter((item: any) => item.n !== 'Ore')
 filtered.data.ownedView.rows = filtered.data.ownedView.rows.filter((item: any) => item.n !== 'Ore')
 filtered.data.ownedView.count = 1
 filtered.data.ownedView.total = '4.00'
 // ============================================================================
 // ACT
 // ============================================================================
 const result: any = pending.project(filtered).single
 // ============================================================================
 // ASSERT
 // ============================================================================
 expect(result.data.ownedView.count).toBe(3)
 expect(result.data.ownedView.total).toBe('9.00')
 expect(result.data.ownedView.rows.filter((row: any) => row.n === 'Ore')).toHaveLength(2)
})
