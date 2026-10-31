import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { Provider, createStore } from 'jotai'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import SharedModulesList, { SharedModuleEditor } from './SharedModulesEditor'
import { streamInAtom, streamRenderDataAtom } from '../../application/atoms/stream'

function renderModules(path = '/stream') {
    const store = createStore()
    store.set(streamInAtom, { ...store.get(streamInAtom), modules: [{ id: 'testModule', name: 'Test module', enabled: true, dependencies: [], source: 'var output = {};' }] })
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
        fireEvent.click(screen.getByLabelText('Enabled'))
        fireEvent.change(screen.getByLabelText('Dependencies'), { target: { value: 'first, second' } })
        fireEvent.blur(screen.getByLabelText('Dependencies'))
        fireEvent.change(screen.getByLabelText('JavaScript source'), { target: { value: 'var output = { value: 2 };' } })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(screen.getByText('Editing Formula Module - Updated module')).toBeTruthy()
        expect(store.get(streamInAtom).modules?.[0]).toMatchObject({ name: 'Updated module', enabled: false, dependencies: ['first', 'second'], source: 'var output = { value: 2 };' })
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
        expect(store.get(streamInAtom).modules?.some(module => module.id === 'inventoryChanges')).toBe(true)
        expect(screen.getByText('Inventory changes')).toBeTruthy()
    })

})
