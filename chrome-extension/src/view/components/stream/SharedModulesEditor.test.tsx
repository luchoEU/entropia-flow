import React from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { Provider, createStore } from 'jotai'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import SharedModulesList, { SharedModuleEditor } from './SharedModulesEditor'
import { streamInAtom, streamRenderDataAtom, streamVariablesAtom, streamUiAtom } from '../../application/atoms/stream'
import MockApiStorage from '../../../chrome/mockApiStorage'
import { IApiStorage, StreamDataBuilder } from '../../../background/client/streamDataBuilder'
import StreamVariablesSection from './StreamVariablesSection'
import StreamEditor from './StreamEditor'
import { createInitialStreamState } from '../../../stream/defaultLayouts'
import messages from '../../services/api/messages'

jest.mock('./StreamBackground', () => () => null)
jest.mock('./StreamViewLayout', () => () => null)
jest.mock('./StreamAgentChat', () => () => null)

function renderModules(path = '/stream', modules = [{ id: 'testModule', name: 'Test module', enabled: true, dependencies: [] as string[], source: 'var output = {};' }]) {
    const store = createStore()
    store.set(streamInAtom, { ...store.get(streamInAtom), modules })
    const view = render(<Provider store={store}><MemoryRouter initialEntries={[path]}><Routes>
        <Route path='/stream' element={<SharedModulesList />} />
        <Route path='/stream/module/:moduleId' element={<SharedModuleEditor />} />
    </Routes></MemoryRouter></Provider>)
    return { store, ...view }
}

describe('shared formula module screens', () => {
    beforeEach(() => {
        localStorage.clear()
        jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ measureText: (text: string) => ({ width: text.length * 8 }) } as any)
    })
    afterEach(() => jest.restoreAllMocks())

    it('opens a module from the expandable list and saves changes in its editor', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { store } = renderModules()
        // ============================================================================
        // ACT
        // ============================================================================
        fireEvent.click(screen.getByTitle('Edit module'))
        fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Updated module' } })
        fireEvent.change(screen.getByLabelText('Dependencies'), { target: { value: 'first, second' } })
        fireEvent.blur(screen.getByLabelText('Dependencies'))
        fireEvent.change(screen.getByLabelText('JavaScript source'), { target: { value: 'var output = { value: 2 };' } })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(screen.getByText('Editing Formula Module - Updated module')).toBeTruthy()
        expect(store.get(streamInAtom).modules?.[0]).toMatchObject({ name: 'Updated module', dependencies: ['first', 'second'], source: 'var output = { value: 2 };' })
        expect(screen.queryByLabelText('Enabled')).toBeNull()
        fireEvent.click(screen.getByTitle('Back to list'))
        expect(screen.getByText('Updated module')).toBeTruthy()
    })

    it('reports a module error on its editor page', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { store } = renderModules('/stream/module/testModule')
        // ============================================================================
        // ACT
        // ============================================================================
        act(() => { store.set(streamRenderDataAtom, { commonData: { sharedModuleErrors: { testModule: 'Missing dependency' } }, layoutData: {}, layouts: {} }) })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(screen.getByRole('alert').textContent).toBe('Missing dependency')
    })
    it('creates a module in its editor and restores the default from the list', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { store } = renderModules()
        // ============================================================================
        // ACT
        // ============================================================================
        fireEvent.click(screen.getByRole('button', { name: /Add/ }))
        const created = store.get(streamInAtom).modules?.find(module => module.name === 'New module')
        fireEvent.click(screen.getByTitle('Back to list'))
        fireEvent.click(screen.getByRole('button', { name: 'Restore inventory changes' }))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(created?.id).toMatch(/^module/)
        expect(created?.source).not.toContain('output =')
        expect(store.get(streamInAtom).modules?.some(module => module.id === 'inventoryChanges')).toBe(true)
        expect(screen.getByText('Inventory changes')).toBeTruthy()
    })

    it('renames a module, updates declared dependencies, and saves its help', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { store } = renderModules('/stream/module/testModule')
        jest.spyOn(Date, 'now').mockReturnValue(1700000000000)
        act(() => { store.set(streamInAtom, current => ({ ...current,
            layouts: { ...current.layouts, testLayout: { name: 'Layout', backgroundType: 0, author: '', lastModified: 0, dependencies: ['testModule'] } },
            modules: [...current.modules!, { id: 'dependent', name: 'Dependent', enabled: true, dependencies: ['testModule'], source: 'var output = {};' }] })) })
        // ============================================================================
        // ACT
        // ============================================================================
        fireEvent.change(screen.getByLabelText('ID'), { target: { value: 'myChanges' } })
        fireEvent.click(screen.getByRole('button', { name: 'Save ID' }))
        fireEvent.change(screen.getByLabelText('Module help'), { target: { value: 'My explanation' } })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(screen.getByLabelText('ID')).toHaveProperty('value', 'myChanges')
        expect(store.get(streamInAtom).modules).toEqual(expect.arrayContaining([
            expect.objectContaining({ id: 'myChanges', help: 'My explanation' }),
            expect.objectContaining({ id: 'dependent', dependencies: ['myChanges'], lastModified: 1700000000000 })
        ]))
        expect(store.get(streamInAtom).layouts.testLayout.dependencies).toEqual(['myChanges'])
    })

    it('lets a layout select formula modules and shows their variables', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        jest.spyOn(messages, 'setShowingLayoutId').mockReturnValue(true)
        const store = createStore()
        store.set(streamInAtom, { ...store.get(streamInAtom), advanced: true,
            layouts: { hunt: { name: 'Hunt', backgroundType: 0, author: '', lastModified: 0 } },
            modules: [{ id: 'inventoryChanges', name: 'Inventory changes', dependencies: [], source: 'var loot = 42;' }] })
        store.set(streamVariablesAtom, { single: { formula: [{ name: 'inventoryChanges.loot', value: 42 }] }, temporal: {} })
        // ============================================================================
        // ACT
        // ============================================================================
        render(<Provider store={store}><MemoryRouter><StreamEditor layoutId='hunt' /></MemoryRouter></Provider>)
        fireEvent.change(screen.getByLabelText('Dependencies'), { target: { value: 'inventoryChanges, otherModule' } })
        fireEvent.blur(screen.getByLabelText('Dependencies'))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(store.get(streamInAtom).layouts.hunt.dependencies).toEqual(['inventoryChanges', 'otherModule'])
        expect(screen.getByText('inventoryChanges.loot')).toBeTruthy()
    })

    it('shows a built-in layout specification safely in the basic editor', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        jest.spyOn(messages, 'setShowingLayoutId').mockReturnValue(true)
        const store = createStore()
        const builtin = createInitialStreamState().layouts['entropiaflow.default']
        const { specification: _specification, ...existing } = builtin
        store.set(streamInAtom, { ...store.get(streamInAtom), advanced: false, layouts: { 'entropiaflow.default': existing } })

        // ============================================================================
        // ACT
        // ============================================================================
        render(<Provider store={store}><MemoryRouter><StreamEditor layoutId='entropiaflow.default' /></MemoryRouter></Provider>)
        const frame = screen.getByTitle('Layout specification') as HTMLIFrameElement

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(frame.getAttribute('sandbox')).toBe('')
        expect(frame.srcdoc).toContain('Content-Security-Policy')
        expect(frame.srcdoc).toContain('<h2>Goal</h2>')
        expect(frame.srcdoc).toContain('<table>')
        expect(store.get(streamInAtom).layouts['entropiaflow.default'].specification).toBeUndefined()
    })

    it('sanitizes stored specification HTML and shows an empty state when missing', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        jest.spyOn(messages, 'setShowingLayoutId').mockReturnValue(true)
        const store = createStore()
        const layout = { name: 'Custom', backgroundType: 0, author: '', lastModified: 0, specification: '<html><head><style>.preview { color: red; }</style></head><body><h1>Goal</h1><script>bad()</script><p onclick="bad()">Content</p><a href="https://example.com">Link</a></body></html>' }
        store.set(streamInAtom, { ...store.get(streamInAtom), layouts: { custom: layout } })

        // ============================================================================
        // ACT
        // ============================================================================
        const view = render(<Provider store={store}><MemoryRouter><StreamEditor layoutId='custom' /></MemoryRouter></Provider>)
        const frame = screen.getByTitle('Layout specification') as HTMLIFrameElement
        const html = frame.srcdoc
        act(() => { store.set(streamInAtom, current => ({ ...current, layouts: { custom: { ...layout, specification: undefined } } })) })

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(html).toContain('<h1>Goal</h1>')
        expect(html).toContain('.preview { color: red; }')
        expect(html).not.toContain('<script>')
        expect(html).not.toContain('onclick')
        expect(html).not.toContain('href=')
        expect(screen.getByText('No specification is available for this layout.')).toBeTruthy()
        view.unmount()
    })

    it('rejects duplicate IDs without changing any module', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { store } = renderModules('/stream/module/testModule')
        act(() => { store.set(streamInAtom, current => ({ ...current, modules: [...current.modules!, { id: 'other', name: 'Other', enabled: true, dependencies: [], source: '' }] })) })
        // ============================================================================
        // ACT
        // ============================================================================
        fireEvent.change(screen.getByLabelText('ID'), { target: { value: 'other' } })
        fireEvent.click(screen.getByRole('button', { name: 'Save ID' }))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(screen.getByRole('alert').textContent).toMatch(/already exists/i)
        expect(store.get(streamInAtom).modules?.map(module => module.id)).toEqual(['testModule', 'other'])
    })

    it('keeps Hunter assigned to its module after its ID changes', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { store } = renderModules('/stream/module/inventoryChanges', [{ id: 'inventoryChanges', name: 'Inventory changes', enabled: true, dependencies: [], source: 'var output = {};' }])
        // ============================================================================
        // ACT
        // ============================================================================
        fireEvent.change(screen.getByLabelText('ID'), { target: { value: 'myInventory' } })
        fireEvent.click(screen.getByRole('button', { name: 'Save ID' }))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(store.get(streamInAtom).hunterModuleId).toBe('myInventory')
        expect(screen.getByLabelText('Module help')).toHaveProperty('value', expect.stringContaining('Hunter requires'))
    })

    it('rejects an ID that cannot be used as a JavaScript namespace', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { store } = renderModules('/stream/module/testModule')
        // ============================================================================
        // ACT
        // ============================================================================
        fireEvent.change(screen.getByLabelText('ID'), { target: { value: 'bad-id' } })
        fireEvent.click(screen.getByRole('button', { name: 'Save ID' }))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(screen.getByRole('alert').textContent).toMatch(/valid JavaScript identifier/i)
        expect(store.get(streamInAtom).modules?.[0].id).toBe('testModule')
    })

    it('edits metadata, tracks modification time, and highlights Markdown help', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { store, container } = renderModules('/stream/module/testModule')
        jest.spyOn(Date, 'now').mockReturnValue(1700000000000)
        // ============================================================================
        // ACT
        // ============================================================================
        fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Shared hunt calculations' } })
        fireEvent.change(screen.getByLabelText('Author'), { target: { value: 'Alice' } })
        fireEvent.change(screen.getByLabelText('Module help'), { target: { value: '# Notes\nUse **markup**.' } })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(store.get(streamInAtom).modules?.[0]).toMatchObject({ description: 'Shared hunt calculations', author: 'Alice', lastModified: 1700000000000, help: '# Notes\nUse **markup**.' })
        expect(screen.getByLabelText('Last Modified')).toHaveProperty('readOnly', true)
        expect(container.querySelector('.token.title')).not.toBeNull()
    })

    it('shows current common variables and declared dependency outputs', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { store } = renderModules('/stream/module/testModule', [
            { id: 'testModule', name: 'Test module', enabled: true, dependencies: ['dep'], source: 'var output = {};' },
            { id: 'dep', name: 'Dependency', enabled: true, dependencies: [], source: 'var output = {};' }
        ])
        // ============================================================================
        // ACT
        // ============================================================================
        act(() => {
            store.set(streamVariablesAtom, { single: { inventory: [{ name: 'uniqueInventoryValue', value: 5 }], formula: [{ name: 'dep', value: { total: 3 } }, { name: 'dep.total', value: 3 }] }, temporal: {} })
            store.set(streamRenderDataAtom, { commonData: { uniqueInventoryValue: 5, dep: { total: 3 } }, layoutData: {}, layouts: {} })
        })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(screen.getByText('uniqueInventoryValue')).toBeTruthy()
        expect(screen.getByText('dep')).toBeTruthy()
        expect(screen.getByText('dep.total')).toBeTruthy()
        expect(screen.getAllByText('formula').length).toBeGreaterThan(0)
        expect(screen.getByText('{"total":3}')).toBeTruthy()
    })

    it('shows the current module exports by their local names before common variables', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { store } = renderModules('/stream/module/testModule')
        const commonValues = Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`common${index}`, index]))
        // ============================================================================
        // ACT
        // ============================================================================
        act(() => {
            store.set(streamVariablesAtom, { single: { background: Object.entries(commonValues).map(([name, value]) => ({ name, value })), formula: [{ name: 'testModule', value: { loot: 42 } }, { name: 'testModule.loot', value: 42 }, { name: 'loot', value: 42, isSelectedModuleVariable: true }] }, temporal: {} })
            store.set(streamRenderDataAtom, { commonData: { ...commonValues, testModule: { loot: 42 } }, layoutData: {}, layouts: {} })
        })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(screen.getByText('loot')).toBeTruthy()
        expect(screen.getAllByText('42').length).toBeGreaterThan(0)
        expect(screen.getAllByText('formula').length).toBeGreaterThan(0)
    })

    it('shows an exported variable from the background stream calculation', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules = [{ id: 'testModule', name: 'Test module', enabled: true, dependencies: [] as string[], source: 'var loot = 42;' }]
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({})
        api.loadItemsMock.mockResolvedValue({})
        api.loadStreamMock.mockResolvedValue({ layouts: {}, modules } as any)
        const builder = new StreamDataBuilder(api as IApiStorage)
        builder.addBuilder({ getName: () => 'background', getVariables: async () => Array.from({ length: 20 }, (_, index) => ({ name: `common${index}`, value: index })) })
        await builder.updateState('stream')
        const send = jest.spyOn(messages, 'setShowingModuleId').mockImplementation(id => {
            void builder.updateShowingModuleId(id)
            return true
        })
        const { store, container } = renderModules('/stream/module/testModule', modules)
        // ============================================================================
        // ACT
        // ============================================================================
        const { variables, renderData } = await builder.getVariablesAndData()
        act(() => { store.set(streamVariablesAtom, variables); store.set(streamRenderDataAtom, renderData) })
        // ============================================================================
        // ASSERT
        // ============================================================================
        const rows = within(container.querySelector('.table-body') as HTMLElement)
        expect(send).toHaveBeenCalledWith('testModule')
        expect(rows.getByText('loot')).toBeTruthy()
        expect(rows.getAllByText('42').length).toBeGreaterThan(0)
        expect(rows.getAllByText('formula').length).toBeGreaterThan(0)
        expect(renderData.commonData.testModule).toEqual({ loot: 42 })
    })

    it('uses the same formula variables data for layouts and modules', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const store = createStore()
        store.set(streamVariablesAtom, { single: { formula: [{ name: 'testModule', value: { loot: 42 } }, { name: 'testModule.loot', value: 42 }, { name: 'loot', value: 42, isSelectedModuleVariable: true }] }, temporal: {} })
        store.set(streamRenderDataAtom, { commonData: { testModule: { loot: 42 } }, layoutData: {}, layouts: {} })
        // ============================================================================
        // ACT
        // ============================================================================
        const { container } = render(<Provider store={store}><MemoryRouter><StreamVariablesSection /><StreamVariablesSection moduleId='testModule' /></MemoryRouter></Provider>)
        // ============================================================================
        // ASSERT
        // ============================================================================
        const tables = container.querySelectorAll('.table-body')
        expect(within(tables[0] as HTMLElement).getByText('testModule.loot')).toBeTruthy()
        expect(within(tables[1] as HTMLElement).getByText('testModule.loot')).toBeTruthy()
        expect(within(tables[1] as HTMLElement).getByText('loot')).toBeTruthy()
        expect(within(tables[0] as HTMLElement).getAllByText('42').length).toBeGreaterThan(0)
        expect(within(tables[1] as HTMLElement).getAllByText('42').length).toBeGreaterThan(0)
    })

    it('notifies the background which module is being edited', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const send = jest.spyOn(messages, 'setShowingModuleId').mockReturnValue(true)
        // ============================================================================
        // ACT
        // ============================================================================
        const { store } = renderModules('/stream/module/testModule')
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(send).toHaveBeenCalledWith('testModule')
        expect(store.get(streamUiAtom)).toMatchObject({ showingModuleId: 'testModule', showingLayoutId: undefined })
    })

})
