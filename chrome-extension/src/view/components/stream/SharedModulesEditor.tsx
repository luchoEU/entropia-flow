import React, { useEffect, useMemo, useRef, useState } from 'react'
import { atom, useAtom, useAtomValue, useSetAtom } from 'jotai'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { streamInAtom, streamRenderDataAtom, setStreamShowingModuleIdAtom } from '../../application/atoms/stream'
import { SharedFormulaModule } from '../../../stream/data'
import { DEFAULT_INVENTORY_CHANGES_HELP, DEFAULT_INVENTORY_CHANGES_MODULE } from '../../../stream/defaultFormulaModules'
import { JotaiSortableTableSection } from '../common/jotai/JotaiSortableTableSection'
import { JotaiTableConfig } from '../common/jotai/JotaiTableTypes'
import StreamVariablesSection from './StreamVariablesSection'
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
            { id: 'status', header: 'Status', sortAccessor: module => errors[module.id] ? 'Error' : 'Ready', renderRow: module => ({ type: 'text', value: errors[module.id] ? 'Error' : 'Ready', title: errors[module.id] }) }
        ]
    }), [errors, navigate, setStream])
    const addModule = () => {
        const existing = new Set((stream.modules ?? []).map(module => module.id))
        let id = `module${Date.now()}`
        while (existing.has(id)) id += '1'
        setStream(current => ({ ...current, modules: [...(current.modules ?? []), { id, name: 'New module', description: '', author: current.defaultAuthor ?? '', lastModified: Date.now(), source: '// Declare shared variables here.\n', dependencies: [] }] }))
        navigate(`/stream/module/${encodeURIComponent(id)}`)
    }
    const restoreModule = () => setStream(current => ({ ...current,
        hunterModuleId: (current.modules ?? []).some(item => item.id === (current.hunterModuleId ?? 'inventoryChanges')) ? current.hunterModuleId : 'inventoryChanges',
        modules: [...(current.modules ?? []), { ...DEFAULT_INVENTORY_CHANGES_MODULE, dependencies: [...DEFAULT_INVENTORY_CHANGES_MODULE.dependencies], lastModified: Date.now() }] }))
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
    const renamed = useRef<{ from: string, to: string } | null>(null)
    const module = (stream.modules ?? []).find(item => item.id === moduleId) ??
        (renamed.current?.from === moduleId ? (stream.modules ?? []).find(item => item.id === renamed.current?.to) : undefined)
    const [dependencies, setDependencies] = useState(module?.dependencies.join(', ') ?? '')
    const [idDraft, setIdDraft] = useState(module?.id ?? '')
    const [idError, setIdError] = useState('')
    const setShowingModule = useSetAtom(setStreamShowingModuleIdAtom)
    useEffect(() => { if (module?.id) setShowingModule(module.id) }, [module?.id, setShowingModule])
    useEffect(() => { setDependencies(module?.dependencies.join(', ') ?? ''); setIdDraft(module?.id ?? ''); setIdError(''); if (renamed.current?.to === moduleId) renamed.current = null }, [moduleId])
    if (!module) return <Navigate to='/stream' replace />
    const change = (patch: Partial<SharedFormulaModule>) => setStream(current => {
        const existing = (current.modules ?? []).find(item => item.id === module.id)
        if (!existing || Object.keys(patch).every(key => JSON.stringify((existing as any)[key]) === JSON.stringify((patch as any)[key]))) return current
        return { ...current, modules: (current.modules ?? []).map(item => item.id === module.id ? { ...item, ...patch, lastModified: Date.now() } : item) }
    })
    const errors = (data.commonData.sharedModuleErrors ?? {}) as Record<string, string>
    const isHunterModule = module.id === (stream.hunterModuleId ?? 'inventoryChanges')
    const saveId = () => {
        const nextId = idDraft.trim()
        const reserved = new Set(('await break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield output self window sharedModuleErrors sharedModuleOutputs hunterInventoryModuleId Array Boolean Date Error Infinity JSON Math NaN Number Object RegExp String undefined eval arguments __proto__ constructor prototype').split(' '))
        if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(nextId) || reserved.has(nextId)) {
            setIdError('Enter a valid JavaScript identifier that is not reserved.')
            return
        }
        if (nextId === module.id) { setIdDraft(nextId); setIdError(''); return }
        if ((stream.modules ?? []).some(item => item.id === nextId) || Object.prototype.hasOwnProperty.call(data.commonData, nextId)) {
            setIdError(`The ID ${nextId} already exists or is a common stream variable.`)
            return
        }
        renamed.current = { from: module.id, to: nextId }
        setStream(current => ({ ...current,
            hunterModuleId: (current.hunterModuleId ?? 'inventoryChanges') === module.id ? nextId : current.hunterModuleId,
            layouts: Object.fromEntries(Object.entries(current.layouts).map(([id, layout]) => [id,
                layout.dependencies?.includes(module.id) ? { ...layout, dependencies: layout.dependencies.map(dependency => dependency === module.id ? nextId : dependency), lastModified: Date.now() } : layout])),
            modules: (current.modules ?? []).map(item => {
                const affected = item.id === module.id || item.dependencies.includes(module.id)
                return affected ? { ...item, id: item.id === module.id ? nextId : item.id,
                    dependencies: item.dependencies.map(dependency => dependency === module.id ? nextId : dependency), lastModified: Date.now() } : item
            })
        }))
        navigate(`/stream/module/${encodeURIComponent(nextId)}`, { replace: true })
    }
    return <section>
        <h1 className='img-hover-container'>
            <ImgButton title='Back to list' src='img/left.png' beforeText={`Editing Formula Module - ${module.name}`} show action={() => { navigate('/stream'); return true }} />
        </h1>
        <table className='stream-layout-data-table'><tbody>
            <tr><td><label htmlFor='stream-module-name'>Name</label></td><td><input id='stream-module-name' value={module.name} onChange={event => change({ name: event.target.value })} /></td></tr>
            <tr><td><label htmlFor='stream-module-id'>ID</label></td><td><input id='stream-module-id' value={idDraft} onChange={event => { setIdDraft(event.target.value); setIdError('') }} /> <button onClick={saveId}>Save ID</button>{idError && <span role='alert'>{idError}</span>}</td></tr>
            <tr><td><label htmlFor='stream-module-description'>Description</label></td><td><input id='stream-module-description' className='stream-layout-description' value={module.description ?? ''} onChange={event => change({ description: event.target.value })} /></td></tr>
            <tr><td><label htmlFor='stream-module-author'>Author</label></td><td><input id='stream-module-author' value={module.author ?? ''} onChange={event => change({ author: event.target.value })} /></td></tr>
            <tr><td><label htmlFor='stream-module-modified'>Last Modified</label></td><td><input id='stream-module-modified' value={module.lastModified === undefined ? 'Not recorded' : new Date(module.lastModified).toLocaleString()} readOnly /></td></tr>
            <tr><td><label htmlFor='stream-module-dependencies'>Dependencies</label></td><td><input id='stream-module-dependencies' value={dependencies} onChange={event => setDependencies(event.target.value)} onBlur={() => change({ dependencies: dependencies.split(',').map(id => id.trim()).filter(Boolean) })} placeholder='Module IDs, separated by commas' /></td></tr>
        </tbody></table>
        <div className='flex'>
            <StreamVariablesSection moduleId={module.id} />
            <ExpandableSection selector='StreamModule-formula' title='Formulas JavaScript' subtitle='Shared variables calculation' className='stream-layout'>
                <p>Declare variables at the top level. Layouts and dependent modules can access them as <code>{module.id}.variableName</code>.</p>
                <label htmlFor='stream-module-source'>JavaScript source</label>
                <CodeEditor textareaId='stream-module-source' language='javascript' readOnly={false} value={module.source} dispatchChange={source => change({ source })} />
                {errors[module.id] && <p role='alert'>{errors[module.id]}</p>}
                {isHunterModule && /\b(?:inventorySessionChanges|inventoryUpdateComparisons)\s*\(/.test(module.source) && <div><p>This source uses a removed runtime helper. Define the logic in this module or restore the default source.</p><button onClick={() => change({ source: DEFAULT_INVENTORY_CHANGES_MODULE.source, dependencies: Array.from(new Set([...module.dependencies, ...DEFAULT_INVENTORY_CHANGES_MODULE.dependencies])) })}>Restore default source</button></div>}
            </ExpandableSection>
            <ExpandableSection selector='StreamModule-help' title='Formula module help' subtitle='Editable module documentation'>
                <label htmlFor='stream-module-help' style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' }}>Module help</label>
                <CodeEditor textareaId='stream-module-help' language='markdown' readOnly={false}
                    value={module.help ?? (isHunterModule ? DEFAULT_INVENTORY_CHANGES_HELP : 'Declare variables at the top level. Layouts and dependent modules can access them through this module ID.')}
                    dispatchChange={help => change({ help })} />
            </ExpandableSection>
        </div>
    </section>
}
