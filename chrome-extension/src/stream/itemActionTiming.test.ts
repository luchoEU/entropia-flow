import { markItemActionTiming, paintItemActionTiming, setItemActionTimingSink, startItemActionTiming } from './itemActionTiming'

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
