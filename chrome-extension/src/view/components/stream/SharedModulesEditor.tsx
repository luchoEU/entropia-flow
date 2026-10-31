import React from 'react'
import { useAtom, useAtomValue } from 'jotai'
import { streamInAtom, streamRenderDataAtom } from '../../application/atoms/stream'
import { SharedFormulaModule } from '../../../stream/data'
import { DEFAULT_INVENTORY_CHANGES_MODULE } from '../../../stream/defaultFormulaModules'

export default function SharedModulesEditor() {
    const [stream, setStream] = useAtom(streamInAtom)
    const data = useAtomValue(streamRenderDataAtom)
    const modules = stream.modules ?? []
    const errors = (data.commonData.sharedModuleErrors ?? {}) as Record<string, string>
    const save = (next: SharedFormulaModule[]) => setStream({ ...stream, modules: next })
    const change = (id: string, patch: Partial<SharedFormulaModule>) => save(modules.map(m => m.id === id ? { ...m, ...patch } : m))
    return <details>
        <summary>Shared formula modules</summary>
        <p>Set <code>output</code> to an object. Access results as <code>moduleId.property</code> in layouts and dependent modules. Dependencies are comma-separated module IDs. The helper <code>inventoryUpdateComparisons(inventoryHistory, inventorySessionBoundary)</code> returns per-update hunting rows, auction entries, and an incomplete-history flag.</p>
        <p>Inventory changes provides <code>available</code>, <code>sessionDiff</code>, <code>deltaItems</code> (including excluded rows), <code>deltaNoMarkup</code>, <code>deltaWithMarkup</code>, <code>huntingDiff</code>, <code>huntingDeltaNoMarkup</code>, <code>huntingDeltaWithMarkup</code>, <code>updates</code>, <code>auctionChanges</code>, and <code>incomplete</code>. Hunter requires <code>available: true</code>, <code>incomplete: false</code>, numeric hunting deltas, an array of hunting rows with numeric <code>key</code> and string <code>n</code>, <code>q</code>, <code>v</code>, and <code>c</code>, and auction entries with <code>historyIndex</code>, <code>timestamp</code>, <code>pedChange</code>, and an <code>items</code> row array.</p>
        {!modules.some(m => m.id === 'inventoryChanges') && <button onClick={() => save([...modules, { ...DEFAULT_INVENTORY_CHANGES_MODULE, dependencies: [] }])}>Restore inventory changes module</button>}
        <p>Layout migration: the former <code>deltaItems</code> variable has moved. To retain its non-excluded rows, add <code>var deltaItems = inventoryChanges.deltaItems.filter(item =&gt; !item.excluded);</code> to the layout's JavaScript.</p>
        {modules.map(module => <fieldset key={module.id}>
            <legend>{module.id}</legend>
            <label>Name <input value={module.name} onChange={e => change(module.id, { name: e.target.value })} /></label>
            <label><input type="checkbox" checked={module.enabled} onChange={e => change(module.id, { enabled: e.target.checked })} /> Enabled</label>
            <label>Dependencies <input defaultValue={module.dependencies.join(', ')} onBlur={e => change(module.id, { dependencies: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })} /></label>
            <textarea aria-label={`Source for ${module.name}`} value={module.source} onChange={e => change(module.id, { source: e.target.value })} rows={8} style={{ display: 'block', width: '100%' }} />
            {errors[module.id] && <p role="alert">{errors[module.id]}</p>}
            <button onClick={() => save(modules.filter(m => m.id !== module.id))}>Delete</button>
        </fieldset>)}
        <button onClick={() => {
            const id = `module${Date.now()}`
            save([...modules, { id, name: 'New module', source: 'var output = {};', enabled: true, dependencies: [] }])
        }}>Add module</button>
    </details>
}
