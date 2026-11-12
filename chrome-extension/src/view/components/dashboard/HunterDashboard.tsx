import ClientConnectionRetry from '../client/ClientConnectionRetry'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import DashboardSection from './DashboardSection'
import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { useAtomValue, useSetAtom, useAtom } from 'jotai'
import { statusAtom } from '../../application/atoms/status'
import { connectionAtom, setConnectionWebSocketAtom } from '../../application/atoms/connection'
import { HunterSessionSnapshot } from '../../application/atoms/last'
import { streamRenderDataAtom } from '../../application/atoms/stream'
import { streamActionAtom } from '../../application/atoms/streamActions'
import { cloneSortList, SORT_VALUE_DESCENDING, nextSortType, sortTypeToColumnIndex } from '../../application/helpers/inventory.sort'
import { getValueWithMarkup } from '../../application/helpers/items'
import { sortByMu, DashboardSort, MuSortMode } from '../../application/helpers/trader'
import { STRING_CONNECTING, URL_MY_ITEMS_PAGE } from '../../../common/const'
import { dateToString } from '../../../common/date'
import { unitText, nextUnit, unitDescription, UNIT_PERCENTAGE, ItemState, ItemsMap, MarkupUnit } from '../../application/state/items'
import { GameLogGlobal } from '../../../background/client/gameLogData'
import { readHunterChanges } from '../../application/helpers/hunterStreamData'

export const dashboardStatusCollapsedAtom = atomWithStorage('jotai-v1-dashboard-statusCollapsed', false)
export const dashboardInventoryExpandedAtom = atomWithStorage('jotai-v1-dashboard-inventoryExpanded', false)
export const dashboardItemsExpandedAtom = atomWithStorage('jotai-v1-dashboard-itemsExpanded', false)
export const dashboardGlobalsExpandedAtom = atomWithStorage('jotai-v1-dashboard-globalsExpanded', false)
export const dashboardViewModeAtom = atomWithStorage<'list' | 'tree' | 'favorites'>('jotai-v1-dashboard-viewMode', 'list')
export const hunterItemsViewModeAtom = atomWithStorage<'list' | 'tree'>('jotai-v1-hunter-itemsViewMode', 'list')
export const hunterTreeExpandedAtom = atomWithStorage<{ looted: boolean, decayed: boolean, excluded: boolean }>(
    'jotai-v1-hunter-treeExpanded', { looted: true, decayed: true, excluded: true }
)

type ItemCategory = 'looted' | 'decayed' | 'excluded'

function categorizeItem(item: { q: string, e?: boolean }): ItemCategory {
    if (item.e) return 'excluded'
    const qty = Number(item.q)
    return qty > 0 ? 'looted' : 'decayed'
}

const CATEGORY_LABELS: Record<ItemCategory, string> = {
    looted: 'Looted',
    decayed: 'Decayed',
    excluded: 'Excluded',
}

function getDeltaClass(delta: number | undefined) {
    if (delta === undefined || Math.abs(delta) < 0.005) delta = 0
    if (delta > 0) return 'positive'
    if (delta < 0) return 'negative'
    return ''
}

const DashboardItemRow = ({ item, material, showMarkup, exclude, include, saveMarkup }: {
    item: { key: number, n: string, q: string, v: string, e?: boolean },
    material?: ItemState,
    showMarkup: boolean,
    exclude: (key: number) => void,
    include: (key: number) => void,
    saveMarkup: (name: string, value: string, unit: MarkupUnit) => Promise<boolean>
}) => {
    const [editing, setEditing] = useState(false)
    const [value, setValue] = useState('')
    const [unit, setUnit] = useState<MarkupUnit>(UNIT_PERCENTAGE)
    const valueMU = showMarkup && material?.markup?.value ? getValueWithMarkup(item.q, item.v, material) : undefined
    return <tr className={item.e ? 'dashboard-item-excluded' : ''}>
        <td>{item.e
            ? <span className='dashboard-item-action' title='Include this item' onClick={() => include(item.key)}>+</span>
            : <span className='dashboard-item-action' title='Exclude this item' onClick={() => exclude(item.key)}>✕</span>}</td>
        <td>{item.n}</td><td className='dashboard-col-right'>{item.q}</td><td className='dashboard-col-right'>{item.v}</td>
        {showMarkup && <>
            <td className='dashboard-col-right'>{valueMU !== undefined ? (valueMU - parseFloat(item.v || '0')).toFixed(2) : '—'}</td>
            <td className='dashboard-mu-cell dashboard-col-right'>{editing
                ? <div className='dashboard-mu-edit'>
                    <input type='text' value={value} onChange={e => setValue(e.target.value)} autoFocus />
                    <span className='dashboard-mu-unit' title={`Unit: ${unitDescription(unit)}`} onClick={() => setUnit(nextUnit(unit))}>{unitText(unit)}</span>
                    <span className='dashboard-item-action' style={{ visibility: 'visible' }} onClick={async () => { if (await saveMarkup(item.n, value, unit)) setEditing(false) }}>✓</span>
                    <span className='dashboard-item-action' style={{ visibility: 'visible' }} onClick={() => setEditing(false)}>✕</span>
                </div>
                : <span className='dashboard-mu-display'><span className='dashboard-mu-value'>{material?.markup?.value ? `${material.markup.value}${unitText(material.markup.unit ?? UNIT_PERCENTAGE)}` : '—'}</span>
                    <span className='dashboard-mu-edit-btn' title='Edit markup' onClick={() => { setValue(material?.markup?.value ?? '100'); setUnit(material?.markup?.unit ?? UNIT_PERCENTAGE); setEditing(true) }}>✎</span></span>}</td>
            <td className='dashboard-col-right'>{valueMU !== undefined ? valueMU.toFixed(2) : item.v}</td>
        </>}
    </tr>
}

const HunterDashboard = () => {
    const statusData = useAtomValue(statusAtom)
    const connectionState = useAtomValue(connectionAtom)
    const streamData = useAtomValue(streamRenderDataAtom)
    const common = streamData.commonData
    const huntData = streamData.layoutData['entropiaflow.hunt']
    const errors = (common.sharedModuleErrors ?? {}) as Record<string, string>
    const hunter = common.hunterItems as any
    const hunterOutput = hunter?.selectedOutput
    const moduleState = readHunterChanges(hunterOutput, errors.hunterItems ?? hunter?.selectedError ?? 'Hunter items module is missing. Restore or enable it in Stream.')
    const changes = moduleState.value
    const diff = changes?.huntingDiff
    const [showMarkup, setShowMarkup] = useState(false)
    const delta = changes ? (showMarkup ? changes.huntingDeltaWithMarkup : changes.huntingDeltaNoMarkup) : undefined
    const markups = ((common.inventorySettings as any)?.markupSettings ?? {}) as Record<string, any>
    const itemsMap: ItemsMap = Object.fromEntries(Object.entries(markups).map(([name, markup]) => [name, { markup }]))
    const itemsTotalPed = delta === undefined ? 0 : delta - ((common.inventorySessionSettings as any)?.peds ?? []).reduce((sum: number, ped: any) => sum + Number(ped.value || 0), 0)
    const runStreamAction = useSetAtom(streamActionAtom)
    const [actionError, setActionError] = useState('')
    const changeInclusion = async (key: number, type: 'include' | 'exclude') => {
        const item = diff?.find(row => row.key === key)
        if (!item) { setActionError('The item is no longer available.'); return }
        const result = await runStreamAction(type === 'include' ? { type: 'include', name: item.n } : { type: 'exclude', name: item.n })
        setActionError('error' in result ? result.error : '')
    }
    const exclude = (key: number) => { void changeInclusion(key, 'exclude') }
    const include = (key: number) => { void changeInclusion(key, 'include') }
    const saveMarkup = async (name: string, value: string, unit: MarkupUnit) => {
        const result = await runStreamAction({ type: 'markup', name, value, unit })
        setActionError('error' in result ? result.error : '')
        return result.ok
    }
    const [undoState, setUndoState] = useState<{ snapshot: HunterSessionSnapshot, remaining: number } | null>(null)
    const undoTimerRef = useRef<ReturnType<typeof setInterval>>(undefined)
    const snapshotRef = useRef<HunterSessionSnapshot>(undefined)
    const doReset = useCallback(async () => {
        const result = await runStreamAction({ type: 'reset' })
        if ('error' in result || !result.snapshot) {
            setActionError('error' in result ? result.error : 'Session reset did not return an undo snapshot')
            return
        }
        setActionError('')
        snapshotRef.current = result.snapshot
        setUndoState({ snapshot: result.snapshot, remaining: 5 })
        clearInterval(undoTimerRef.current)
        undoTimerRef.current = setInterval(() => {
            setUndoState(prev => {
                if (!prev || prev.remaining <= 1) {
                    clearInterval(undoTimerRef.current)
                    return null
                }
                return { ...prev, remaining: prev.remaining - 1 }
            })
        }, 1000)
    }, [runStreamAction])
    const doUndo = useCallback(async () => {
        if (!snapshotRef.current) return
        clearInterval(undoTimerRef.current)
        const result = await runStreamAction({ type: 'undo', snapshot: snapshotRef.current })
        if ('error' in result) { setActionError(result.error); return }
        clearInterval(undoTimerRef.current)
        setUndoState(null)
        setActionError('')
    }, [runStreamAction])
    useEffect(() => () => clearInterval(undoTimerRef.current), [])
    const setWebSocket = useSetAtom(setConnectionWebSocketAtom)

    const [statusCollapsed, setStatusCollapsed] = useAtom(dashboardStatusCollapsedAtom)
    const [showItems, setShowItems] = useAtom(dashboardItemsExpandedAtom)
    const [showGlobals, setShowGlobals] = useAtom(dashboardGlobalsExpandedAtom)
    const [sort, setSort] = useState<DashboardSort>({ mode: 'standard', sortType: SORT_VALUE_DESCENDING })
    const [itemFilter, setItemFilter] = useState('')
    const [globalFilter, setGlobalFilter] = useState('')
    const [itemsViewMode, setItemsViewMode] = useAtom(hunterItemsViewModeAtom)
    const [treeExpanded, setTreeExpanded] = useAtom(hunterTreeExpandedAtom)

    // Hunt stats from stream render data
    const returnPct = (huntData?.return_ as string) || '--'
    const dpp = (huntData?.dpp as string) || '--'
    const dps = (huntData?.dps as string) || '--'
    const isKilling = huntData?.isKilling as boolean
    const killDecay = (huntData?.lastKillDecay as string) ?? ''
    const killLoot = (huntData?.lastKillLoot as string) ?? ''

    // Cache last-kill data across fighting/idle transitions
    const lastKillCache = useRef({ decay: '', loot: '' })
    if (!isKilling && killDecay) {
        lastKillCache.current = { decay: killDecay, loot: killLoot }
    }
    const cached = lastKillCache.current
    const lastReturn = cached.decay && cached.loot && parseFloat(cached.decay) > 0
        ? ((parseFloat(cached.loot) / parseFloat(cached.decay)) * 100).toFixed(1) + '%'
        : '--'

    const statistics = (common.gameLogStats as any)?.statistics
    const killCount = statistics?.killsStats?.count ?? 0
    const hasSessionData = killCount > 0 || (diff != null && diff.length > 0) || (changes?.auctionChanges.length ?? 0) > 0
    const allItems = useMemo(() => {
        if (sort.mode === 'standard') {
            return cloneSortList(diff ?? [], sort.sortType)
        }
        return sortByMu(diff ?? [], itemsMap, sort.mode, sort.desc)
    }, [diff, sort, itemsMap])
    const itemFilterLower = itemFilter.toLowerCase()
    const items = itemFilterLower
        ? allItems.filter(item => item.n.toLowerCase().includes(itemFilterLower))
        : allItems
    const groupedItems = useMemo(() => {
        const groups: Record<ItemCategory, typeof items> = { looted: [], decayed: [], excluded: [] }
        for (const item of items) {
            groups[categorizeItem(item)].push(item)
        }
        return groups
    }, [items])

    const groupTotals = useMemo(() => {
        const totals: Record<ItemCategory, number> = { looted: 0, decayed: 0, excluded: 0 }
        for (const cat of ['looted', 'decayed', 'excluded'] as ItemCategory[]) {
            totals[cat] = groupedItems[cat].reduce((sum, item) =>
                sum + (showMarkup
                    ? getValueWithMarkup(item.q, item.v, itemsMap[item.n])
                    : parseFloat(item.v || '0')), 0)
        }
        return totals
    }, [groupedItems, showMarkup, itemsMap])

    const toggleTreeGroup = (group: ItemCategory) => {
        setTreeExpanded(prev => ({ ...prev, [group]: !prev[group] }))
    }

    const avatarName = (common.currentInventory as any)?.snapshotAvatar as string
    const globalEvents = (common.gameLogEvents as any)?.globalEvents
    const allGlobals = avatarName && Array.isArray(globalEvents) ? (globalEvents as GameLogGlobal[]).filter(g => g.player === avatarName) : []
    const missingLog = changes && (!statistics || !Array.isArray(globalEvents) || (common.gameLogStats as any)?.statsSourceAvailable === false || (common.gameLogEvents as any)?.sourceAvailable === false)
    const logError = errors.gameLogStats || errors.gameLogEvents || (missingLog ? 'Game-log statistics or events are unavailable. Check the gameLogStats and gameLogEvents modules and game-log storage.' : '')
    const globalFilterLower = globalFilter.toLowerCase()
    const globals = globalFilterLower
        ? allGlobals.filter(g => g.name?.toLowerCase().includes(globalFilterLower))
        : allGlobals
    const globalsTotalPed = allGlobals.reduce((sum, g) => sum + (g.value || 0), 0)

    // Connection status
    const itemsConnected = statusData.class !== 'error' && statusData.message !== STRING_CONNECTING
    const clientStatus = connectionState.client.status
    const clientConnected = clientStatus.includes('connected') && !clientStatus.includes('not connected') && !clientStatus.includes('disconnected')

    // Sort helpers
    const sortArrow = (col: number | 'mu-ped' | 'total') => {
        if (typeof col === 'number') {
            if (sort.mode !== 'standard') return ''
            const { column: sortCol, ascending: sortAsc } = sortTypeToColumnIndex(sort.sortType)
            return sortCol === col ? (sortAsc ? ' ▲' : ' ▼') : ''
        }
        if (sort.mode === col) return sort.desc ? ' ▼' : ' ▲'
        return ''
    }
    const onStandardSort = (col: number) => {
        const st = sort.mode === 'standard' ? sort.sortType : SORT_VALUE_DESCENDING
        setSort({ mode: 'standard', sortType: nextSortType(col, st) })
    }
    const onMuSort = (mode: 'mu-ped' | 'total') => {
        if (sort.mode === mode) setSort({ mode, desc: !sort.desc })
        else setSort({ mode, desc: true })
    }

    return (
        <div className='dashboard-page'>
            {actionError && <div role='alert'>{actionError}</div>}
            {!statusCollapsed && <div className='dashboard-card'>
                <div className='dashboard-connection'>
                    <div className='dashboard-connection-item' title={itemsConnected
                        ? 'Receiving inventory data from the items page'
                        : 'Not receiving data. Open entropiauniverse.com/account/items and keep the tab open.'}>
                        <span className={`dashboard-connection-dot ${itemsConnected ? 'dashboard-connection-dot-green' : 'dashboard-connection-dot-red'}`} />
                        <div>
                            <span>Items page</span>
                            {itemsConnected
                                ? <span className='dashboard-connection-status'>{statusData.message}</span>
                                : <a className='dashboard-connection-link'
                                     href={URL_MY_ITEMS_PAGE}
                                     onClick={(e) => { e.preventDefault(); chrome.tabs.create({ url: URL_MY_ITEMS_PAGE }) }}>
                                    Open items page
                                </a>}
                        </div>
                    </div>
                    <div className='dashboard-connection-item' title={clientConnected
                        ? `Connected to ${connectionState.client.webSocket}`
                        : 'Client not connected. Make sure the Entropia Flow Client app is running.'}>
                        <span className={`dashboard-connection-dot ${clientConnected ? 'dashboard-connection-dot-green' : 'dashboard-connection-dot-red'}`} />
                        <div>
                            <span>Client</span>
                            {clientConnected
                                ? <span className='dashboard-connection-status'>connected</span>
                                : <div className='dashboard-connection-offline'>
                                    <input className='dashboard-connection-url'
                                           value={connectionState.client.webSocket}
                                           onChange={(e) => setWebSocket(e.target.value)}
                                           title='WebSocket URL' />
                                </div>}
                        </div>
                        <ClientConnectionRetry />
                    </div>
                    <span className='dashboard-connection-collapse' title='Click to collapse connection status'
                          onClick={() => setStatusCollapsed(true)}>▴</span>
                </div>
            </div>}
            {moduleState.error && <div role='alert'>{moduleState.error}</div>}
            {logError && <div role='alert'>{logError}</div>}
            {(hunterOutput as any)?.available === false && Array.isArray(common.inventoryHistory) && <button onClick={doReset}>Start session</button>}
            {changes && (<>
                <div className='dashboard-reset-row'>
                    {undoState
                        ? <>
                            <span className='dashboard-reset-pending'>Session reset</span>
                            <span className='dashboard-reset-undo' onClick={doUndo}>Undo ({undoState.remaining})</span>
                        </>
                        : <span className={`dashboard-reset-btn${hasSessionData ? '' : ' dashboard-reset-disabled'}`}
                              onClick={hasSessionData ? doReset : undefined}>Reset Session</span>}
                </div>
                <div className='dashboard-stats'>
                    <div className={`dashboard-stat dashboard-stat-${getDeltaClass(delta)}`}>
                        <span className='dashboard-stat-label'>Delta</span>
                        <span className='dashboard-stat-value'>{delta?.toFixed(2)} PED</span>
                    </div>
                    <div className='dashboard-stat'>
                        <span className='dashboard-stat-label'>Return</span>
                        <span className='dashboard-stat-value'>{returnPct}</span>
                    </div>
                    <div className='dashboard-stat'>
                        <span className='dashboard-stat-label'>DPP</span>
                        <span className='dashboard-stat-value'>{dpp}</span>
                    </div>
                    <div className='dashboard-stat'>
                        <span className='dashboard-stat-label'>DPS</span>
                        <span className='dashboard-stat-value'>{dps}</span>
                    </div>
                </div>
                <div className='dashboard-stats'>
                    <div className='dashboard-stat'>
                        <span className='dashboard-stat-label'>Kills</span>
                        <span className='dashboard-stat-value'>{statistics ? killCount : '—'}</span>
                    </div>
                    <div className='dashboard-stat'>
                        <span className='dashboard-stat-label'>Current Kill</span>
                        <span className='dashboard-stat-value'>{isKilling ? killDecay : '--'}</span>
                    </div>
                    <div className='dashboard-stat'>
                        <span className='dashboard-stat-label'>Last Kill</span>
                        <span className='dashboard-stat-value'>{cached.decay || '--'}</span>
                    </div>
                    <div className='dashboard-stat'>
                        <span className='dashboard-stat-label'>Last Return</span>
                        <span className='dashboard-stat-value'>{lastReturn}</span>
                    </div>
                </div>
                <DashboardSection
                    title='ITEMS'
                    total={`${(itemsTotalPed ?? 0).toFixed(2)} PED`}
                    count={allItems.length}
                    countLabel='items'
                    expanded={showItems}
                    onToggle={() => setShowItems(s => !s)}
                    actions={<>
                        <div className='storage-view-modes' onClick={e => e.stopPropagation()}>
                            <span className={`storage-view-btn ${itemsViewMode === 'list' ? 'storage-view-btn-active' : ''}`}
                                onClick={() => setItemsViewMode('list')} title='List view'>☰</span>
                            <span className={`storage-view-btn ${itemsViewMode === 'tree' ? 'storage-view-btn-active' : ''}`}
                                onClick={() => setItemsViewMode('tree')} title='Tree view'>▤</span>
                        </div>
                        <span className={`dashboard-mu-toggle ${showMarkup ? 'active' : ''}`}
                            onClick={() => setShowMarkup(!showMarkup)}
                            title='Toggle markup values'>
                            MU
                        </span>
                    </>}
                >
                    <>
                        <div className='dashboard-filter-row' onClick={e => e.stopPropagation()}>
                            <input
                                className='dashboard-filter-input'
                                type='text'
                                placeholder='Filter by name…'
                                value={itemFilter}
                                onChange={e => setItemFilter(e.target.value)}
                                autoFocus
                            />
                            {itemFilter && <span className='dashboard-filter-clear' onClick={() => setItemFilter('')}>✕</span>}
                        </div>
                        {items.length > 0 && (
                            <table className='dashboard-items-table'>
                                <thead>
                                    <tr>
                                        <th></th>
                                        <th onClick={() => onStandardSort(0)}>Name{sortArrow(0)}</th>
                                        <th className='dashboard-col-right' onClick={() => onStandardSort(1)}>Qty{sortArrow(1)}</th>
                                        <th className='dashboard-col-right' onClick={() => onStandardSort(2)}>Value{sortArrow(2)}</th>
                                        {showMarkup && <>
                                            <th className='dashboard-col-right' onClick={() => onMuSort('mu-ped')}>+MU{sortArrow('mu-ped')}</th>
                                            <th className='dashboard-col-right'>MU</th>
                                            <th className='dashboard-col-right' onClick={() => onMuSort('total')}>Total{sortArrow('total')}</th>
                                        </>}
                                    </tr>
                                </thead>
                                <tbody>
                                    {itemsViewMode === 'list'
                                        ? items.map(item => (
                                            <DashboardItemRow
                                                key={item.key}
                                                item={item}
                                                material={itemsMap[item.n]}
                                                saveMarkup={saveMarkup}
                                                showMarkup={showMarkup}
                                                exclude={exclude}
                                                include={include}
                                            />
                                        ))
                                        : (['looted', 'decayed', 'excluded'] as ItemCategory[]).map(cat => {
                                            const groupItems = groupedItems[cat]
                                            if (groupItems.length === 0) return null
                                            const colCount = showMarkup ? 7 : 4
                                            return (
                                                <React.Fragment key={cat}>
                                                    <tr className='dashboard-tree-group' onClick={() => toggleTreeGroup(cat)}>
                                                        <td colSpan={colCount}>
                                                            <span style={{ marginRight: 6 }}>{treeExpanded[cat] ? '▾' : '▸'}</span>
                                                            {CATEGORY_LABELS[cat]}
                                                            <span style={{ marginLeft: 8, fontWeight: 400, color: '#888' }}>
                                                                ({groupItems.length}) — {groupTotals[cat].toFixed(2)} PED
                                                            </span>
                                                        </td>
                                                    </tr>
                                                    {treeExpanded[cat] && groupItems.map(item => (
                                                        <DashboardItemRow
                                                            key={item.key}
                                                            item={item}
                                                            material={itemsMap[item.n]}
                                                            saveMarkup={saveMarkup}
                                                            showMarkup={showMarkup}
                                                            exclude={exclude}
                                                            include={include}
                                                        />
                                                    ))}
                                                </React.Fragment>
                                            )
                                        })
                                    }
                                </tbody>
                            </table>
                        )}
                    </>
                </DashboardSection>
                {changes.auctionChanges.length > 0 && <DashboardSection
                    title='AUCTION' count={changes.auctionChanges.length} countLabel='updates'
                    total={`${changes.auctionChanges.reduce((sum, entry) => sum + entry.pedChange, 0).toFixed(2)} PED`}
                    expanded={true} onToggle={() => {}}>
                    <table className='dashboard-items-table'><thead><tr><th>Time</th><th>Items sold</th><th>PED Card change</th></tr></thead><tbody>
                        {changes.auctionChanges.map(entry => <tr key={entry.historyIndex}><td>{dateToString(entry.timestamp)}</td><td>{entry.items.map(item => `${item.n} (${item.q})`).join(', ')}</td><td>{entry.pedChange.toFixed(2)}</td></tr>)}
                    </tbody></table>
                </DashboardSection>}
                <DashboardSection
                    title='GLOBALS'
                    total={`${globalsTotalPed.toFixed(0)} PED`}
                    count={allGlobals.length}
                    countLabel='globals'
                    expanded={showGlobals}
                    onToggle={() => setShowGlobals(s => !s)}
                >
                    <>
                        <div className='dashboard-filter-row' onClick={e => e.stopPropagation()}>
                            <input
                                className='dashboard-filter-input'
                                type='text'
                                placeholder='Filter by name…'
                                value={globalFilter}
                                onChange={e => setGlobalFilter(e.target.value)}
                                autoFocus
                            />
                            {globalFilter && <span className='dashboard-filter-clear' onClick={() => setGlobalFilter('')}>✕</span>}
                        </div>
                        {globals.length > 0 && (
                            <table className='dashboard-items-table'>
                                <thead>
                                    <tr>
                                        <th>Time</th>
                                        <th>Name</th>
                                        <th>Type</th>
                                        <th className='dashboard-col-right'>Value</th>
                                        <th>HoF</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {globals.map((g, i) => (
                                        <tr key={i}>
                                            <td>{dateToString(g.time)}</td>
                                            <td>{g.name}</td>
                                            <td>{g.type}</td>
                                            <td className='dashboard-col-right'>{g.value.toFixed(0)} PED</td>
                                            <td>{g.isATH
                                                ? <span className='dashboard-globals-hof dashboard-globals-ath'>ATH</span>
                                                : g.isHoF
                                                ? <span className='dashboard-globals-hof'>HoF</span>
                                                : ''}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        )}
                    </>
                </DashboardSection>
            </>)}
        </div>
    )
}

export default HunterDashboard
