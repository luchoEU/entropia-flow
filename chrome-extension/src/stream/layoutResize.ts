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
