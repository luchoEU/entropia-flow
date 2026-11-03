type Size = { width: number; height: number }

export function nextLayoutResize(mode: 'scale' | 'reflow' | undefined, natural: Size, viewport: Size, previousScale: number): Size & { scale: number } {
    if (mode === 'reflow' || natural.width <= 0 || natural.height <= 0) return { ...viewport, scale: 1 }
    const scale = Math.min(previousScale > 0 ? previousScale : 1, viewport.width / natural.width, viewport.height / natural.height)
    return { ...viewport, scale }
}

/** Calculate a window size without altering layout data or the saved definition. */
export function layoutResize(mode: 'scale' | 'reflow' | undefined, natural: Size, requested?: Size, previous?: Size, previousRequest?: Size): Size & { scale: number } {
    if (!requested || natural.width <= 0 || natural.height <= 0) return { ...natural, scale: 1 }
    if (mode === 'reflow') return { ...requested, scale: 1 }
    const sameRequest = previousRequest?.width === requested.width && previousRequest?.height === requested.height
    if (sameRequest) {
        const scale = Math.max(0.01, Math.min(requested.width / natural.width, requested.height / natural.height))
        return { width: Math.round(natural.width * scale), height: Math.round(natural.height * scale), scale }
    }
    const base = !sameRequest && previous && previous.width > 0 && previous.height > 0 ? previous : natural
    const widthChange = Math.abs(requested.width / base.width - 1)
    const heightChange = Math.abs(requested.height / base.height - 1)
    const scale = Math.max(0.01, widthChange >= heightChange ? requested.width / natural.width : requested.height / natural.height)
    return { width: Math.round(natural.width * scale), height: Math.round(natural.height * scale), scale }
}

/** Size a Mac layout selection at the preceding layout's zoom. */
export function macLayoutSelectionResize(mode: 'scale' | 'reflow' | undefined, natural: Size, viewport: Size, zoom: number, bounds?: Size, minimum?: Size): Size & { scale: number } {
    if (mode === 'reflow' || natural.width <= 0 || natural.height <= 0) return { ...viewport, scale: 1 }
    const zoomValue = Number.isFinite(zoom) && zoom > 0 ? zoom : 1
    const requested = minimum ? Math.max(zoomValue, minimum.width / natural.width, minimum.height / natural.height) : zoomValue
    const scale = bounds && bounds.width > 0 && bounds.height > 0 ? Math.min(requested, bounds.width / natural.width, bounds.height / natural.height) : requested
    return { width: Math.round(natural.width * scale), height: Math.round(natural.height * scale), scale }
}

/** Preserve zoom across content changes, scaling only when the viewport changes. */
export function macStableResize(viewport: Size, previous: Size, previousScale: number, natural?: Size, bounds?: Size, minimum?: Size, liveResize = false): Size & { scale: number } {
    const scale = previousScale * (previous.width > 0 ? viewport.width / previous.width : 1)
    if (!natural || liveResize || natural.width <= 0 || natural.height <= 0) return { ...viewport, scale }
    const dimension = (value: number, min?: number, max?: number) => Math.round(Math.min(max && max > 0 ? max : Infinity, Math.max(min ?? 0, value)))
    return { width: dimension(natural.width * scale, minimum?.width, bounds?.width), height: dimension(natural.height * scale, minimum?.height, bounds?.height), scale }
}
