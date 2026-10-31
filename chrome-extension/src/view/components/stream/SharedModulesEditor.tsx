import React, { useEffect, useMemo, useState } from 'react'
import { atom, useAtom, useAtomValue } from 'jotai'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { streamInAtom, streamRenderDataAtom } from '../../application/atoms/stream'
import { SharedFormulaModule } from '../../../stream/data'
import { DEFAULT_INVENTORY_CHANGES_MODULE } from '../../../stream/defaultFormulaModules'
import { JotaiSortableTableSection } from '../common/jotai/JotaiSortableTableSection'
import { JotaiTableConfig } from '../common/jotai/JotaiTableTypes'
import ExpandableSection from '../common/ExpandableSection'
import ImgButton from '../common/ImgButton'
import CodeEditor from './CodeEditor'

const modulesAtom = atom(get => get(streamInAtom).modules ?? [])

/** List shared modules alongside the existing layout chooser. */
export default function SharedModulesList() {
    const [stream, setStream] = useAtom(streamInAtom)
    const data = useAtomValue(streamRenderDataAtom)
    const navigate = useNavigate()
    const errors = (data.commonData.sharedModuleErrors ?? {}) as Record<string, string>
    const config = useMemo<JotaiTableConfig<SharedFormulaModule>>(() => ({
        title: 'Shared formula modules',
        getRowKey: module => module.id,
        columns: [
            {
                id: 'name', header: 'Name', sortAccessor: module => module.name, filterAccessor: module => `${module.name} ${module.id}`,
                renderRow: module => ({ type: 'row', gap: 4, children: [
                    { type: 'text', value: module.name },
                    { type: 'spacer' },
                    { type: 'button', icon: 'img/edit.png', width: 16, height: 16, title: 'Edit module', onClick: () => navigate(`/stream/module/${encodeURIComponent(module.id)}`) },
                    { type: 'button', icon: 'img/cross.png', width: 16, height: 16, title: 'Delete module', onClick: () => setStream(current => ({ ...current, modules: (current.modules ?? []).filter(item => item.id !== module.id) })) }
                ] })
            },
            { id: 'id', header: 'ID', sortAccessor: module => module.id, filterAccessor: module => module.id, renderRow: module => ({ type: 'text', value: module.id }) },
            { id: 'status', header: 'Status', sortAccessor: module => module.enabled ? 'Enabled' : 'Disabled', renderRow: module => ({ type: 'text', value: errors[module.id] ? 'Error' : module.enabled ? 'Enabled' : 'Disabled', title: errors[module.id] }) }
        ]
    }), [errors, navigate, setStream])
    const addModule = () => {
        const existing = new Set((stream.modules ?? []).map(module => module.id))
        let id = `module${Date.now()}`
        while (existing.has(id)) id += '1'
        setStream(current => ({ ...current, modules: [...(current.modules ?? []), { id, name: 'New module', source: 'var output = {};', enabled: true, dependencies: [] }] }))
        navigate(`/stream/module/${encodeURIComponent(id)}`)
    }
    const restoreModule = () => setStream(current => ({ ...current, modules: [...(current.modules ?? []), { ...DEFAULT_INVENTORY_CHANGES_MODULE, dependencies: [] }] }))
    return <JotaiSortableTableSection
        selector='Stream-shared-formulas'
        title='Shared formula modules'
        subtitle='Reusable variables available to layouts and dashboards'
        itemsAtom={modulesAtom}
        config={config}
        useFixedSizeList={false}
        afterSearch={<div style={{ display: 'flex', gap: 8 }}>
            <button className='button-option' onClick={addModule}>➕ Add</button>
            {!(stream.modules ?? []).some(module => module.id === DEFAULT_INVENTORY_CHANGES_MODULE.id) &&
                <button className='button-option' onClick={restoreModule}>Restore inventory changes</button>}
        </div>}
    />
}

/** Edit one module with the same controls used by the layout editor. */
export function SharedModuleEditor() {
    const { moduleId } = useParams()
    const navigate = useNavigate()
    const [stream, setStream] = useAtom(streamInAtom)
    const data = useAtomValue(streamRenderDataAtom)
    const module = (stream.modules ?? []).find(item => item.id === moduleId)
    const [dependencies, setDependencies] = useState(module?.dependencies.join(', ') ?? '')
    useEffect(() => { setDependencies(module?.dependencies.join(', ') ?? '') }, [moduleId])
    if (!module) return <Navigate to='/stream' replace />
    const change = (patch: Partial<SharedFormulaModule>) => setStream(current => ({
        ...current, modules: (current.modules ?? []).map(item => item.id === module.id ? { ...item, ...patch } : item)
    }))
    const errors = (data.commonData.sharedModuleErrors ?? {}) as Record<string, string>
    return <section>
        <h1 className='img-hover-container'>
            <ImgButton title='Back to list' src='img/left.png' beforeText={`Editing Formula Module - ${module.name}`} show action={() => { navigate('/stream'); return true }} />
        </h1>
        <table className='stream-layout-data-table'><tbody>
            <tr><td><label htmlFor='stream-module-name'>Name</label></td><td><input id='stream-module-name' value={module.name} onChange={event => change({ name: event.target.value })} /></td></tr>
            <tr><td><label htmlFor='stream-module-id'>ID</label></td><td><input id='stream-module-id' value={module.id} readOnly /></td></tr>
            <tr><td><label htmlFor='stream-module-enabled'>Enabled</label></td><td><input id='stream-module-enabled' type='checkbox' checked={module.enabled} onChange={event => change({ enabled: event.target.checked })} /></td></tr>
            <tr><td><label htmlFor='stream-module-dependencies'>Dependencies</label></td><td><input id='stream-module-dependencies' value={dependencies} onChange={event => setDependencies(event.target.value)} onBlur={() => change({ dependencies: dependencies.split(',').map(id => id.trim()).filter(Boolean) })} placeholder='Module IDs, separated by commas' /></td></tr>
        </tbody></table>
        <div className='flex'>
            <ExpandableSection selector='StreamModule-formula' title='Formulas JavaScript' subtitle='Shared variables calculation' className='stream-layout'>
                <p>Set <code>output</code> to an object. Layouts and dependent modules can access it as <code>{module.id}.property</code>.</p>
                <label htmlFor='stream-module-source'>JavaScript source</label>
                <CodeEditor textareaId='stream-module-source' language='javascript' readOnly={false} value={module.source} dispatchChange={source => change({ source })} />
                {errors[module.id] && <p role='alert'>{errors[module.id]}</p>}
            </ExpandableSection>
            <ExpandableSection selector='StreamModule-help' title='Formula module help' subtitle='Inventory outputs and layout migration'>
                <p>The helper <code>inventoryUpdateComparisons(inventoryHistory, inventorySessionBoundary)</code> returns per-update hunting rows, auction entries, and an incomplete-history flag.</p>
                <p>Hunter requires <code>available: true</code>, <code>incomplete: false</code>, numeric <code>huntingDeltaNoMarkup</code> and <code>huntingDeltaWithMarkup</code>, and a <code>huntingDiff</code> array of rows with numeric <code>key</code> and string <code>n</code>, <code>q</code>, <code>v</code>, and <code>c</code>. Each <code>auctionChanges</code> entry needs <code>historyIndex</code>, <code>timestamp</code>, <code>pedChange</code>, and an <code>items</code> row array.</p>
                <p>The inventory module also provides <code>sessionDiff</code>, <code>deltaItems</code>, <code>deltaNoMarkup</code>, <code>deltaWithMarkup</code>, and <code>updates</code>. <code>deltaItems</code> includes excluded rows.</p>
                <p>To migrate a layout using the old <code>deltaItems</code> variable, add <code>var deltaItems = inventoryChanges.deltaItems.filter(item =&gt; !item.excluded);</code> to its JavaScript.</p>
            </ExpandableSection>
        </div>
    </section>
}
