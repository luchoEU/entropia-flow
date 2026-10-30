import React, { useEffect, useMemo } from 'react'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { useNavigate, useParams } from 'react-router-dom'
import { blueprintsAtom, craftWebDataAtom, loadCraftBlueprintAtom, setBlueprintStaredAtom, staredAtom } from '../../application/atoms/craft'
import { crafterCatalogStatusAtom, crafterFavoritesOnlyAtom, crafterInventoryKnownAtom, crafterPreferencesAtom, crafterQueryAtom, crafterRowsAtom, crafterScrollAtom, requestCrafterCatalogAtom, receiveCrafterCatalogAtom } from '../../application/atoms/crafter'
import { rawInventoryItemsAtom } from '../../application/atoms/inventory'
import { inventoryListAtom } from '../../application/atoms/history'
import { statusAtom } from '../../application/atoms/status'
import { connectionAtom, setConnectionWebSocketAtom } from '../../application/atoms/connection'
import { formatFromUrl, formatToUrl } from '../../application/helpers/navigation'
import { CrafterRow, inventoryQuantities } from '../../application/helpers/crafter'
import { JotaiSortableTable } from '../common/jotai/JotaiSortableTable'
import { JotaiTableConfig } from '../common/jotai/JotaiTableTypes'
import ClientConnectionRetry from '../client/ClientConnectionRetry'
import { STRING_CONNECTING, URL_MY_ITEMS_PAGE } from '../../../common/const'
import CrafterBlueprintDetails from './CrafterBlueprintDetails'
import './HunterDashboard.scss'
import './CrafterDashboard.scss'

const Favorite = ({ name, favorite, toggle }: { name: string; favorite: boolean; toggle: () => void }) => (
    <button className='crafter-favorite' aria-label={`Favorite ${name}`} aria-pressed={favorite}
        onClick={event => { event.stopPropagation(); toggle() }}>{favorite ? '★' : '☆'}</button>
)

export default function CrafterDashboard() {
    const { bpName } = useParams()
    const name = formatFromUrl(bpName)
    const navigate = useNavigate()
    const [preferences, setPreferences] = useAtom(crafterPreferencesAtom)
    const [query, setQuery] = useAtom(crafterQueryAtom)
    const [favoritesOnly, setFavoritesOnly] = useAtom(crafterFavoritesOnlyAtom)
    const [scroll, setScroll] = useAtom(crafterScrollAtom)
    const rows = useAtomValue(crafterRowsAtom)
    const known = useAtomValue(crafterInventoryKnownAtom)
    const rawItems = useAtomValue(rawInventoryItemsAtom)
    const catalog = useAtomValue(craftWebDataAtom)
    const catalogStatus = useAtomValue(crafterCatalogStatusAtom)
    const requestCatalog = useSetAtom(requestCrafterCatalogAtom)
    const receiveCatalog = useSetAtom(receiveCrafterCatalogAtom)
    const toggle = useSetAtom(setBlueprintStaredAtom)
    const status = useAtomValue(statusAtom)
    const connection = useAtomValue(connectionAtom)
    const setWebSocket = useSetAtom(setConnectionWebSocketAtom)
    const inventory = useAtomValue(inventoryListAtom).find(inv => inv.itemlist !== undefined)
    const itemsConnected = status.class !== 'error' && status.message !== STRING_CONNECTING
    const clientConnected = connection.client.status.includes('connected') && !/not connected|disconnected/.test(connection.client.status)

    useEffect(() => { if (!catalogStatus.attempted) requestCatalog() }, [catalogStatus.attempted, requestCatalog])
    useEffect(() => {
        if (!catalogStatus.loading) return
        const timeout = window.setTimeout(() => receiveCatalog({ error: 'Catalog request timed out. Please retry.' }), 30000)
        return () => window.clearTimeout(timeout)
    }, [catalogStatus.loading, receiveCatalog])
    const config = useMemo<JotaiTableConfig<CrafterRow>>(() => ({
        title: 'Crafter blueprints', itemTypeName: 'blueprint', getRowKey: row => row.name,
        columns: [
            { id: 'name', header: 'Blueprint', minWidth: 260, sortAccessor: row => row.name,
                renderRow: row => ({ type: 'react', width: 350, node: <button className='crafter-name' onClick={() => navigate(`/dashboard/blueprints/${encodeURIComponent(formatToUrl(row.name)!)}`)}>{row.name} ▸</button> }) },
            { id: 'quantity', header: 'Owned quantity', minWidth: 110, sortAccessor: row => row.quantity,
                renderRow: row => ({ type: 'text', value: row.owned === undefined ? '—' : String(row.quantity) }) },
            { id: 'favorite', header: 'Favorite', minWidth: 70, sortAccessor: row => Number(row.favorite),
                renderRow: row => ({ type: 'react', width: 30, node: <Favorite name={row.name} favorite={row.favorite} toggle={() => toggle(row.name, !row.favorite)} /> }) },
            { id: 'ownership', header: 'Ownership', minWidth: 90,
                renderRow: row => ({ type: 'text', value: row.owned === undefined ? 'Unknown' : row.owned ? 'Owned' : 'Not owned' }) }
        ]
    }), [navigate, toggle])
    const ownedCount = rawItems.filter(item => item.data.n.includes('Blueprint') && Number(item.data.q) > 0).length
    return <div className='dashboard-page crafter-page'>
        <div className='dashboard-card crafter-status'>
            <div className='dashboard-connection'>
                <div className='dashboard-connection-item'>
                    <span className={`dashboard-connection-dot dashboard-connection-dot-${itemsConnected ? 'green' : 'red'}`} />
                    <span>Items page: {status.message}</span>
                    {!itemsConnected && <a href={URL_MY_ITEMS_PAGE} target='_blank' rel='noreferrer'>Open items page</a>}
                </div>
                <div className='dashboard-connection-item'>
                    <span className={`dashboard-connection-dot dashboard-connection-dot-${clientConnected ? 'green' : 'red'}`} />
                    <span>Client: {clientConnected ? 'connected' : 'offline'}</span>
                    {!clientConnected && <input aria-label='WebSocket URL' className='dashboard-connection-url' value={connection.client.webSocket} onChange={event => setWebSocket(event.target.value)} />}
                    <ClientConnectionRetry />
                </div>
            </div>
            {known && <p>Based on {itemsConnected ? 'latest synced inventory' : 'last synced inventory'}{inventory?.meta.date ? ` · ${new Date(inventory.meta.date).toLocaleString()}` : ''}.</p>}
        </div>
        {name ? <CrafterBlueprintDetails key={name} name={name} /> : <div className='dashboard-card crafter-list'>
            <h1>Crafter</h1><p>Find your blueprints and explore the known catalog.</p>
            <div className='crafter-controls'>
                <label>Search blueprints<input type='search' value={query} onChange={event => { setQuery(event.target.value); setScroll(0) }} placeholder='Search by blueprint name' /></label>
                <label>Scope<select value={preferences.scope} onChange={event => { setPreferences({ ...preferences, scope: event.target.value as 'mine' | 'all' }); setScroll(0) }}>
                    <option value='mine'>My blueprints</option><option value='all'>All blueprints</option>
                </select></label>
                <label className='crafter-checkbox'><input type='checkbox' checked={favoritesOnly} onChange={event => { setFavoritesOnly(event.target.checked); setScroll(0) }} />Favorites only</label>
                <button onClick={() => { setQuery(''); setFavoritesOnly(false); setScroll(0) }}>Clear filters</button>
            </div>
            <div role='status' aria-live='polite'>
                <p>{rows.length} {rows.length === 1 ? 'blueprint' : 'blueprints'}</p>
                {catalogStatus.loading ? <p>Loading blueprint catalog…</p> : catalogStatus.error ? <p>{catalogStatus.error} {catalog?.simpleBlueprintList.length ? 'Showing cached catalog.' : 'Owned blueprints remain available.'}</p> : <p>Catalog: {catalog?.refreshedAt ? `updated ${new Date(catalog.refreshedAt).toLocaleString()}` : 'refresh time unknown'}. Catalog coverage may be incomplete.</p>}
            </div>
            <button disabled={catalogStatus.loading} onClick={() => requestCatalog()}>{catalogStatus.error ? 'Retry catalog' : 'Refresh catalog'}</button>
            {preferences.scope === 'mine' && !known ? <p>Sync inventory to find your blueprints. <button onClick={() => setPreferences({ ...preferences, scope: 'all' })}>Browse all blueprints</button></p>
                : !rows.length ? <p>{preferences.scope === 'mine' && !ownedCount ? 'No owned blueprints found.' : 'No matching blueprints.'}</p>
                : <JotaiSortableTable itemsAtom={crafterRowsAtom} config={config} hideSearch
                    onFilterChange={() => {}} onSortChange={(index, ascending) => { setPreferences({ ...preferences, sort: (['name', 'quantity', 'favorite'] as const)[index], ascending }); setScroll(0) }}
                    sortState={{ sortColumn: ['name', 'quantity', 'favorite'].indexOf(preferences.sort), sortAscending: preferences.ascending }}
                    itemHeight={36} maxNumberOfLines={14} initialScrollOffset={scroll} onScrollOffsetChange={setScroll} />}
        </div>}
    </div>
}
