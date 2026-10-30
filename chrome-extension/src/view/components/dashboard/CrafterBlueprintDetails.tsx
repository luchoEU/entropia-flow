import React, { useEffect, useMemo, useState } from 'react'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { useLocation, useNavigate } from 'react-router-dom'
import { activePlanetAtom, activeSessionAtom, blueprintsAtom, craftWebDataAtom, loadCraftBlueprintAtom, setBlueprintStaredAtom, staredAtom } from '../../application/atoms/craft'
import { crafterInventoryKnownAtom } from '../../application/atoms/crafter'
import { advanceCrafterSessionsAtom, crafterBudgetAtom, crafterTransactionDraftsAtom, recoverCrafterBudgetAtom, crafterPlanningAtom, crafterSessionsAtom, loadCrafterMaterialAtom, requestCrafterSessionAtom, saveCrafterRecipeAtom, setCrafterItemFieldsAtom, setCrafterMaterialOverrideAtom, toggleCrafterSessionExcludedAtom } from '../../application/atoms/crafterDetail'
import { rawInventoryItemsAtom } from '../../application/atoms/inventory'
import { inventoryListAtom } from '../../application/atoms/history'
import { itemsMapAtom } from '../../application/atoms/items'
import { settingsAtom } from '../../application/atoms/settings'
import { Feature, isFeatureEnabled } from '../../application/state/settings'
import { MarkupUnit, nextUnit, unitText, unitDescription } from '../../application/state/items'
import { BlueprintData } from '../../application/state/craft'
import { BlueprintWebMaterial } from '../../../web/state'
import { formatCraftValue as money, inventoryLocation, inventoryPlanets, planetInventory, recipeRows, recipeSummary, residueTopUp, sessionDifference, validNumber } from '../../application/helpers/crafterDetail'
import { formatToUrl } from '../../application/helpers/navigation'
import { itemNameFromBpName } from '../../application/helpers/craft-utils'
import { StageText } from '../../services/api/sheets/sheetsStages'

function CrafterMarkupCell({ name, markup }: { name: string; markup: { value?: string; unit?: MarkupUnit } }) {
    const setFields = useSetAtom(setCrafterItemFieldsAtom)
    const [edit, setEdit] = useState<{ value: string; unit: MarkupUnit; original: typeof markup }>()
    const [error, setError] = useState('')
    const cancel = () => { if (edit) setFields(name, { markup: edit.original }); setEdit(undefined); setError('') }
    const save = () => {
        if (!edit) return
        if (edit.value.trim() && validNumber(edit.value) === undefined) { setError('Enter a non-negative markup.'); return }
        setFields(name, { markup: { value: edit.value.trim() || undefined, unit: edit.unit } })
        setEdit(undefined); setError('')
    }
    return <td className='dashboard-mu-cell crafter-markup-cell'>
        {edit ? <>
            <div className='dashboard-mu-edit'>
                <input aria-label={`Inline markup for ${name}`} type='text' inputMode='decimal' value={edit.value} autoFocus
                    onFocus={event => event.currentTarget.select()}
                    onChange={event => {
                        const value = event.target.value
                        setEdit({ ...edit, value })
                        if (!value.trim() || validNumber(value) !== undefined) { setFields(name, { markup: { value: value.trim() || undefined, unit: edit.unit } }); setError('') }
                        else setError('Enter a non-negative markup.')
                    }}
                    onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); save() } else if (event.key === 'Escape') { event.preventDefault(); cancel() } }} />
                <button className='dashboard-mu-unit' aria-label={`Change markup unit for ${name}`} title={unitDescription(edit.unit)}
                    onClick={() => {
                        const unit = nextUnit(edit.unit); setEdit({ ...edit, unit })
                        if (!edit.value.trim() || validNumber(edit.value) !== undefined) setFields(name, { markup: { value: edit.value.trim() || undefined, unit } })
                    }}>{unitText(edit.unit)}</button>
                <button aria-label={`Save markup for ${name}`} title='Save markup' onClick={save}>✓</button>
                <button aria-label={`Cancel markup for ${name}`} title='Cancel markup' onClick={cancel}>✕</button>
            </div>
            {error && <span role='alert'>{error}</span>}
        </> : <span className='dashboard-mu-display'>
            <span className='dashboard-mu-value'>{markup.value === undefined ? '100%' : `${markup.value}${unitText(markup.unit ?? '%')}`}</span>
            <button className='dashboard-mu-edit-btn' aria-label={`Edit markup for ${name}`} title='Edit markup'
                onClick={() => { setEdit({ value: markup.value ?? '100', unit: markup.value === undefined ? '%' : markup.unit ?? '%', original: { value: markup.value, unit: markup.unit } }); setError('') }}>✎</button>
        </span>}
    </td>
}

function RecipeEditor({ name, bp, close }: { name: string; bp: BlueprintData; close: () => void }) {
    const initial = bp.user?.materials ?? bp.web?.blueprint?.data?.value.materials ?? []
    const [draft, setDraft] = useState(initial.map(row => ({ name: row.name, quantity: String(row.quantity) })))
    const [error, setError] = useState('')
    const save = useSetAtom(saveCrafterRecipeAtom)
    const items = useAtomValue(itemsMapAtom)
    const inventory = useAtomValue(rawInventoryItemsAtom)
    const suggestions = [...new Set([...Object.keys(items), ...inventory.map(row => row.data.n), ...initial.map(row => row.name)])].sort()
    const move = (index: number, to: number) => { const copy = [...draft]; const [row] = copy.splice(index, 1); copy.splice(to, 0, row); setDraft(copy) }
    return <div className='crafter-editor'>
        <h2>Edit recipe</h2>
        <p>Changes are saved locally and shared with Legacy.</p>
        <datalist id='crafter-material-names'>{suggestions.map(value => <option key={value} value={value} />)}</datalist>
        {draft.map((row, index) => <div className='crafter-edit-row' key={index}>
            <label>Material {index + 1}<input aria-label={`Material ${index + 1} name`} list='crafter-material-names' value={row.name} onChange={event => setDraft(draft.map((r, i) => i === index ? { ...r, name: event.target.value } : r))} /></label>
            <label>Per attempt<input aria-label={`Material ${index + 1} quantity`} type='number' min='0' step='any' value={row.quantity} onChange={event => setDraft(draft.map((r, i) => i === index ? { ...r, quantity: event.target.value } : r))} /></label>
            <button disabled={index === 0} aria-label={`Move material ${index + 1} up`} onClick={() => move(index, index - 1)}>↑</button>
            <button disabled={index === draft.length - 1} aria-label={`Move material ${index + 1} down`} onClick={() => move(index, index + 1)}>↓</button>
            <button aria-label={`Remove material ${index + 1}`} onClick={() => setDraft(draft.filter((_, i) => i !== index))}>Remove</button>
        </div>)}
        {error && <p role='alert'>{error}</p>}
        <div className='crafter-actions'>
            <button onClick={() => setDraft([...draft, { name: '', quantity: '1' }])}>Add material</button>
            <button onClick={() => { try { save(name, draft); close() } catch (e) { setError(e.message) } }}>Save recipe</button>
            <button onClick={close}>Cancel editing</button>
            {bp.user && <button onClick={() => { save(name, undefined); close() }}>Reset to web recipe</button>}
        </div>
    </div>
}

function MaterialDetails({ name, metadata, blueprints, follow }: { name: string; metadata?: BlueprintWebMaterial; blueprints: string[]; follow: (name: string) => void }) {
    const items = useAtomValue(itemsMapAtom), item = items[name]
    const raw = useAtomValue(rawInventoryItemsAtom).map(row => row.data)
    const known = useAtomValue(crafterInventoryKnownAtom)
    const load = useSetAtom(loadCrafterMaterialAtom)
    const setFields = useSetAtom(setCrafterItemFieldsAtom)
    const setOverride = useSetAtom(setCrafterMaterialOverrideAtom)
    const data = item?.user ?? item?.web?.item?.data?.value ?? metadata
    const [type, setType] = useState(data?.type ?? '')
    const [value, setValue] = useState(data?.value === undefined ? '' : String(data.value))
    const [error, setError] = useState('')
    useEffect(() => { if (!item?.web?.item?.data) void load(name, 'item') }, [name, load])
    const matches = blueprints.filter(bp => itemNameFromBpName(bp) === name)
    const breakdown = item?.web?.rawMaterials
    return <div className='crafter-material-detail'>
        <h3>{name}</h3>
        <p>Type: {data?.type || '—'} · Unit TT: {money(data?.value)} PED {item?.user && '· Local override'}</p>
        {item?.web?.item?.data?.link?.href && <a href={item.web.item.data.link.href} target='_blank' rel='noreferrer'>Item source: {item.web.item.data.link.text}</a>}
        {item?.web?.item?.loading && <p role='status'>Loading item information…</p>}
        {item?.web?.item?.errors && <p role='alert'>Item information unavailable. <button onClick={() => void load(name, 'item')}>Retry item information</button></p>}
        <div className='crafter-controls'>
            <label>Saved markup<input aria-label={`Markup for ${name}`} type='number' min='0' step='any' value={item?.markup?.value ?? ''} placeholder='Default TT' onChange={event => { if (event.target.value && validNumber(event.target.value) === undefined) { setError('Markup must be a non-negative number.'); return } setError(''); setFields(name, { markup: { value: event.target.value || undefined } }) }} /></label>
            <label>Markup unit<select aria-label={`Markup unit for ${name}`} value={item?.markup?.unit ?? '%'} onChange={event => setFields(name, { markup: { unit: event.target.value as '%' | '+' | '/k' } })}>
                <option value='%'>%</option><option value='+'>PED added per item</option><option value='/k'>PED per thousand</option>
            </select></label>
        </div>
        <label className='crafter-notes'>Notes<textarea aria-label={`Notes for ${name}`} value={item?.notes ?? ''} onChange={event => setFields(name, { notes: event.target.value })} /></label>
        <details><summary>Override material type and unit value</summary>
            <div className='crafter-controls'>
                <label>Type<input aria-label={`Override type for ${name}`} value={type} onChange={event => setType(event.target.value)} /></label>
                <label>Unit TT (PED)<input aria-label={`Override unit TT for ${name}`} type='number' min='0' step='any' value={value} onChange={event => setValue(event.target.value)} /></label>
                <button onClick={() => { const v = validNumber(value); if (v === undefined || !type.trim()) setError('Enter a type and a non-negative unit TT value.'); else { setOverride(name, { type: type.trim(), value: v }); setError('') } }}>Save material override</button>
                <button onClick={() => { setOverride(name, undefined); setError('') }}>Reset material override</button>
            </div>{error && <p role='alert'>{error}</p>}
        </details>
        <h4>Raw materials</h4>
        <button disabled={!!breakdown?.loading} onClick={() => void load(name, 'rawMaterials')}>{breakdown?.errors ? 'Retry raw materials' : breakdown?.data ? 'Refresh raw materials' : 'Load raw materials'}</button>
        {breakdown?.loading && <p role='status'>Loading raw materials…</p>}
        {breakdown?.errors && <p role='alert'>{breakdown.errors.map(row => row.message).join(' ')} {breakdown.data && 'Showing cached breakdown.'}</p>}
        {breakdown?.data && <><p><a href={breakdown.data.link.href} target='_blank' rel='noreferrer'>Raw materials source: {breakdown.data.link.text}</a></p>
            {breakdown.data.value.length ? <ul>{breakdown.data.value.map((row, index) => <li key={`${row.name}-${index}`}>{row.name}: {row.quantity}</li>)}</ul> : <p>No raw-material breakdown available.</p>}
        </>}
        <h4>Inventory locations</h4>
        {!known ? <p>Sync inventory to see locations.</p> : <div className='crafter-materials'><table><thead><tr><th>Location</th><th>Quantity</th><th>TT (PED)</th></tr></thead>
            <tbody>{raw.filter(row => row.n === name).map((row, index) => <tr key={`${row.id}-${index}`}><td>{inventoryLocation(row, raw).join(' › ') || 'Unknown'}</td><td>{row.q}</td><td>{row.v}</td></tr>)}</tbody>
        </table>{!raw.some(row => row.n === name) && <p>None in inventory.</p>}</div>}
        {matches.length > 0 && <><h4>Blueprints that craft this item</h4><div className='crafter-actions'>{matches.map(bp => <button key={bp} onClick={() => follow(bp)}>{bp} ▸</button>)}</div></>}
    </div>
}

function SessionDetails({ name }: { name: string }) {
    const session = useAtomValue(crafterSessionsAtom)[name]
    const active = useAtomValue(activeSessionAtom)
    const inventory = useAtomValue(inventoryListAtom).find(inv => inv.itemlist !== undefined)
    const request = useSetAtom(requestCrafterSessionAtom), advance = useSetAtom(advanceCrafterSessionsAtom)
    const exclude = useSetAtom(toggleCrafterSessionExcludedAtom), budget = useSetAtom(crafterBudgetAtom)
    const bpBudget = useAtomValue(blueprintsAtom)[name]?.budget
    const settings = useAtomValue(settingsAtom)
    const [error, setError] = useState('')
    useEffect(() => {
        advance()
        if (!session || !['refreshing-start', 'refreshing-end'].includes(session.phase)) return
        const timer = window.setInterval(() => advance(), 1000)
        return () => window.clearInterval(timer)
    }, [session?.phase, advance])
    const rows = session?.baseline ? sessionDifference(session.baseline, session.final ?? inventory?.itemlist ?? session.baseline, session.prices).filter(row => !row.name.includes('Blueprint')) : []
    const included = rows.filter(row => !session.excluded.includes(row.name))
    const action = (type: 'start' | 'end' | 'retry' | 'clear') => { try { request(name, type); setError('') } catch (e) { setError(e.message) } }
    return <section className='crafter-section'>
        <h2>Crafting session</h2>
        <p>Track inventory changes across all locations. Mark unrelated activity as excluded. Markup prices are locked when Start is requested.</p>
        {!session && <button disabled={!!active && active !== name} onClick={() => action('start')}>Start session</button>}
        {active && active !== name && <p>Active session: {active}. Finish or clear it first.</p>}
        {session && <>
            <p role='status'>{session.phase === 'refreshing-start' ? 'Refreshing inventory to start…' : session.phase === 'refreshing-end' ? 'Refreshing inventory to end…' : session.phase === 'active' ? 'Session active' : session.phase === 'complete' ? 'Session complete' : session.error}</p>
            {session.startedAt && <p>Started: {new Date(session.startedAt).toLocaleString()}{session.endedAt ? ` · Ended: ${new Date(session.endedAt).toLocaleString()}` : ''}</p>}
            <div className='crafter-actions'>
                {session.phase === 'active' && <button onClick={() => action('end')}>End session</button>}
                {session.phase === 'error' && <button onClick={() => action('retry')}>Retry session refresh</button>}
                <button disabled={bpBudget?.loading} onClick={() => action('clear')}>Clear session</button>
                {session.phase === 'complete' && isFeatureEnabled(settings, Feature.budget) && <button disabled={session.exported || bpBudget?.loading} onClick={() => void budget(name, 'session')}>{session.exported ? 'Session saved to budget' : 'Save session to budget'}</button>}
            </div>
            {session.baseline && <>
                <div className='crafter-summary'><span>Session TT profit <strong>{money(included.reduce((sum, row) => sum + row.tt, 0))} PED</strong></span><span>Session profit with markup <strong>{money(included.reduce((sum, row) => sum + row.mu, 0))} PED</strong></span></div>
                <div className='crafter-materials'><table><thead><tr><th>Item</th><th>Quantity difference</th><th>TT change</th><th>MU change</th><th>Included</th></tr></thead><tbody>
                    {rows.map(row => <tr key={row.name}><td>{row.name}</td><td>{row.quantity}</td><td>{money(row.tt)}</td><td>{money(row.mu)}</td><td><input type='checkbox' aria-label={`Include ${row.name} in session`} checked={!session.excluded.includes(row.name)} disabled={session.exported} onChange={() => exclude(name, row.name)} /></td></tr>)}
                </tbody></table></div>
            </>}
        </>}
        {error && <p role='alert'>{error}</p>}
    </section>
}

function BudgetDetails({ name }: { name: string }) {
    const bp = useAtomValue(blueprintsAtom)[name], budget = bp?.budget
    const settings = useAtomValue(settingsAtom), map = useAtomValue(itemsMapAtom)
    const rows = recipeRows(bp, map, undefined)
    const act = useSetAtom(crafterBudgetAtom)
    const [drafts, setDrafts] = useAtom(crafterTransactionDraftsAtom)
    const [initial] = useState(() => ({ id: `trade-${Date.now()}-${Math.random().toString(36).slice(2)}`, material: '', kind: 'buy' as 'buy' | 'sell' | 'move', quantity: '', ped: '', fee: '0', attempted: false, recorded: false }))
    const transaction = drafts[name] ?? initial
    const patch = (value: Partial<typeof transaction>) => {
        if (!budget?.loading) setDrafts(all => ({ ...all, [name]: { ...transaction, ...value, id: `trade-${Date.now()}-${Math.random().toString(36).slice(2)}`, attempted: false, recorded: false } }))
    }
    return <section className='crafter-section'>
        <h2>Google Sheets budget</h2>
        {!isFeatureEnabled(settings, Feature.budget) ? <p>Enable Budget and configure the document and service account in Legacy settings to create or refresh a budget.</p> : <>
            <div className='crafter-actions'>
                <button disabled={budget?.loading} onClick={() => void act(name, 'create')}>Create budget</button>
                <button disabled={budget?.loading} onClick={() => void act(name, 'refresh')}>Refresh budget</button>
                {budget?.url && <a href={budget.url} target='_blank' rel='noreferrer'>Open budget sheet</a>}
            </div>
            {budget?.loading && <p role='status'>{StageText[budget.stage] ?? 'Loading budget'}…</p>}
            {budget?.sheet && <>
                <p>Budget total: {money(budget.sheet.total)} PED · Cash: {money(budget.sheet.peds)} PED · Sheet cost per attempt: {money(budget.sheet.clickMUCost)} PED</p>
                <div className='crafter-materials'><table><thead><tr><th>Material</th><th>Budget balance</th><th>Sheet markup</th></tr></thead><tbody>{Object.entries(budget.sheet.materials).map(([material, row]) => <tr key={material}><td>{material}</td><td>{row.count}</td><td>{money(row.markup * 100)}%</td></tr>)}</tbody></table></div>
                <h3>Record a material transaction</h3><p>Updates the budget ledger only. Enter actual PED paid/received and any sale fee.</p>
                <div className='crafter-controls'>
                    <label>Material<select aria-label='Budget transaction material' value={transaction.material} onChange={e => patch({ material: e.target.value })}><option value=''>Choose material</option>{[...new Set([...rows.map(row => row.name), ...Object.keys(budget.sheet.materials)])].map(n => <option key={n}>{n}</option>)}</select></label>
                    <label>Action<select value={transaction.kind} onChange={e => patch({ kind: e.target.value as 'buy' | 'sell' | 'move' })}><option value='buy'>Buy</option><option value='sell'>Sell</option><option value='move'>Move into budget</option></select></label>
                    <label>Quantity<input type='number' min='0' step='any' value={transaction.quantity} onChange={e => patch({ quantity: e.target.value })} /></label>
                    {transaction.kind !== 'move' && <label>Actual PED<input type='number' min='0' step='any' value={transaction.ped} onChange={e => patch({ ped: e.target.value })} /></label>}
                    {transaction.kind === 'sell' && <label>Sale fee (PED)<input type='number' min='0' step='any' value={transaction.fee} onChange={e => patch({ fee: e.target.value })} /></label>}
                    <button disabled={budget.loading || transaction.recorded} onClick={async () => {
                        setDrafts(all => ({ ...all, [name]: { ...transaction, attempted: true } }))
                        const saved = await act(name, 'transaction', { id: transaction.id, material: transaction.material, kind: transaction.kind, quantity: validNumber(transaction.quantity) ?? NaN, ped: transaction.kind === 'move' ? 0 : validNumber(transaction.ped) ?? NaN, fee: transaction.kind === 'sell' ? validNumber(transaction.fee) ?? NaN : 0 })
                        setDrafts(all => ({ ...all, [name]: { ...transaction, attempted: true, recorded: !!saved } }))
                    }}>{transaction.attempted && !transaction.recorded ? 'Retry transaction' : 'Record transaction'}</button>
                </div>
                {transaction.recorded && <><p role='status'>Transaction recorded.</p><button onClick={() => patch({ quantity: '', ped: '', fee: '0' })}>New transaction</button></>}
            </>}
        </>}
        {budget?.errorText && <p role='alert'>{budget.errorText} {budget.sheet && 'Previous budget data has been retained.'}</p>}
    </section>
}

export default function CrafterBlueprintDetails({ name }: { name: string }) {
    const bp = useAtomValue(blueprintsAtom)[name]
    const items = useAtomValue(itemsMapAtom)
    const raw = useAtomValue(rawInventoryItemsAtom).map(row => row.data)
    const known = useAtomValue(crafterInventoryKnownAtom)
    const [planet, setPlanet] = useAtom(activePlanetAtom)
    const [planning, setPlanning] = useAtom(crafterPlanningAtom)
    const plan = planning[name] ?? {}
    const patchPlan = (patch: Partial<typeof plan>) => setPlanning({ ...planning, [name]: { ...plan, ...patch } })
    const available = known ? planetInventory(raw, planet) : undefined
    const ownedQuantity = available?.filter(row => row.n === name).reduce((sum, row) => sum + Number(row.q), 0)
    const rows = recipeRows(bp, items, available)
    const summary = recipeSummary(rows, known ? !!ownedQuantity : undefined, name, validNumber(plan.remainingUses))
    const load = useSetAtom(loadCraftBlueprintAtom)
    const recoverBudget = useSetAtom(recoverCrafterBudgetAtom)
    const navigate = useNavigate(), location = useLocation()
    const trail: string[] = location.state?.crafterTrail ?? [name]
    const favorite = useAtomValue(staredAtom).list.includes(name), toggle = useSetAtom(setBlueprintStaredAtom)
    const catalog = useAtomValue(craftWebDataAtom)?.simpleBlueprintList ?? []
    const blueprints = [...new Set([...catalog, ...raw.filter(row => row.n.includes('Blueprint')).map(row => row.n)])]
    const follow = (next: string) => { const index = trail.indexOf(next); navigate(`/dashboard/blueprints/${encodeURIComponent(formatToUrl(next)!)}`, { state: { crafterTrail: index >= 0 ? trail.slice(0, index + 1) : [...trail, next] } }) }
    const [expanded, setExpanded] = useState<string>()
    const [editing, setEditing] = useState(false)
    const recipe = bp?.web?.blueprint?.data?.value, web = bp?.web?.blueprint
    const topup = residueTopUp(plan.targetTT ?? (recipe?.item?.value === undefined ? '' : String(recipe.item.value)), plan.craftedTT ?? '', plan.residueUnitTT ?? '')
    useEffect(() => { recoverBudget(name); void load(name) }, [name, load, recoverBudget])
    return <div className='dashboard-card crafter-detail'>
        <button onClick={() => navigate('/dashboard')}>← Back to results</button>
        {trail.length > 1 && <nav aria-label='Recipe chain' className='crafter-actions'>{trail.map((bpName, index) => <button key={bpName} disabled={index === trail.length - 1} onClick={() => follow(bpName)}>{bpName}{index < trail.length - 1 ? ' ›' : ''}</button>)}</nav>}
        <div className='crafter-heading'><h1>{name}</h1><button className='crafter-favorite' aria-label={`Favorite ${name}`} aria-pressed={favorite} onClick={() => toggle(name, !favorite)}>{favorite ? '★' : '☆'}</button></div>
        <p>{known ? ownedQuantity ? `Owned · ${ownedQuantity}` : 'Not owned · 0' : 'Ownership unknown · sync inventory to check'}</p>
        <div className='crafter-controls'>
            <label>Available materials on<select aria-label='Crafting planet' value={planet ?? ''} onChange={e => setPlanet(e.target.value || undefined)}><option value=''>All locations</option>{[...new Set([...inventoryPlanets(raw), ...(planet ? [planet] : [])])].map(p => <option key={p}>{p}</option>)}</select></label>
            {planet && <span>Carried items and {planet} storage. Auction and unknown locations excluded.</span>}
        </div>
        <div role='status' aria-live='polite'>{web?.loading && <p>Loading blueprint…</p>}{web?.errors && <p>{recipe ? 'Showing cached recipe. ' : 'Blueprint unavailable. '}{web.errors.map(error => error.message).join(' ')}</p>}</div>
        <div className='crafter-actions'><button disabled={!!web?.loading} onClick={() => void load(name)}>{web?.errors ? 'Retry recipe' : 'Refresh recipe'}</button>
            {web?.data?.link?.href && <a href={web.data.link.href} target='_blank' rel='noreferrer'>Blueprint source: {web.data.link.text}</a>}
            {(recipe || bp?.user) && <button onClick={() => setEditing(!editing)}>{editing ? 'Close recipe editor' : 'Edit recipe'}</button>}
        </div>
        {(recipe || bp?.user) && <>
            <dl className='crafter-metadata'><div><dt>Product</dt><dd>{recipe?.item?.name ? <button className='crafter-name' onClick={() => setExpanded(expanded === recipe.item.name ? undefined : recipe.item.name)}>{recipe.item.name} ▸</button> : '—'}</dd></div><div><dt>Type</dt><dd>{recipe?.type || '—'}</dd></div><div><dt>Level</dt><dd>{recipe?.level ?? '—'}</dd></div><div><dt>Profession</dt><dd>{recipe?.profession || '—'}</dd></div></dl>
            {editing && <RecipeEditor name={name} bp={bp} close={() => setEditing(false)} />}
            <h2>Recipe materials</h2>{bp?.user && <p>Using local recipe overrides.</p>}
            <div className='crafter-materials'><table className='crafter-recipe-table'><thead><tr><th>Material</th><th>Type</th><th>Per attempt</th><th>Unit TT (PED)</th><th>Owned quantity</th><th>Attempts</th><th>Markup</th><th>TT cost</th><th>MU cost</th></tr></thead><tbody>
                {rows.map(row => <tr key={row.name}><td><button className='crafter-name' aria-expanded={expanded === row.name} onClick={() => setExpanded(expanded === row.name ? undefined : row.name)}>{row.name} ▸</button></td><td>{row.type || '—'}</td><td>{row.quantity}</td><td>{money(row.value)}</td><td>{row.available ?? '—'}</td><td>{row.clicks ?? '—'}</td><CrafterMarkupCell name={row.name} markup={row.markup} /><td>{money(row.ttCost)}</td><td>{money(row.muCost)}</td></tr>)}
            </tbody></table></div>
            {!rows.length && <p>Recipe materials unavailable.</p>}
            <div className='crafter-summary'><span>Click TT cost <strong>{money(summary.tt)} PED</strong></span><span>Click with markup cost <strong>{money(summary.mu)} PED</strong></span><span>Material-limited attempts <strong>{summary.materialClicks ?? '—'}</strong></span><span>Executable attempts <strong>{summary.clicks ?? '—'}</strong></span></div>
            {summary.limiting.length > 0 && <p>Limiting materials: {summary.limiting.join(', ')}</p>}
            {name.endsWith('Blueprint (L)') && <label>Remaining blueprint uses<input aria-label='Remaining blueprint uses' type='number' min='0' step='1' value={plan.remainingUses ?? ''} onChange={e => patchPlan({ remainingUses: e.target.value })} /><span>Enter verified remaining uses; inventory stack quantity is not used as a click count.</span></label>}
            {expanded && <MaterialDetails key={expanded} name={expanded} metadata={recipe?.item?.name === expanded ? recipe.item : recipe?.materials?.find(row => row.name === expanded)} blueprints={blueprints} follow={follow} />}
            <section className='crafter-section'><h2>Residue top-up calculator</h2><p>Estimate for one successful output. Enter crafted TT before residue; this does not predict residue consumed on a failed attempt.</p><div className='crafter-controls'>
                <label>Target TT (PED)<input type='number' min='0' step='any' value={plan.targetTT ?? recipe?.item?.value ?? ''} onChange={e => patchPlan({ targetTT: e.target.value })} /></label>
                <label>Crafted TT before residue<input type='number' min='0' step='any' value={plan.craftedTT ?? ''} onChange={e => patchPlan({ craftedTT: e.target.value })} /></label>
                <label>Residue unit TT (PED)<input type='number' min='0' step='any' value={plan.residueUnitTT ?? ''} onChange={e => patchPlan({ residueUnitTT: e.target.value })} /></label>
            </div><p>Residue needed: {money(topup.ped)} PED · {topup.units ?? '—'} units</p></section>
        </>}
        <SessionDetails name={name} />
        <BudgetDetails name={name} />
    </div>
}
