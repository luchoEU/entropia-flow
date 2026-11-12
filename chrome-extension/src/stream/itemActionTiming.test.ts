import { markItemActionTiming, markMarkupEditorTransport, paintItemActionTiming, setItemActionTimingSink, startItemActionTiming, startMarkupEditorTiming, dispatchedMarkupEditorTiming, beginMarkupEditorRender, finishMarkupEditorRender, measureMarkupRender, measureMarkupSizing } from './itemActionTiming'

afterEach(() => { setItemActionTimingSink(); jest.restoreAllMocks() })

it('correlates stages without recording item or inventory data', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const events: string[] = []
    setItemActionTimingSink(value => events.push(value))
    const timing = startItemActionTiming()!
    // ============================================================================
    // ACT
    // ============================================================================
    markItemActionTiming({ ...timing, name: 'private item', inventory: 'private inventory' } as any, 'save-end')
    // ============================================================================
    // ASSERT
    // ============================================================================
    const records = events.map(value => JSON.parse(value.replace('Item action timing: ', '')))
    expect(records.map(value => value.stage)).toEqual(['click', 'save-end'])
    expect(records[1]).toMatchObject({ id: timing.id, origin: timing.origin })
    expect(events.join(' ')).not.toMatch(/private/)
})

it('reports the matching visible markup editor after paint without item data', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const events: string[] = [], frames: FrameRequestCallback[] = []
    setItemActionTimingSink(value => events.push(value))
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.push(callback); return frames.length })
    const root = document.createElement('div')
    root.innerHTML = '<div><input data-state-input="ownedEditValue"><button aria-label="Save markup" data-action-name="private item"></button></div>'
    const input = root.querySelector('input')!
    jest.spyOn(input, 'getClientRects').mockReturnValue({ length: 1 } as DOMRectList)
    // ============================================================================
    // ACT
    // ============================================================================
    const trace = startMarkupEditorTiming('row:private item', 'list', 12, 'standalone')
    markMarkupEditorTransport(trace)
    dispatchedMarkupEditorTiming()
    beginMarkupEditorRender()
    finishMarkupEditorRender(root)
    frames.shift()!(0)
    const beforePaint = events.filter(value => value.startsWith('Markup editor timing')).length
    frames.shift()!(0)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(beforePaint).toBe(0)
    const table = events.find(value => value.startsWith('Markup editor timing'))!
    expect(table).toContain('mode: standalone, view: list, owned items: 12')
    expect(table).toContain('| Editor painted |')
    expect(table).toContain('transport: relay')
    expect(events.join(' ')).not.toContain('private item')
})

it('records an editor when the private edit state is absent from render data', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const events: string[] = [], frames: FrameRequestCallback[] = []
    setItemActionTimingSink(value => events.push(value))
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.push(callback); return frames.length })
    const root = document.createElement('div')
    root.innerHTML = '<div><input data-state-input="ownedEditValue"><button aria-label="Save markup" data-action-name="item"></button></div>'
    jest.spyOn(root.querySelector('input')!, 'getClientRects').mockReturnValue({ length: 1 } as DOMRectList)
    // ============================================================================
    // ACT
    // ============================================================================
    startMarkupEditorTiming('row:item', 'list', 2)
    beginMarkupEditorRender()
    root.querySelector('button')!.dataset.actionName = 'other'
    finishMarkupEditorRender(root)
    const unrelatedFrames = frames.length
    root.querySelector('button')!.dataset.actionName = 'item'
    finishMarkupEditorRender(root)
    frames.shift()?.(0)
    frames.shift()?.(0)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(unrelatedFrames).toBe(0)
    expect(events.filter(value => value.startsWith('Markup editor timing'))).toHaveLength(1)
    expect(events.find(value => value.startsWith('Markup editor timing'))).toContain('| Editor painted |')
})

it('reports exclusive timings only for the render that contains the matching editor', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const events: string[] = [], frames: FrameRequestCallback[] = []
    let now = 0
    jest.spyOn(performance, 'now').mockImplementation(() => now)
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.push(callback); return frames.length })
    setItemActionTimingSink(value => events.push(value))
    const root = document.createElement('div')
    root.innerHTML = '<div><input data-state-input="ownedEditValue"><button aria-label="Save markup" data-action-name="private item"></button></div>'
    jest.spyOn(root.querySelector('input')!, 'getClientRects').mockReturnValue({ length: 1 } as DOMRectList)
    // ============================================================================
    // ACT
    // ============================================================================
    startMarkupEditorTiming('row:private item', 'list', 2)
    beginMarkupEditorRender()
    measureMarkupRender('template', () => { now += 50 })
    beginMarkupEditorRender()
    measureMarkupRender('virtual-list', () => { now += 3 })
    measureMarkupRender('dom-patch', () => { now += 7 })
    now += 2
    finishMarkupEditorRender(root)
    frames.shift()!(0); frames.shift()!(0)
    // ============================================================================
    // ASSERT
    // ============================================================================
    const table = events.find(value => value.startsWith('Markup editor render breakdown'))!
    expect(table).toContain('| Virtual list preparation | 50.0 | 3.0 |')
    expect(table).toContain('| DOM patch | 53.0 | 7.0 |')
    expect(table).toContain('| Template rendering | unavailable | unavailable |')
    expect(table).toContain('| Other render work | unavailable | 2.0 |')
    expect(events.join(' ')).not.toContain('private item')
})

it('does not report a render that is superseded before paint', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const events: string[] = [], frames: FrameRequestCallback[] = []
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.push(callback); return frames.length })
    setItemActionTimingSink(value => events.push(value))
    const root = document.createElement('div')
    root.innerHTML = '<div><input data-state-input="ownedEditValue"><button aria-label="Save markup" data-action-name="item"></button></div>'
    jest.spyOn(root.querySelector('input')!, 'getClientRects').mockReturnValue({ length: 1 } as DOMRectList)
    // ============================================================================
    // ACT
    // ============================================================================
    startMarkupEditorTiming('row:item', 'list', 1)
    beginMarkupEditorRender(); finishMarkupEditorRender(root)
    beginMarkupEditorRender(); finishMarkupEditorRender(root)
    frames.shift()!(0); frames.shift()!(0); frames.shift()!(0)
    const beforeCurrentPaint = events.filter(value => value.startsWith('Markup editor render breakdown')).length
    frames.shift()!(0)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(beforeCurrentPaint).toBe(0)
    expect(events.filter(value => value.startsWith('Markup editor render breakdown'))).toHaveLength(1)
})

it('reports paint when virtualization replaces the matching editor before the frame', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const events: string[] = [], frames: FrameRequestCallback[] = []
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.push(callback); return frames.length })
    setItemActionTimingSink(value => events.push(value))
    const root = document.createElement('div')
    const html = '<div><input data-state-input="ownedEditValue"><button aria-label="Save markup" data-action-name="item"></button></div>'
    root.innerHTML = html
    startMarkupEditorTiming('row:item', 'list', 1)
    beginMarkupEditorRender()
    // ============================================================================
    // ACT
    // ============================================================================
    finishMarkupEditorRender(root)
    root.innerHTML = html
    jest.spyOn(root.querySelector('input')!, 'getClientRects').mockReturnValue({ length: 1 } as DOMRectList)
    frames.shift()!(0); frames.shift()!(0)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(events.filter(value => value.startsWith('Markup editor timing'))).toHaveLength(1)
})

it('reports virtual DOM counts and nested sizing durations without item data', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const events: string[] = [], frames: FrameRequestCallback[] = []
    let now = 0
    jest.spyOn(performance, 'now').mockImplementation(() => now)
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.push(callback); return frames.length })
    setItemActionTimingSink(value => events.push(value))
    const root = document.createElement('div')
    root.innerHTML = '<table><tbody data-owned-virtual-body><tr class="group" data-owned-virtual-key="secret"></tr><tr data-owned-virtual-key="secret"><td><input data-state-input="ownedEditValue"><button aria-label="Save markup" data-action-name="secret"></button></td></tr><tr class="owned-virtual-spacer"></tr></tbody></table>'
    jest.spyOn(root.querySelector('input')!, 'getClientRects').mockReturnValue({ length: 1 } as DOMRectList)
    // ============================================================================
    // ACT
    // ============================================================================
    startMarkupEditorTiming('row:secret', 'tree', 100)
    beginMarkupEditorRender()
    measureMarkupRender('layout-size', () => { measureMarkupSizing('width-read', () => { now += 8 }); measureMarkupSizing('height-read', () => { now += 2 }) })
    finishMarkupEditorRender(root)
    frames.shift()!(0); frames.shift()!(0)
    // ============================================================================
    // ASSERT
    // ============================================================================
    const detail = events.find(value => value.startsWith('Markup editor sizing detail'))!
    expect(detail).toContain('virtualization: active, rendered item rows: 1, group headers: 1, spacer rows: 1')
    expect(detail).toContain('| Content width read | 8.0 |')
    expect(detail).toContain('| Content height read | 2.0 |')
    expect(detail).toContain('| Viewport fitting | unavailable |')
    expect(detail).toContain('| Layout sizing total | 10.0 |')
    expect(detail).not.toContain('secret')
})

it('records a paint only after two animation frames and tolerates a failed sink', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const events: string[] = []
    const frames: FrameRequestCallback[] = []
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.push(callback); return frames.length })
    setItemActionTimingSink(value => events.push(value))
    const timing = startItemActionTiming()!
    // ============================================================================
    // ACT
    // ============================================================================
    paintItemActionTiming(timing, 'pending-paint')
    frames.shift()!(0)
    const beforePaint = events.length
    frames.shift()!(0)
    setItemActionTimingSink(() => { throw new Error('diagnostics unavailable') })
    const safe = () => markItemActionTiming(timing, 'save-end')
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(beforePaint).toBe(1)
    expect(events[1]).toContain('pending-paint')
    expect(safe).not.toThrow()
})

it('does not record a paint when the requested result is absent', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const events: string[] = [], frames: FrameRequestCallback[] = []
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.push(callback); return frames.length })
    setItemActionTimingSink(value => events.push(value))
    const timing = startItemActionTiming()!
    // ============================================================================
    // ACT
    // ============================================================================
    paintItemActionTiming(timing, 'pending-paint', () => false)
    frames.shift()!(0)
    frames.shift()!(0)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(events).toHaveLength(1)
})
